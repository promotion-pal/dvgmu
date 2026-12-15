import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

const root = fileURLToPath(new URL("../../", import.meta.url));
const web = root + "apps/fesmu/web";
const url = "http://campus.localhost:18700/lk";
const accounts = JSON.parse(readFileSync(new URL("users.json", import.meta.url), "utf8"));

function compose(args, input) {
    execFileSync("docker", ["compose", "-p", "fesmu_campus", "-f", "dev/docker-compose.yml",
        "-f", "dev/campus-stand/compose.yml", ...args], { cwd: root, input, stdio: ["pipe", "inherit", "inherit"] });
}

async function seed() {
    const profiles = accounts.map(({ login, email, first_name, last_name, object_guid }) =>
        ({ login, email, first_name, last_name, object_guid }));
    const sql = readFileSync(new URL("seed.sql", import.meta.url), "utf8");
    const deadline = Date.now() + 90000;
    for (const [endpoint, options] of [
        ["http://127.0.0.1:18601/.well-known/jwks.json", {}],
        ["http://127.0.0.1:18600/contract.campus.control.service.ContentService/PublicContentList", {
            method: "POST", headers: { "Content-Type": "application/json" }, body: '{"collection":"news"}',
        }],
    ]) {
        while (!await fetch(endpoint, { ...options, signal: AbortSignal.timeout(3000) }).then(r => r.ok, () => false)) {
            if (Date.now() > deadline) throw new Error("Сервис не готов " + endpoint);
            await delay(500);
        }
    }
    compose(["exec", "-T", "postgres", "psql", "-X", "-U", "postgres", "-d", "mdm",
        "-v", "ON_ERROR_STOP=1", "-v", "users=" + JSON.stringify(profiles)], sql);
}

async function login(account) {
    const response = await fetch("http://127.0.0.1:18601/login", {
        method: "POST", redirect: "manual",
        body: new URLSearchParams({ username: account.login, password: account.password, return: url }),
    });
    assert.equal(response.status, 302, account.login);
    assert.equal(response.headers.get("location"), url, account.login);
    const token = response.headers.getSetCookie().find(c => c.startsWith("fesmu_at="));
    assert.ok(token, "Нет сессии " + account.login);
    return token.split(";")[0];
}

async function rpc(cookie, path, body = {}, status = 200) {
    const r = await fetch("http://127.0.0.1:18600/contract." + path, {
        method: "POST", headers: { "Content-Type": "application/json", Origin: new URL(url).origin, cookie },
        body: JSON.stringify(body),
    });
    assert.equal(r.status, status, path + " HTTP " + r.status);
    assert.equal(r.headers.get("access-control-allow-origin"), new URL(url).origin);
    assert.equal(r.headers.get("access-control-allow-credentials"), "true");
    return r.json();
}

async function check(assignResidence) {
    const require = createRequire(web + "/package.json");
    const { createServer } = await import(require.resolve("vite"));
    const vite = await createServer({ root: web, optimizeDeps: { noDiscovery: true },
        server: { middlewareMode: true, ws: false } });
    try {
        const { ROUTE } = await vite.ssrLoadModule("/src/shared/config/path.ts");
        const { visibleGroups } = await vite.ssrLoadModule("/src/widgets/layout/sidebar/nav.ts");
        const { UserRole } = await vite.ssrLoadModule("@fesmu/contract/fesmu/enum/v1/user.enum_pb");
        const portal = "campus.portal.PortalService/";
        const dorm = "campus.dormitory.service.DormitoryService/";
        const control = "campus.control.service.ContentService/";
        const test = "campus.test.service.TestService/";
        await rpc("", portal + "Profile", {}, 401);
        await rpc("", control + "PublicContentList", { collection: "news" });
        for (const account of accounts) {
            const name = account.login;
            const cookie = await login(account);
            const { user, username } = await rpc(cookie, "service.v1.UserService/UserMe");
            assert.equal(username, name);
            const roles = user.roles.map(r => UserRole[r.replace(/^USER_ROLE_/, "")]);
            assert.ok(!roles.includes(UserRole.ADMIN));
            const pages = visibleGroups((...r) => r.some(role => roles.includes(role)),
                (...p) => p.some(permission => user.permissions?.includes(permission)), roles)
                .flatMap(group => group.items.map(item => item.url));
            const menu = {
                DORMITORY: ["student", "warden"], EXAM_TEST: ["student"], GRADES: ["dean"],
                TESTING: ["teacher", "testing", "approval"], CLINIC_CONTENT: ["clinic"],
            };
            for (const [page, allowed] of Object.entries(menu)) {
                assert.equal(pages.includes(ROUTE[page]), allowed.includes(name), name + " " + page);
            }
            const { profile } = await rpc(cookie, portal + "Profile");
            assert.equal(profile.user.id, user.mdmId);
            if (assignResidence && name === "student" && !profile.dormitory) {
                const warden = await login(accounts.find(a => a.login === "warden"));
                await rpc(warden, portal + "ResidenceSave", { residence: { userId: user.mdmId, building: 3, room: "305" } });
            }
            const expected = (...names) => names.includes(name) ? 200 : 403;
            await rpc(cookie, dorm + "RegistrationCalendar", {}, expected("student", "warden"));
            await rpc(cookie, dorm + "RegistrationFetch", { includeAll: true }, expected("warden"));
            const grades = await rpc(cookie, portal + "Grades", {}, expected("dean"));
            if (name === "dean") {
                assert.deepEqual(grades.students.map(row => row.student.recordBook), ["1026998"]);
            }
            await rpc(cookie, control + "ContentList", {}, expected("clinic"));
            await rpc(cookie, test + "TestsList", { type: 1 }, expected("teacher"));
            await rpc(cookie, test + "TestsList", { type: 2 }, expected("testing"));
            await rpc(cookie, test + "TestSessionsList", { type: 2 }, expected("testing", "approval"));
            if (name === "student") {
                await rpc(cookie, test + "StudentSessionsList");
                await rpc(cookie, test + "PublicStudentSessionsList", { recordBook: "1026999" }, 403);
                for (const recordBook of ["1026998", "2024998"]) {
                    await rpc(cookie, test + "PublicStudentSessionsList", { recordBook });
                }
            }
            console.log(name, "OK");
        }
    } finally {
        await vite.close();
    }
}

const action = process.argv[2] ?? "up";
if (action !== "check") {
    const endpoint = execFileSync("docker", ["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"],
        { encoding: "utf8" }).trim();
    if (!endpoint.startsWith("unix://") && !endpoint.startsWith("npipe:////./pipe/")) {
        throw new Error("Для стенда Campus нужен локальный Docker");
    }
}
if (action === "stop") compose(["stop"]);
else {
    assert.ok(["up", "seed", "check"].includes(action), "up | seed | check | stop");
    if (action === "up") compose(["up", "--build", "-d", "--wait", "web"]);
    if (action !== "check") await seed();
    await check(action !== "check");
    if (action === "up") {
        compose(["exec", "-T", "web", "node", "--input-type=module"], readFileSync(new URL("services.mjs", import.meta.url)));
    }
    console.log(url);
}
