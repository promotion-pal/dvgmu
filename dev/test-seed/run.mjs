import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { departments, payroll } from "./salaria/slips.mjs";
import { seedSchedula } from "./schedula.mjs";
import { permissionGroups, setupAccess } from "./access.mjs";
import { accounts, people } from "./people.mjs";

process.chdir(import.meta.dirname);
const project = "fesmu_test_seed";
const args = ["compose", "-p", project, "-f", "../docker-compose.yml", "-f", "compose.yml", "-f", "salaria/compose.yml"];
function compose(...command) {
    execFileSync("docker", [...args, ...command], { stdio: "inherit" });
}
function sql(service, database, user, script, ...params) {
    execFileSync("docker", [...args, "exec", "-T", service,
        "psql", "-X", "-U", user, "-d", database, "-v", "ON_ERROR_STOP=1", ...params],
        { input: script, stdio: ["pipe", "inherit", "inherit"] });
}
const file = name => readFileSync(name, "utf8");
const endpoint = execFileSync("docker",
    ["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"], { encoding: "utf8" }).trim();
if (!endpoint.startsWith("unix://")) throw Error("Для test-seed нужен локальный Docker");
if (process.argv[2] === "down") {
    compose("down");
    process.exit(0);
}

const users = people();
const logins = accounts(users);
const enabled = new Set(logins.map(u => u.login));
const uuid = login => users.find(u => u.login === login).uuid;
const { events, employees } = payroll(users);
mkdirSync("generated", { recursive: true });
writeFileSync("generated/employees.json", JSON.stringify(employees));
writeFileSync("generated/events.json", JSON.stringify({ seed: events }));
writeFileSync("generated/users.json", JSON.stringify(logins, null, 2));
compose("--parallel", "1", "build");
console.log("Сброс тестовых томов " + project);
compose("down", "--volumes");
compose("up", "-d", "--no-build");
for (const [service, port] of [["mdm", 4000], ["tasks", 4052], ["api", 4000], ["auth", 4000], ["web", 3000]]) {
    compose("exec", "-T", "postgres", "sh", "-ec",
        'for i in $(seq 1 90); do nc -z -w 1 "$1" "$2" && exit 0; sleep 1; done; echo "Не готов $1"; exit 1',
        "wait", service, String(port));
}

const history = new Map(employees.map(e => [e.owner, e.months]));
const staff = users.filter(u => u.department).map(u => "('" + u.uuid + "'::uuid," + (history.get(u.uuid) ?? 11) + ")");
sql("salaria-db", "fesmu_salaria", "postgres", `
DO $$
BEGIN
    IF EXISTS (SELECT FROM grants) OR EXISTS (SELECT FROM payroll_analytics_grants)
    THEN RAISE EXCEPTION 'Права Salaria должны быть выданы через защищённые группы и исключения'; END IF;
    IF EXISTS (
        SELECT e.owner FROM (VALUES ${staff.join(",")}) e(owner, months)
        LEFT JOIN current_documents d ON d.owner=e.owner AND d.active
            AND d.period BETWEEN to_char(date '2026-12-01' - make_interval(months => e.months), 'YYYY-MM') AND '2026-11'
        GROUP BY e.owner, e.months
        HAVING count(DISTINCT d.period) <> e.months
    ) THEN RAISE EXCEPTION 'Периоды начислений не совпадают со стажем'; END IF;
END $$;`);

const payload = JSON.stringify({
    users: users.map(u => ({ ...u, department_title: departments.get(u.department) })),
    groups: permissionGroups,
});
sql("postgres", "mdm", "postgres", file("mdm.sql").replace("__PAYLOAD__", payload.replaceAll("\\", "\\\\")));
sql("facilities-db", "facilities", "facilities", file("facilities.sql"));
sql("tasks-db", "tasks", "postgres", file("tasks.sql"));
const curator = users.find(p => p.login === "vice-rector");
sql("postgres", "fesmu_purchase", "postgres", file("purchase.sql"),
    "-v", "uuid=" + curator.uuid, "-v", "name=" + curator.last_name + " " + curator.first_name);

const directory = await fetch("http://127.0.0.1:28205/contract.service.UserDirectoryService/UserDirectoryFetch", {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer dev-mdm-token" },
    body: JSON.stringify({ profileKind: "student", activeStudentsOnly: true, limit: 1, includeFacets: true }),
    signal: AbortSignal.timeout(15000),
});
assert.ok(directory.ok, "Справочник MDM недоступен");
const { studentFacets } = await directory.json();
assert.deepEqual(studentFacets.map(f => [f.group, String(f.facultyCode), f.count]).sort(), JSON.parse(file("groups.json")));
assert.ok(studentFacets.every(f => f.course === Number(f.group[2])), "Неверные курсы в MDM");

