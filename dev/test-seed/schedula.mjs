import assert from "node:assert/strict";
import { holidays, mappings, semesters, subjects } from "./schedula-plx.mjs";
import { seedFirstStream } from "./schedula-first.mjs";

export async function seedSchedula(rpc, users, loginChair) {
    const courseGroups = course => [...new Set(users.map(u => u.group).filter(g => g?.startsWith("10" + course)))].sort();
    const groups = courseGroups(1);
    assert.equal(groups.length, 20);
    const term = { id: "ld-2026", name: "2026/27", academicYear: 2026, dateFrom: "2026-09-01", dateTo: "2027-08-31" };
    const faculty = { id: "medicine", name: "Лечебное дело" };
    const { faculties = [], plxDepartments = [] } = await rpc("CoursePlanFetch", { termId: term.id });
    const { catalog } = await rpc("CatalogFetch");
    await rpc("CatalogSave", { subjectsCreateOnly: true, catalog: { subjects } });
    const terms = catalog.terms?.some(t => t.id === term.id) ? [] : [term];
    const missing = holidays.filter(date => !catalog.holidays?.some(h => h.date === date));
    if (terms.length || missing.length) {
        await rpc("CatalogSave", { catalog: { terms, holidays: missing.map(date => ({ date, name: "Нерабочий день по КУГ" })) } });
    }
    if (!faculties.some(f => f.id === faculty.id)) await rpc("FacultySave", { faculty });
    for (const mapping of mappings) {
        const existing = plxDepartments.find(m => m.number === mapping.number && m.name === mapping.name && m.abbreviation === mapping.abbreviation);
        if (existing) assert.equal(existing.departmentId, mapping.departmentId);
        else await rpc("PlxDepartmentSave", { mapping });
    }

    const expected = [];
    for (const { course, semester, calendar, disciplines } of semesters) {
        const roster = courseGroups(course);
        assert.equal(roster.length, course === 5 ? 18 : 20);
        expected.push({
            id: "ld-" + course + "-" + semester, termId: term.id, facultyId: faculty.id, course, semester,
            dateFrom: calendar[0].dateFrom, dateTo: calendar.at(-1).dateTo, calendar, groups: roster,
            disciplines: disciplines.map(d => ({ ...d, departmentId: subjects.find(s => s.id === d.subjectId).departmentId })),
        });
    }
    for (const course of [1, 2, 5]) {
        const { plans = [] } = await rpc("CoursePlanFetch", { termId: term.id, facultyId: faculty.id, course });
        const [plan, secondPlan] = expected.filter(p => p.course === course && !plans.some(saved => saved.id === p.id));
        if (!plan) continue;
        await rpc("CoursePlanPreview", { plan, secondPlan });
        await rpc("CoursePlanSave", { plan, secondPlan });
    }
    const { items } = await rpc("WorkloadFetch", { termId: term.id });
    for (const plan of expected) {
        const rows = items.filter(i => i.coursePlanId === plan.id);
        assert.equal(rows.length, plan.disciplines.length * plan.groups.length);
        for (const d of plan.disciplines) {
            const matches = rows.filter(i => i.disciplineId === d.id && i.subjectId === d.subjectId &&
                i.departmentId === d.departmentId && i.type === d.type && i.plannedHours === d.plannedHours &&
                i.hoursPerClass === d.hoursPerClass && i.semester === plan.semester);
            assert.deepEqual(matches.map(i => i.audiences[0].group).sort(), plan.groups, plan.id + " " + d.id);
        }
    }
    const row = items.find(i => i.coursePlanId === "ld-1-1" && i.type === "EVENT_TYPE_CLASS" && i.audiences.some(a => a.group === groups[0]));
    const { days } = await rpc("GroupWeekFetch", {
        group: groups[0], day: {
            workloadId: row.id, revision: row.revision, departmentId: row.departmentId, date: row.dateFrom,
            repeat: { dateTo: row.dateTo, recurrence: "RECURRENCE_WEEKLY" },
        },
    });
    assert.ok(days.some(day => day.slots?.length), "В шахматке нет слотов");
    await seedFirstStream(rpc, loginChair, items, term.id);
    console.log("Шахматка", new Set(items.flatMap(i => i.audiences.map(a => a.group))).size, "групп,", items.length, "позиций нагрузки");
}
