import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import test from "node:test";
import { disciplines, facilities } from "./catalog.mjs";
import { directory } from "./people.mjs";
import { calendar, coursePlans, savePlans } from "./plans.mjs";
import { portal, readPlan } from "./portal.mjs";
import { connect, root, term } from "./stand.mjs";

const ui = await portal();
const source = root + "schedula-files/";

test("Составы и права стенда воспроизводимы, у двух кафедр разные сотрудники", () => {
    const plans = [293, 279, 236, 253, 203, 202].map((count, i) => ({ course: i + 1, count, groupCount: i < 4 ? 20 : 18 }));
    const people = directory(plans, ui);
    assert.deepEqual(directory(plans, ui), people);
    for (const key of ["login", "email", "object_guid"]) assert.equal(new Set(people.map(p => p[key])).size, people.length);
    assert.equal(people.filter(p => p.permissions?.includes("schedule_publication.post")).length, 2);
    assert.ok(people.every(p => !p.permissions?.includes("schedule.post") && p.role !== 4));
    for (const id of [35, 42]) {
        const staff = people.filter(p => p.department === id);
        assert.equal(staff.filter(p => p.permissions?.includes("schedule_assignments.post")).length, 1);
        assert.equal(staff.filter(p => p.role === 3).length, 3);
    }
    const students = people.filter(p => p.book);
    assert.equal(new Set(students.map(p => p.book)).size, 1466);
    assert.equal(new Set(students.map(p => p.group)).size, 116);
    assert.equal(new Set(students.map(p => p.group + "/" + p.subgroup)).size, 232);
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
    assert.equal(plans.length, 12);
    assert.equal(plxDepartments.length, 37);
    assert.equal(catalog.subjects.length, 517);
    assert.equal(catalog.rooms.filter(r => r.id !== "schedula-remote").length, 226);
    assert.equal(studentGroups.length, 116);
    assert.equal(departmentRooms.length, 205);
    const { report, result } = coursePlans(ui, data, catalog.subjects, "medicine");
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
    for (const expected of result.flat()) {
        const plan = plans.find(p => p.id === expected.id);
        assert.deepEqual(plan.groups, expected.groups);
        assert.deepEqual(plan.calendar.map(s => ({ ...s, type: ui.PeriodType[s.type.replace("PERIOD_TYPE_", "")] })), expected.calendar);
        assert.deepEqual(plan.disciplines.map(d => ({ ...d, type: ui.EventType[d.type.replace("EVENT_TYPE_", "")],
            subgroup: d.subgroup ?? "", instructorId: d.instructorId ?? "" })), expected.disciplines);
    }
    const { items } = await office("WorkloadFetch", { termId: term.id });
    assert.equal(items.length, 4166);
    const cycles = items.filter(i => i.type === "EVENT_TYPE_CYCLE");
    assert.equal(cycles.filter(i => i.semester === 1).length, 524);
    assert.equal(cycles.filter(i => i.semester === 2).length, 410);
    assert.ok(items.every(i => !i.draftHours && !i.publishedHours));
    for (const [login, departmentId] of [["anatomy", 35], ["chemistry", 42]]) {
        const call = await connect(login);
        assert.deepEqual((await call("ScheduleFetch", { capabilitiesOnly: true })).assignmentDepartments, [departmentId]);
        const board = await call("DepartmentBoardFetch", { termId: term.id, departmentId, minBreak: 10 });
        await assert.rejects(call("DepartmentBoardFetch", { termId: term.id, departmentId: departmentId === 35 ? 42 : 35,
            minBreak: 10 }), /403/);
        assert.equal(board.instructors.length, 3);
        assert.ok(board.rooms.length > 0);
    }
});