const portal = "http://127.0.0.1:28300/";
async function login(username) {
    const { password } = logins.find(p => p.login === username);
    const response = await fetch("http://127.0.0.1:28201/login", {
        method: "POST", redirect: "manual", body: new URLSearchParams({ username, password, return: portal }),
        signal: AbortSignal.timeout(15000),
    });
    const cookie = response.headers.getSetCookie().find(c => c.startsWith("fesmu_at="))?.split(";")[0];
    if (response.status !== 302 || !cookie) throw Error("Не выполнен вход " + username);
    return async function rpc(path, body = {}, status = 200) {
        const res = await fetch("http://127.0.0.1:28200/" + path, {
            method: "POST", headers: { cookie, "Content-Type": "application/json" }, body: JSON.stringify(body),
            signal: AbortSignal.timeout(15000),
        });
        assert.equal(res.status, status, username + " " + path + " HTTP " + res.status);
        if (res.status !== 204) return res.json();
    }
}

await setupAccess(await login("admin"), users);
sql("tasks-db", "tasks", "postgres", `
DO $$
DECLARE
    support bigint := (SELECT id FROM directions WHERE code='it');
BEGIN
    IF EXISTS (SELECT FROM direction_access WHERE direction_id=support)
       OR EXISTS (
        WITH expected(actor, roles) AS (VALUES
            ('${uuid("task-dispatch")}'::uuid, ARRAY['assigner','deadline_editor','priority_editor','registrar']),
            ('${uuid("task-executor")}'::uuid, ARRAY['executor']),
            ('${uuid("admin")}'::uuid, ARRAY['assigner','deadline_editor','executor','priority_editor','registrar'])
        ), actual AS (
            SELECT user_uuid AS actor, array_agg(role::text ORDER BY role) AS roles
            FROM effective_direction_access WHERE direction_id=support GROUP BY user_uuid
        )
        SELECT FROM expected FULL JOIN actual USING(actor) WHERE expected.roles IS DISTINCT FROM actual.roles
    ) THEN RAISE EXCEPTION 'Проверьте группы доступа к заявкам ИТ-поддержки'; END IF;
END $$;`);
for (const username of ["admin", "task-dispatch", "task-executor", "staff"]) {
    const rpc = await login(username);
    const access = await rpc("tasks.service.TaskService/GetMyTaskAccess");
    assert.equal(Boolean(access.canViewQueues), username !== "staff", username);
    assert.equal(Boolean(access.canExecute), username === "admin" || username === "task-executor", username);
}

const campus = "contract.campus.portal.PortalService/";
const test = "contract.campus.test.service.TestService/";
const dorm = "contract.campus.dormitory.service.DormitoryService/";
const resident = await login("student-10101-2");
const { user } = await resident("contract.service.v1.UserService/UserMe");
const warden = await login("warden");
await warden(campus + "ResidenceSave", { residence: { userId: user.mdmId, building: 3, room: "305" } });
const { profile } = await resident(campus + "Profile");
assert.equal(profile.dormitory.room, "305");
assert.equal(profile.dormitory.building, "USER_DORMITORY_BUILDING_3");
await resident(dorm + "RegistrationCalendar");
await resident(dorm + "RegistrationFetch", { includeAll: true }, 403);
await warden(dorm + "RegistrationFetch", { includeAll: true });

