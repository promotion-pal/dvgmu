import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { create } from "@bufbuild/protobuf";
import { createSchedulaServer } from "./schedula-vite.ts";
import type * as Catalog from "../src/features/campus/widgets/education/education.catalog.ts";
import type * as Disciplines from "../src/features/campus/widgets/education/education.disciplines.data.ts";
import type * as Education from "../src/features/campus/widgets/education/education.fn.ts";
import type * as Entities from "@fesmu/contract/mdm/entity/user.entity_pb";

const vite = await createSchedulaServer();
const root = "/src/features/campus/widgets/education";
const { educationCoursesByFaculty } = await vite.ssrLoadModule(root + "/education.catalog.ts") as typeof Catalog;
const { educationDisciplineCatalog } = await vite.ssrLoadModule(root + "/education.disciplines.data.ts") as typeof Disciplines;
const { mapStudentProfiles, summarizeEducation } = await vite.ssrLoadModule(root + "/education.fn.ts") as typeof Education;
const { UserFullSchema } = await vite.ssrLoadModule("@fesmu/contract/mdm/entity/user.entity_pb") as typeof Entities;

test("ведомость показывает весь состав, средний балл учитывает только оценки", () => {
    const students = mapStudentProfiles([
        create(UserFullSchema, { student: { id: 1n, group: "10101" } }),
        create(UserFullSchema, { student: { id: 2n, group: "10101", education: [
            { grade: 0 }, { grade: 2 }, { grade: 5 },
        ] } }),
    ]);
    assert.deepEqual(students.map(student => student.id), ["1", "2"]);
    assert.equal(students[0].records.length, 0);
    const summary = summarizeEducation(students);
    assert.deepEqual(summary.gradeValues, [2, 5]);
    assert.equal(summary.averageGrade, 3.5);
    assert.equal(summary.allRecords.length, 3);
});

test("зимний перечень сохраняет курс и не подставляет дисциплины соседнего курса", () => {
    assert.equal(educationCoursesByFaculty[40]?.at(-1), 5);
    const missing: string[] = [];
    for (const [faculty, courses] of Object.entries(educationCoursesByFaculty)) {
        for (const course of courses ?? []) {
            const rows = educationDisciplineCatalog.filter(row => row.facultyCode === Number(faculty) && row.course === course);
            if (!rows.length) missing.push(faculty + "/" + course);
            assert.ok(rows.every(row => row.semester === 2 * course - 1));
        }
    }
    assert.deepEqual(missing, ["55/1", "56/1", "60/1", "62/1", "62/2", "64/1", "64/2", "71/1"]);
    assert.ok(educationDisciplineCatalog.some(row => row.facultyCode === 30 && row.course === 5 && row.subject === "Детская стоматология"));
    assert.ok(educationDisciplineCatalog.some(row => row.facultyCode === 11 && row.course === 6 && row.subject === "Гигиена и экология человека"));
    assert.ok(educationDisciplineCatalog.every(row => educationCoursesByFaculty[row.facultyCode]?.includes(row.course)));
});


test("дата занятия не сдвигается накануне в западном часовом поясе", async (t) => {
    const { StudentDetail } = await vite.ssrLoadModule(root + "/education.ui.tsx");
    const zone = process.env.TZ;
    t.after(() => {
        if (zone === undefined) delete process.env.TZ;
        else process.env.TZ = zone;
    });
    process.env.TZ = "America/Los_Angeles";
    const [student] = mapStudentProfiles([create(UserFullSchema, { student: {
        id: 1n, group: "10101", education: [{
            lessonDate: { seconds: 1767225600n }, subject: "Анатомия", grade: 4, attendance: 1,
        }],
    } })]);
    const html = renderToStaticMarkup(createElement(StudentDetail, { student }));
    assert.match(html, /01\.01\.2026/);
    assert.doesNotMatch(html, /31\.12\.2025/);
});

test("ведомость показывает семестр и примечание для каждого занятия на обоих экранах", async () => {
    const { StudentDetail } = await vite.ssrLoadModule(root + "/education.ui.tsx");
    const [student] = mapStudentProfiles([create(UserFullSchema, { student: {
        id: 1n, group: "10101", education: [
            { subject: "Анатомия", semester: "Осень", attendance: 1, teacher: "Лектор", note: "Зачёт принят" },
            { subject: "Анатомия", semester: "Весна", attendance: 2, teacher: "Ассистент", note: "Нужна отработка", absenceReason: 1 },
        ],
    } })]);
    const html = renderToStaticMarkup(createElement(StudentDetail, { student }));
    for (const text of ["Семестр — Осень", "Семестр — Весна", "Зачёт принят", "Нужна отработка", "Болезнь"]) {
        assert.equal(html.split(text).length - 1, 2, text);
    }
    assert.match(html, /Лектор, Ассистент/);
});
