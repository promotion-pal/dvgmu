import { createHmac, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { people } from "./people.mjs";

const origin = process.env.TEST_ROLE_ORIGIN;
if (process.env.NODE_ENV !== "test" || process.env.TEST_ROLE_SWITCH !== "1" || !origin || new URL(origin).origin !== origin) {
    throw Error("Нужны NODE_ENV=test, TEST_ROLE_SWITCH=1 и TEST_ROLE_ORIGIN тестового шлюза");
}

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const directory = new Map(people().filter(p => p.object_guid).map(p => [p.login, p]));
const accounts = new Map(JSON.parse(read("./generated/users.json")).map(account => [account.login, account]));
const departments = new Map(Array.from(read("../../services/mdm/api/contract/mdm/enum/user.enum.proto")
    .matchAll(/\/\/ ([^\r\n]+)\s+USER_EMPLOYEE_DEPARTMENT_KAFEDRA_\w+\s*=\s*(\d+);/g), m => [Number(m[2]), m[1]]));
const labels = new Map([["admin", "Администратор"], ["facilities", "Помещения"], ["inventory", "Приёмка"],
    ["task-executor", "Исполнитель заявок"], ["task-dispatch", "Диспетчер заявок"], ["testing", "Отдел тестирования"],
    ["approval", "Утверждение результатов"], ["clinic", "Редактор клиники"], ["warden", "Комендант общежития"]]);
const users = Array.from(accounts.values(), ({ login, object_guid, first_name, last_name }) => {
    const person = directory.get(login);
    if (!person || person.object_guid !== object_guid) throw Error("Профили стенда устарели");
    const role = labels.get(login) ?? person.title ?? "Студент · " + person.group;
    const department = /^(chair|teacher)-/.test(login) && departments.get(person.department);
    return { login, role: department ? role + " · " + department : role, name: last_name + " " + first_name };
});

const path = "/api/v1/auth/test-roles";
const key = randomBytes(32);
const sessionId = cookie => /(?:^|; *)dvgmu_session=([^;]+)/.exec(cookie)?.[1];
const sign = (uuid, sso) => createHmac("sha256", key).update(uuid + ":" + sso).digest("hex");
const auth = (route, options) => fetch("http://127.0.0.1:28371" + route, {
    redirect: "manual", signal: AbortSignal.timeout(8000), ...options,
});
async function identity(cookie) {
    const result = await auth("/api/v1/auth/me", { headers: { cookie } });
    return result.ok ? (await result.json()).uuid : null;
}

async function serve(req, res) {
    const end = status => res.writeHead(status).end();
    res.setHeader("Cache-Control", "no-store");
    if (req.method === "GET" && req.url === "/test-roles.js") {
        return res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8" }).end(read("./roles.js"));
    }
    const login = req.headers["x-test-role"];
    if (req.url !== path || req.method !== "POST" || req.headers.origin !== origin || !login) return end(403);
    const cookie = req.headers.cookie ?? "";
    const sso = sessionId(cookie);
    if (!sso) return end(403);
    const uuid = await identity(cookie);
    const current = users.find(user => directory.get(user.login).uuid === uuid);
    const proof = /(?:^|; *)test_role=([^;]+)/.exec(cookie)?.[1];
    if (!current || (current.login !== "admin" && proof !== sign(uuid, sso))) return end(login === "list" ? 204 : 403);
    if (login === "list") {
        return res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ current: current.login, users }));
    }
    const account = accounts.get(login);
    if (!account) return end(400);
    const result = await auth("/login", {
        method: "POST", body: new URLSearchParams({ username: login, password: account.password }),
    });
    const cookies = result.headers.getSetCookie();
    const next = cookies.map(value => value.split(";")[0]).join("; ");
    const session = sessionId(next);
    const expected = directory.get(login).uuid;
    if (result.status !== 302 || !session || !next.includes("fesmu_rt=") || await identity(next) !== expected) return end(502);
    const logout = await auth("/api/v1/auth/logout", { method: "POST", headers: { cookie } });
    if (logout.status !== 204) return end(502);
    cookies.push(`test_role=${sign(expected, session)}; Path=${path}; Secure; HttpOnly; SameSite=Strict`);
    res.setHeader("Set-Cookie", cookies);
    end(204);
}

createServer((req, res) => serve(req, res).catch(() => res.writeHead(502).end())).listen(28374, "127.0.0.1");