const deanPrograms = {
    dean: ["10"], "dean-20": ["20"], "dean-30": ["30"], "dean-40": ["11", "40"],
    "dean-60": ["60", "62", "64"], "dean-71": ["55", "56", "57", "71"],
};
for (const username of ["admin", "admin-review", "staff", "staff2", "audit", "head", "rector", "office-1", "office-2", "chair-35", "chair-17",
    "teacher-42-1", "teacher-35-2", "student-10101-1", "task-dispatch", "accounting", "testing", "approval", "clinic", ...Object.keys(deanPrograms)]) {
    const rpc = await login(username);
    const schedula = (method, body, status) => rpc("contract.schedula.service.SchedulaService/" + method, body, status);
    const planner = username.startsWith("office-") || username === "admin";
    if (planner || username === "teacher-42-1" || username === "chair-35") {
        const capabilities = await schedula("ScheduleFetch", { personal: true, capabilitiesOnly: true });
        assert.equal(Boolean(capabilities.canEdit), planner, username);
        assert.equal(Boolean(capabilities.canPublish), planner, username);
    }
    if (!planner) await schedula("WorkloadFetch", { termId: "ld-2026" }, 403);
    if (username === "office-1") await seedSchedula(schedula, users, async department => {
        const chair = await login("chair-" + department);
        return (method, body) => chair("contract.schedula.service.SchedulaService/" + method, body);
    });
    const salary = "contract.fesmu.salaria.v1.SalariaService/";
    if (username.startsWith("student-")) {
        await rpc(salary + "Overview", {}, 403);
    } else {
        const overview = await rpc(salary + "Overview");
        const { latest, periods } = overview;
        assert.equal(latest, "2026-11", username);
        const employee = employees.find(e => e.login === username);
        if (employee) assert.equal(periods.length, employee.months, username);
        else assert.ok(periods.length >= 11, username);
        assert.equal(Boolean(overview.canImport), username === "accounting", username);
        assert.equal(Boolean(overview.canMonitor), ["admin", "accounting"].includes(username), username);
        assert.equal(Boolean(overview.canAnswerQuestions), ["admin", "accounting"].includes(username), username);
        assert.equal(Boolean(overview.canAudit), ["admin", "audit"].includes(username), username);
        const { canManage, managementScopes = [], grants = [] } = await rpc(salary + "PayrollAccessFetch");
        const managesAccess = username === "admin" || username === "admin-review";
        assert.equal(Boolean(canManage), managesAccess, username);
        assert.deepEqual(managementScopes.sort(), managesAccess ? ["analytics", "audit", "monitor", "payslip_import", "payslip_question"] : [], username);
        if (username === "head" || username === "chair-17") {
            assert.deepEqual(grants, [{ permission: "PAYROLL_PERMISSION_UNIT_SUMMARY", unitId: username === "head" ? "it" : "nursing" }], username);
        } else if (username === "admin" || username === "rector") {
            const units = [...new Set(employees.map(e => e.unit))].sort();
            const expected = [{ permission: "PAYROLL_PERMISSION_UNIVERSITY_SUMMARY" }];
            for (const unitId of units) expected.push({ permission: "PAYROLL_PERMISSION_UNIT_SUMMARY", unitId });
            if (username === "admin") {
                for (const unitId of units) expected.push({ permission: "PAYROLL_PERMISSION_UNIT_DETAIL", unitId });
            }
            assert.deepEqual(grants, expected, username);
        } else {
            assert.deepEqual(grants, [], username);
        }
        const { documents } = await rpc(salary + "Month", { period: latest });
        const user = users.find(u => u.login === username);
        assert.ok(documents.some(d => d.slip?.employee === [user.last_name, user.first_name, user.patronymic].filter(Boolean).join(" ")), username);
    }
    if (username === "admin") {
        const { pending } = await rpc(salary + "ProtectedAccessSave", {
            scope: "analytics", expectedRevision: "0", reason: "Проверка начислений руководителем отдела ИТ-сопровождения",
            group: {
                name: "Детализация отдела ИТ-сопровождения", members: [uuid("head")],
                rights: [{ permission: "unit_detail", unitId: "it" }],
            },
        });
        assert.ok(pending, "Расширение доступа требует второго согласующего");
    }
    if (username === "admin-review") {
        await rpc(salary + "PayrollPermissionsFetch", {}, 403);
        const { pending } = await rpc(salary + "ProtectedAccessFetch", { scope: "analytics" });
        assert.equal(pending.length, 1);
        assert.deepEqual(pending[0].change.group.members, [uuid("head")]);
        assert.deepEqual(pending[0].change.group.rights, [{ permission: "unit_detail", unitId: "it" }]);
        const { groups } = await rpc(salary + "ProtectedAccessFetch", { scope: "audit" });
        const exception = login => groups.find(g => g.individual && g.members.includes(uuid(login)));
        assert.ok(exception("audit")?.reason && !exception("audit").expiresAt);
        assert.ok(Date.parse(exception("staff2")?.expiresAt) < Date.now());
    }
    if (username === "task-dispatch") {
        const catalog = await rpc("tasks.service.CatalogService/ListRequestServices");
        assert.ok(catalog.services.some(service => service.code === "portal"));
    }
    if (username === "clinic") await rpc("contract.campus.control.service.ContentService/ContentList");
    if (username === "student-10101-1") await rpc(test + "StudentSessionsList");
    if (["teacher-42-1", "testing", "approval"].includes(username)) {
        await rpc(test + "TestsList", { type: 1 }, username === "teacher-42-1" ? 200 : 403);
        await rpc(test + "TestsList", { type: 2 }, username === "testing" ? 200 : 403);
        await rpc(test + "TestSessionsList", { type: 2 }, username === "teacher-42-1" ? 403 : 200);
    }
    const programs = deanPrograms[username];
    if (username === "admin" || programs) {
        const { students } = await rpc("contract.service.v1.DeaneryService/DeaneryStudentFetch");
        const books = users.filter(u => u.book && (!programs || programs.includes(u.book.slice(0, 2)))).map(u => u.book).sort();
        assert.deepEqual(students.map(s => s.recordBook).sort(), books, username);
        if (programs) {
            const grades = await rpc(campus + "Grades");
            assert.deepEqual(grades.students.map(s => s.student.recordBook).sort(), books, username);
        }
        assert.ok(students.every(s => s.course === Number(s.group[2]) && s.login && Boolean(s.hasAccount) === enabled.has(s.login)));
    }
}
console.log(portal, users.length, "профилей,", logins.length, "логинов,", employees.length + 2, "сотрудников с листками. Пароль — логин + 123. См. dev/test-seed/README.md");
