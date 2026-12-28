import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { disciplines, facilities, saveFacilities } from "./catalog.mjs";
import { coursePlans, savePlans } from "./plans.mjs";
import { directory } from "./people.mjs";
import { portal, readPlan } from "./portal.mjs";
import { compose, connect, here, root, sql, term, url } from "./stand.mjs";

const { values } = parseArgs({ options: {
    source: { type: "string", default: root + "schedula-files" },
    running: { type: "boolean" }, "catalog-only": { type: "boolean" },
} });
const files = readdirSync(values.source);
function workbook(prefix) {
    const matches = files.filter(name => name.startsWith(prefix) && name.endsWith(".xlsx"));
    assert.equal(matches.length, 1, `Ожидался один файл «${prefix}…xlsx»`);
    return { fileName: matches[0], content: readFileSync(join(values.source, matches[0])).toString("base64") };
}
const map = workbook("Карта дисциплин");
const screen = workbook("ЭКРАН");
const ui = await portal();
const planFiles = files.filter(name => /^310501-.*\.plx$/i.test(name)).sort();
const readPlans = from => planFiles.map(name => readPlan(ui, join(values.source, name), from));
const plans = readPlans();
assert.deepEqual(plans.map(p => [p.programCode, p.academicYear, p.course, p.groupCount]),
    [20, 20, 20, 20, 18, 18].map((n, i) => ["31.05.01", "2026-2027", i + 1, n]));
const people = directory(plans[0], ui);
if (!values.running) compose(["up", "-d", "--wait", "web", "auth"]);
assert.equal(compose(["exec", "-T", "schedula", "printenv", "DB_NAME"]).trim(), "schedula");
const profiles = people.map(p => JSON.stringify(p)).join("\n");
sql("mdm", readFileSync(here + "people.sql", "utf8").replace("-- profiles", profiles));
const accounts = here + ".local/users.json";
mkdirSync(here + ".local", { recursive: true, mode: 0o700 });
const password = existsSync(accounts) ? JSON.parse(readFileSync(accounts))[0].password : randomBytes(9).toString("base64url");
const logins = people.map(({ login, email, first_name, last_name, object_guid }) =>
    ({ login, email, first_name, last_name, object_guid, password }));
const users = JSON.stringify(logins, null, 2);
writeFileSync(accounts, users, { mode: 0o600 });
writeFileSync(here + ".local/access.txt", [
    "Только для локального стенда " + url + "/planner", "Общий тестовый пароль " + password, "",
    ...people.map(p => [p.login, p.last_name, p.first_name, p.patronymic,
        p.group ? p.group + " · подгруппа " + p.subgroup : ui.DEPARTMENT_LABEL[p.department]].join(" ")),
].join("\n"), { mode: 0o600 });
const current = compose(["exec", "-T", "adfs", "sha256sum", "/app/users.json"]).split(" ")[0];
if (current !== createHash("sha256").update(users).digest("hex")) {
    compose(["cp", accounts, "adfs:/app/users.json"]);
    compose(["restart", "adfs"]);
}
const deadline = Date.now() + 60000;
for (const [endpoint, options] of [
    ["http://127.0.0.1:18401/.well-known/jwks.json", {}],
    ["http://127.0.0.1:18400/contract.schedula.service.SchedulaService/PublicScheduleFetch",
        { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }],
]) {
    while (!await fetch(endpoint, { ...options, signal: AbortSignal.timeout(3000) }).then(r => r.ok, () => false)) {
        if (Date.now() > deadline) throw new Error("Сервис не запустился " + endpoint);
        await delay(500);
    }
}
const before = sql("schedula", "SELECT count(*) FROM events");
const office = await connect("office-1");
console.log("MDM", people.length, "профилей");

const { subjects, skipped } = disciplines(ui, (await office("SubjectImportPreview", map)).subjects);
const places = facilities(ui, (await office("RoomImportPreview", screen)).rooms);
console.log("Facilities", places.sites.length, "площадок,", places.rooms.length, "помещений");
await saveFacilities(office, places);
await office("CatalogSave", { catalog: { subjects }, subjectsCreateOnly: true });
console.log("Справочник", subjects.length, "дисциплин, пропущено", skipped.length);

const studentIds = new Map(sql("mdm", `SELECT username, uuid FROM users
    WHERE email LIKE 'student-%@example.invalid'`).trim().split("\n").map(row => row.split("|")));
const members = people.filter(p => p.book).map(p => {
    const student = studentIds.get(p.login);
    assert.ok(student, p.login);
    return [student, p.group, p.subgroup, term.dateFrom, term.dateTo].join("\t");
});
sql("schedula", `BEGIN;
CREATE TEMP TABLE roster (LIKE subgroup_memberships) ON COMMIT DROP;
COPY roster FROM STDIN;
${members.join("\n")}
\\.
INSERT INTO subgroup_memberships SELECT * FROM roster r
WHERE NOT EXISTS (SELECT FROM subgroup_memberships s WHERE s.student_id = r.student_id
    AND s."group" = r."group" AND s.date_from <= r.date_to AND s.date_to >= r.date_from);
COMMIT;`);
const { catalog, studentGroups, departmentRooms } = await office("CatalogFetch");
const faculty = { id: "medicine", name: plans[0].faculty };
const { faculties, plxDepartments = [] } = await office("CoursePlanFetch", { termId: term.id });
const threshold = faculties?.find(f => f.id === faculty.id)?.cycleFromCourse || ui.defaultCycleFromCourse;
const selected = threshold === ui.defaultCycleFromCourse ? plans : readPlans(threshold);
const groups = [...new Set(people.filter(p => p.book).map(p => p.group))].sort();
for (const group of groups) assert.ok(studentGroups.some(g => g.group === group && g.courses.includes(1)),
    `MDM не вернул ${group} на первом курсе`);
const { result, report, mappings } = coursePlans(ui, selected, catalog.subjects, faculty.id, groups);
writeFileSync(here + ".local/report.json", JSON.stringify({ skipped, report }, null, 2));
if (!catalog.terms?.some(t => t.id === term.id)) {
    const dates = new Set(plans.flatMap(p => p.days.filter(([, code]) => code === 15).map(([date]) => date)));
    const holidays = [...dates].map(date => ({ date, name: "Нерабочий день по КУГ" }));
    await office("CatalogSave", { catalog: { terms: [term], holidays } });
}
if (!faculties?.some(f => f.id === faculty.id)) await office("FacultySave", { faculty });
for (const mapping of mappings) {
    const current = plxDepartments.find(m => m.number === mapping.number && m.abbreviation === mapping.abbreviation && m.name === mapping.name);
    if (!current) await office("PlxDepartmentSave", { mapping });
    else assert.equal(current.departmentId, mapping.departmentId, "Уже назначена другая кафедра " + mapping.name);
}
console.log("Соответствий кафедр PLX", mappings.length);
if (!values["catalog-only"]) await savePlans(office, result);
const after = sql("schedula", "SELECT count(*) FROM events");
assert.equal(after, before, "Изменилось количество занятий");
console.log(studentGroups.length, "групп,", members.length, "студентов,", departmentRooms.length, "закреплений помещений");
console.log("Занятий", after.trim(), url + "/planner", "Учётные записи", here + ".local/access.txt");
