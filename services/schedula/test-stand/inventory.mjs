import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { fetchFacilities } from "./catalog.mjs";
import { portal } from "./portal.mjs";
import { connect, here, sql, term } from "./stand.mjs";

const ui = await portal();
const office = await connect("office-1");
const { catalog, departmentRooms, studentGroups } = await office("CatalogFetch");
const { plans, plxDepartments } = await office("CoursePlanFetch", { termId: term.id });
const { items } = await office("WorkloadFetch", { termId: term.id });
const { report, skipped } = JSON.parse(readFileSync(here + ".local/report.json", "utf8"));
const users = JSON.parse(sql("mdm", `SELECT json_agg(u ORDER BY login) FROM (
    SELECT username AS login, concat_ws(' ', last_name, first_name, patronymic) AS name,
        users.uuid, role, employees.department, employees.position, record_book,
        (SELECT string_agg(permission, ', ' ORDER BY permission) FROM user_permissions WHERE user_id = users.id) AS rights
    FROM users JOIN user_roles ON user_roles.user_id = users.id
    LEFT JOIN employees ON employees.user_id = users.id LEFT JOIN students ON students.user_id = users.id
    WHERE email = username || '@example.invalid') u`));
const roster = JSON.parse(sql("schedula", `SELECT json_object_agg(student_id, json_build_array("group", subgroup))
    FROM subgroup_memberships WHERE date_from = '${term.dateFrom}' AND date_to = '${term.dateTo}'`));
assert.equal(new Set(users.map(u => u.uuid)).size, 619);
assert.equal(users.filter(u => u.role === 3).length, 332);
assert.equal(users.filter(u => u.role === 1).length, 291);
assert.deepEqual(plans.map(p => p.id).sort(), ["ld-1-1", "ld-1-2"]);
assert.equal(items.length, 820);
assert.equal(sql("schedula", "SELECT count(*) FROM events").trim(), "0", "Выгрузите данные до размещения занятий");

