import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import test from "node:test";
import { isDeepStrictEqual } from "node:util";
import { disciplines, facilities } from "./catalog.mjs";
import { directory } from "./people.mjs";
import { calendar, coursePlans, savePlans } from "./plans.mjs";
import { portal, readPlan } from "./portal.mjs";
import { connect, root, sql, term } from "./stand.mjs";

const ui = await portal();
const source = root + "schedula-files/";

test("Составы и права стенда воспроизводимы, у двух кафедр разные сотрудники", () => {
    const plan = { programCode: "31.05.01", course: 1, count: 293, groupCount: 20 };
    const people = directory(plan, ui);
    assert.ok(isDeepStrictEqual(directory(plan, ui), people));
    assert.throws(() => directory({ ...plan, groupCount: 19 }, ui), /CSV и PLX различается/);
    for (const key of ["login", "email", "object_guid"]) assert.equal(new Set(people.map(p => p[key])).size, people.length);
    assert.equal(people.filter(p => p.permissions?.includes("schedule_publication.post")).length, 2);
    assert.ok(people.every(p => !p.permissions?.includes("schedule.post") && p.role !== 4));
    const teachers = people.filter(p => p.role === 3);
    const assignments = teachers.flatMap(p => p.appointments);
    assert.equal(teachers.length, 322);
    assert.equal(assignments.length, 332);
    assert.equal(new Set(assignments.map(a => a.source_key)).size, 332);
    assert.equal(new Set(assignments.map(a => a.department)).size, 44);
    for (const [id, count] of [[35, 18], [42, 5]]) {
        const staff = people.filter(p => p.department === id);
        assert.equal(staff.filter(p => p.permissions?.includes("schedule_assignments.post")).length, 1);
        assert.equal(teachers.filter(p => p.appointments.some(a => a.department === id)).length, count);
    }
    const students = people.filter(p => p.book);
    assert.equal(students.length, 291);
    assert.equal(new Set(students.map(p => p.group + "/" + p.book)).size, 291);
    const groups = Map.groupBy(students, p => p.group);
    assert.deepEqual([...groups.keys()], Array.from({ length: 20 }, (_, i) => String(10101 + i)));
    for (const members of groups.values()) {
        assert.ok(members.length >= 12 && members.length <= 15);
        assert.ok(members.every((p, i) => p.subgroup === String(i % 2 + 1)));
    }
});

test("Карта даёт приоритет лечебному делу, одинаковые номера в разных корпусах сохраняются", () => {
    const medicine = { name: "Анатомия", plan: "310501-1-2026.plx", department: "4-НИТАСКОХ", departmentCode: "4" };
    const other = { ...medicine, plan: "310502-1-2026.plx", department: "34-Хим", departmentCode: "34" };
    assert.equal(disciplines(ui, [other, medicine]).subjects[0].departmentId, 35);
    const col = { number: "201", department: "Кафедра химии", source: "лист!C3", capacity: 18 };
    const { rooms } = facilities(ui, [{ ...col, site: "Корпус №1" }, { ...col, site: "Корпус №2" }, { ...col, site: "Корпус №1" }]);
    assert.deepEqual(rooms.map(r => r.departmentId), [42, 42]);
    assert.notEqual(rooms[0].room.id, rooms[1].room.id);
});

test("Праздник не превращается в каникулы и не разрывает период занятий", () => {
    const dates = { dateFrom: "2026-11-02", dateTo: "2026-11-08" };
    assert.deepEqual(calendar(ui, [["2026-11-02", 1], ["2026-11-04", 15], ["2026-11-05", 1]], dates),
        [{ ...dates, type: ui.PeriodType.CLASSES }]);
});

test("Сидер сохраняет только оба семестра первого курса лечебного дела", async () => {
    const pair = (course, facultyId) => [1, 2].map(semester => ({ semester, course, facultyId, groups: ["10101"] }));
    const first = pair(1, "medicine");
    const calls = [];
    await savePlans(async (method, body) => {
        if (method === "CoursePlanFetch") return {};
        calls.push([method, body]);
    }, [pair(2, "medicine"), first, pair(1, "other")]);
    const expected = { plan: first[0], secondPlan: first[1] };
    assert.deepEqual(calls, [["CoursePlanPreview", expected], ["CoursePlanSave", expected]]);
});

test("Повторный запуск оставляет существующие планы и размещения без записи", async () => {
    const pair = [1, 2].map(semester => ({ semester, course: 1, facultyId: "medicine" }));
    await savePlans(async method => {
        assert.equal(method, "CoursePlanFetch");
        return { plans: pair };
    }, [pair]);
});

test("порог меняет виды из реальных PLX, сохраняя часы и идентификаторы обоих семестров", { skip: !process.env.SCHEDULA_CHECK_STAND }, () => {
    const file = source + "310501-4-2023.plx";
    const senior = readPlan(ui, file);
    const junior = readPlan(ui, file, 5);
    for (const [i, sem] of senior.semesters.entries()) {
        const rows = junior.semesters[i].required;
        assert.equal(rows.filter(row => row.type === ui.EventType.CYCLE).length, 0);
        assert.equal(sem.required.filter(row => row.type === ui.EventType.CYCLE).length, [10, 7][i]);
        const hours = row => [row.sourceKey, row.plannedHours];
        assert.deepEqual(sem.required.map(hours), rows.map(hours));
    }
    const ids = senior.semesters.flatMap(s => s.required.map(row => row.sourceKey));
    assert.ok(ids.includes("plx-31.05.01-2023-Б1.О.13-2"));
    assert.ok(ids.includes("plx-31.05.01-2023-Б1.О.31-116"));
    const spring = readPlan(ui, source + "310501-6-2021.plx").semesters[1];
    const electiveCycles = spring.optional.flatMap(o => o.variants.flatMap(v => v.hours)).filter(r => r.type === ui.EventType.CYCLE);
    assert.equal(electiveCycles.length, 4);
    assert.equal(spring.required.find(r => r.code === "Б3.01(Г)").type, ui.EventType.GIA);
});

