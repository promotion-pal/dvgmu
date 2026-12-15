import assert from "node:assert/strict";

export async function seedSchedula(rpc, users) {
    const groups = [...new Set(users.map(u => u.group).filter(g => /^101\d{2}$/.test(g)))].sort();
    assert.equal(groups.length, 20);
    const term = { id: "ld-2026", name: "2026/27", academicYear: 2026, dateFrom: "2026-09-01", dateTo: "2027-08-31" };
    const faculty = { id: "medicine", name: "Лечебное дело" };
    const subjects = [
        { id: "anatomy", name: "Анатомия", departmentId: 35 },
        { id: "chemistry", name: "Химия", departmentId: 42 },
    ];
    await rpc("CatalogSave", { subjectsCreateOnly: true, catalog: { subjects } });
    await rpc("CatalogSave", { catalog: { terms: [term] } });
    await rpc("FacultySave", { faculty });

    function semester(number, dateFrom, dateTo) {
        return {
            id: "ld-1-" + number, termId: term.id, facultyId: faculty.id, course: 1, semester: number,
            dateFrom, dateTo, groups, calendar: [{ type: "PERIOD_TYPE_CLASSES", dateFrom, dateTo }],
            disciplines: [
                { id: "anatomy-class", subjectId: "anatomy", departmentId: 35, type: "EVENT_TYPE_CLASS", plannedHours: 32, hoursPerClass: 2 },
                { id: "anatomy-lecture", subjectId: "anatomy", departmentId: 35, type: "EVENT_TYPE_LECTURE", plannedHours: 16, hoursPerClass: 2 },
                { id: "chemistry-lab", subjectId: "chemistry", departmentId: 42, type: "EVENT_TYPE_LAB", plannedHours: 16, hoursPerClass: 2 },
            ],
        };
    }
    const pair = { plan: semester(1, term.dateFrom, "2027-01-31"), secondPlan: semester(2, "2027-02-01", term.dateTo) };
    await rpc("CoursePlanPreview", pair);
    await rpc("CoursePlanSave", pair);
    const { items } = await rpc("WorkloadFetch", { termId: term.id });
    for (const number of [1, 2]) {
        const audiences = items.filter(i => i.semester === number).flatMap(i => i.audiences.map(a => a.group));
        assert.deepEqual([...new Set(audiences)].sort(), groups);
    }
    const row = items.find(i => i.semester === 1 && i.type === "EVENT_TYPE_CLASS" && i.audiences.some(a => a.group === groups[0]));
    const { days } = await rpc("GroupWeekFetch", {
        group: groups[0], day: {
            workloadId: row.id, revision: row.revision, departmentId: row.departmentId, date: row.dateFrom,
            repeat: { dateTo: row.dateTo, recurrence: "RECURRENCE_WEEKLY" },
        },
    });
    assert.ok(days.some(day => day.slots?.length), "В шахматке нет слотов");
    console.log("Шахматка", groups.length, "групп,", items.length, "позиций нагрузки");
}