const intro = readFileSync(here + "SEEDS.md", "utf8")
    .replace(/\]\((?![a-z]+:|[#/])/gi, "](../").replaceAll("](../.local/", "](");
const lines = [intro, "## Полные таблицы стенда", "",
    "[Сотрудники](#сотрудники) · [Группы](#группы) · [Планы](#планы) · [Аудитории](#аудитории) · [Дисциплины](#дисциплины) · [Студенты](#студенты)", ""];
function table(title, columns, rows) {
    const row = cells => "| " + cells.map(c => String(c ?? "—").replaceAll("|", "\\|").replace(/\s+/g, " ")).join(" | ") + " |";
    lines.push("### " + title, "", row(columns), row(columns.map(() => "---")), ...rows.map(row), "");
}
const dept = id => id && id + " · " + ui.DEPARTMENT_LABEL[id];
const byLogin = (a, b) => a.login.localeCompare(b.login, "ru", { numeric: true });
const staff = users.filter(u => u.role !== 1).sort(byLogin);
const students = users.filter(u => u.role === 1).sort(byLogin);
for (const [role, title] of [[2, "Сотрудники"], [3, "Преподаватели"]]) {
    table(title, ["Логин", "ФИО", "Подразделение", "Код должности", "Прямые права"],
        staff.filter(u => u.role === role).map(u => [u.login, u.name, dept(u.department), u.position, u.rights]));
}
table("Соответствия кафедр", ["Код PLX", "Название в PLX", "Кафедра MDM"],
    plxDepartments.sort((a, b) => a.number - b.number).map(d => [d.number + "-" + d.abbreviation, d.name, dept(d.departmentId)]));
const byGroup = Map.groupBy(students, u => roster[u.uuid][0]);
table("Группы", ["Курс", "Группа", "Подгруппа 1", "Подгруппа 2", "Всего"], studentGroups.map(g => {
    const members = byGroup.get(g.group) ?? [];
    const first = members.filter(u => roster[u.uuid][1] === "1").length;
    return [g.courses.join(", "), g.group, first, members.length - first, members.length];
}));
table("Праздники", ["Дата", "Название"], catalog.holidays.map(h => [h.date, h.name]));
const subjects = new Map(catalog.subjects.map(s => [s.id, s.name]));
const types = { LECTURE: "Лекция", CLASS: "Практическое занятие", LAB: "Лабораторное занятие",
    CONSULTATION: "Консультация", PRACTICE: "Практика", CYCLE: "Цикл" };
const periods = { CLASSES: "Занятия", PRACTICE: "Практика", EXAMS: "Сессия", HOLIDAYS: "Каникулы" };
lines.push("## Планы", "", "Каждая строка действует для каждой перечисленной группы. Сумма часов указана на одну группу. Норма для циклов и практик указана на день.", "");
const byPlan = Map.groupBy(items, i => i.coursePlanId);
for (const p of plans) {
    const byDiscipline = Map.groupBy(byPlan.get(p.id) ?? [], i => i.disciplineId);
    const groups = [...p.groups].sort();
    lines.push(`### ${p.course} курс · ${p.semester} семестр · ${p.id}`, "", p.groups.join(", "), "");
    table("Календарь " + p.id, ["С", "По", "Период"], p.calendar.map(c =>
        [c.dateFrom, c.dateTo, periods[c.type.slice(12)] ?? c.type]));
    table("Нагрузка " + p.id, ["Дисциплина", "MDM", "Вид", "Ак. ч.", "Норма", "Групп"], p.disciplines.map(d => {
        const rows = byDiscipline.get(d.id) ?? [];
        assert.deepEqual(rows.map(i => i.audiences[0].group).sort(), groups);
        assert.ok(rows.every(i => i.type === d.type && i.plannedHours === d.plannedHours && i.hoursPerClass === d.hoursPerClass));
        return [subjects.get(d.subjectId), d.departmentId, types[d.type.slice(11)] ?? d.type, d.plannedHours, d.hoursPerClass, rows.length];
    }));
}
const rooms = await fetchFacilities(office, "Room", "rooms");
const siteIds = new Set(rooms.map(r => r.siteId));
const sites = catalog.sites.filter(s => siteIds.has(s.id));
assert.equal(rooms.length, 226);
assert.equal(sites.length, 48);
table("Площадки", ["№", "Название", "Адрес", "Клиническая"], sites.map((s, i) => [i + 1, s.name, s.address, s.clinical ? "Да" : "Нет"]));
table("Аудитории", ["Площадка", "Номер", "Название", "Мест", "Кафедра MDM", "Источник"], rooms.map(r =>
    [sites.findIndex(s => s.id === r.siteId) + 1, r.roomNumber, r.name, r.capacity,
        departmentRooms.find(d => d.roomId === r.id)?.departmentId, r.description]));
table("Дисциплины", ["Код MDM", "Кафедра", "Дисциплина"], catalog.subjects.map(s =>
    [s.departmentId, ui.DEPARTMENT_LABEL[s.departmentId], s.name]));
table("Пропуски в карте", ["Название", "Кафедры", "Причина"], skipped.map(s =>
    [s.name, s.departments.join(", "), s.reason === "unmapped" ? "Нет соответствия" : "Несколько вариантов"]));
table("Строки вне нагрузки", ["Курс", "Семестр", "Блок", "Название", "Часы", "Причина"], report.filter(r => r.course === 1 && (r.optional || r.skipped))
    .map(r => [r.course, r.semester, r.code, r.name, r.hours, r.skipped ?? "По выбору"]));
table("Студенты", ["Группа", "Подгруппа", "Логин", "ФИО", "Зачётка"], students.map(u =>
    [...roster[u.uuid], u.login, u.name, u.record_book]));
const output = here + ".local/SEEDS.md";
writeFileSync(output, lines.join("\n"), { mode: 0o600 });
console.log(output);