test("Стенд с исходными PLX, привязками кафедр и пустой сеткой", { skip: !process.env.SCHEDULA_CHECK_STAND }, async () => {
    const data = readdirSync(source).filter(name => /^310501-.*\.plx$/.test(name)).sort().map(name => readPlan(ui, source + name));
    const office = await connect("office-2");
    const { catalog, studentGroups, departmentRooms } = await office("CatalogFetch");
    const { plans, plxDepartments } = await office("CoursePlanFetch", { termId: term.id });
    assert.deepEqual(plans.map(p => p.id).sort(), ["ld-1-1", "ld-1-2"]);
    assert.equal(plxDepartments.length, 37);
    assert.equal(catalog.subjects.length, 517);
    assert.equal(catalog.rooms.filter(r => r.id !== "schedula-remote").length, 226);
    assert.equal(studentGroups.length, 20);
    const groups = studentGroups.map(g => g.group).sort();
    assert.deepEqual(groups, Array.from({ length: 20 }, (_, i) => String(10101 + i)));
    assert.ok(studentGroups.every(g => g.courses.includes(1) && g.subgroups.toSorted().join() === "1,2"));
    const students = sql("mdm", `SELECT u.uuid, s."group" FROM users u JOIN students s ON s.user_id = u.id
        WHERE s.status = 1 ORDER BY u.uuid`).trim().split("\n");
    const members = sql("schedula", `SELECT student_id, "group" FROM subgroup_memberships
        WHERE date_from = '${term.dateFrom}' AND date_to = '${term.dateTo}' ORDER BY student_id`).trim().split("\n");
    assert.equal(students.length, 291);
    assert.equal(new Set(students.map(row => row.split("|")[0])).size, students.length);
    assert.deepEqual([...new Set(students.map(row => row.split("|")[1]))].sort(), groups);
    assert.ok(isDeepStrictEqual(members, students), "Состав подгрупп Schedula расходится с зачислениями MDM");
    for (const login of ["student-10101-1", "student-10101-2", "teacher-35-1", "teacher-42-1"]) {
        const call = await connect(login);
        await call("ScheduleFetch", { personal: true });
    }
    assert.equal(departmentRooms.length, 205);
    const { report, result } = coursePlans(ui, data, catalog.subjects, "medicine", groups);
    assert.equal(report.filter(r => r.matched && !r.optional).length, 212);
    assert.equal(report.filter(r => r.typeRequired).length, 0);
    assert.equal(report.filter(r => r.matched && r.optional).length, 28);
    const cycleRows = report.filter(r => r.type === "CYCLE");
    assert.equal(cycleRows.filter(r => r.semester === 1).length, 28);
    assert.equal(cycleRows.filter(r => r.semester === 2).length, 22);
    const missing = data.flatMap(p => p.semesters.flatMap(s =>
        ui.plxPlanLines([], s.required, catalog.subjects, ui.TEACHING_DEPARTMENT_OPTIONS, s.optional, plxDepartments)))
        .filter(l => !l.subjectId || !l.departmentId);
    assert.deepEqual(missing.map(l => l.source.code), ["Б3.01(Г)"]);
    for (const expected of result.flat().filter(p => p.course === 1)) {
        const plan = plans.find(p => p.id === expected.id);
        assert.deepEqual(plan.groups, expected.groups);
        assert.deepEqual(plan.calendar.map(s => ({ ...s, type: ui.PeriodType[s.type.replace("PERIOD_TYPE_", "")] })), expected.calendar);
        assert.deepEqual(plan.disciplines.map(d => ({ ...d, type: ui.EventType[d.type.replace("EVENT_TYPE_", "")],
            subgroup: d.subgroup ?? "", instructorId: d.instructorId ?? "" })), expected.disciplines);
    }
    const { items } = await office("WorkloadFetch", { termId: term.id });
    assert.equal(items.length, 820);
    assert.deepEqual([...new Set(items.flatMap(i => i.audiences.map(a => a.group)))].sort(), groups);
    assert.equal(items.filter(i => i.coursePlanId === "ld-1-1").length, 400);
    assert.equal(items.filter(i => i.coursePlanId === "ld-1-2").length, 420);
    assert.ok(items.every(i => i.type !== "EVENT_TYPE_CYCLE"));
    assert.ok(items.every(i => !i.draftHours && !i.publishedHours));
    for (const [login, departmentId] of [["anatomy", 35], ["chemistry", 42]]) {
        const call = await connect(login);
        assert.deepEqual((await call("ScheduleFetch", { capabilitiesOnly: true })).assignmentDepartments, [departmentId]);
        const board = await call("DepartmentBoardFetch", { termId: term.id, departmentId, minBreak: 10 });
        await assert.rejects(call("DepartmentBoardFetch", { termId: term.id, departmentId: departmentId === 35 ? 42 : 35,
            minBreak: 10 }), /403/);
        assert.equal(board.instructors.length, departmentId === 35 ? 18 : 5);
        assert.ok(board.rooms.length > 0);
    }
});
