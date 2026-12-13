import assert from "node:assert/strict";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";
import { create } from "@bufbuild/protobuf";
import { createServer } from "vite";
import type * as entities from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import type * as enums from "@fesmu/contract/schedula/enum/schedule.enum_pb";
import type * as service from "@fesmu/contract/schedula/service/schedula.service_pb";
import type * as plxPlan from "../src/widgets/schedula/schedula-plx-plan.utils.ts";
import type * as plx from "../src/widgets/schedula/schedula-plx.utils.ts";

const vite = await createServer({
    root: fileURLToPath(new URL("../", import.meta.url)), ssr: { noExternal: ["@fesmu/contract"] },
    optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, ws: false },
});
after(() => vite.close());
const { SubjectSchema } = await vite.ssrLoadModule("@fesmu/contract/schedula/entity/schedule.entity_pb") as typeof entities;
const { EventType, PeriodType } = await vite.ssrLoadModule("@fesmu/contract/schedula/enum/schedule.enum_pb") as typeof enums;
const { CoursePlanSchema } = await vite.ssrLoadModule("@fesmu/contract/schedula/service/schedula.service_pb") as typeof service;
const { availablePlxSemesters, conflictingElectiveLines, freePlanSemesters, mergePlxLines, planDates, planDiscipline, plxPlanChanges, plxPlanLines, plxSemesterHours } =
    await vite.ssrLoadModule("/src/widgets/schedula/schedula-plx-plan.utils.ts") as typeof plxPlan;
const { parsePlx, readPlxFile } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-plx.utils.ts") as typeof plx;

const department = { value: 12, label: "Кафедра физического воспитания" };
const oldSubject = create(SubjectSchema, { id: "athletics", name: "Лёгкая атлетика", departmentId: department.value });
const newSubject = create(SubjectSchema, { id: "games", name: "Спортивные игры", departmentId: department.value });
const oldHours: plx.PlxHours = {
    code: "Б1.В.ДВ.01.01", name: "Легкая атлетика", department: "Физического воспитания",
    sourceKey: "plx-31.05.01-2024-Б1.В.ДВ.01.01-2", type: EventType.CLASS, kinds: ["Практические занятия"], plannedHours: 60, requiresChoice: false,
};
const newHours = { ...oldHours, code: "Б1.В.ДВ.01.02", name: newSubject.name, sourceKey: "plx-31.05.01-2024-Б1.В.ДВ.01.02-2" };
const electives = [{ code: "Б1.В.ДВ.01", name: "Физическое воспитание", variants: [
    { code: oldHours.code, name: oldHours.name, hours: [oldHours] },
    { code: newHours.code, name: newHours.name, hours: [newHours] },
] }];

const oldLine: plxPlan.PlanLine = {
    id: "manually-created", subjectId: oldSubject.id, departmentId: department.value, type: EventType.CLASS, subgroup: "",
    instructorId: "teacher", plannedHours: "58", hoursPerClass: "2",
};

test("PLX import preserves the existing row ID and duration when the subject matches", () => {
    const [existing] = plxPlanLines([oldLine], [oldHours], [oldSubject], [department], electives);
    assert.equal(existing.id, oldLine.id);
    assert.equal(existing.instructorId, oldLine.instructorId);
    assert.equal(existing.hoursPerClass, oldLine.hoursPerClass);
    assert.equal(existing.plannedHours, "60");
});

test("PLX import uses existing catalog ownership to disambiguate equal MDM department labels", () => {
    const departments = [
        { value: 46, label: `${department.label} (код MDM 46)` },
        { value: department.value, label: `${department.label} (код MDM ${department.value})` },
    ];
    const [existing] = plxPlanLines([], [oldHours], [oldSubject], departments, electives);
    assert.equal(existing.departmentId, department.value);
    assert.equal(existing.subjectId, oldSubject.id);
    const [unmapped] = plxPlanLines([], [oldHours], [], departments, electives);
    assert.equal(unmapped.departmentId, 0);
    assert.equal(unmapped.subjectId, "");
});

test("PLX matches the catalog by discipline and the same department designation as the Excel map", () => {
    const departments = [
        { value: 11, label: "Кафедра общей и клинической хирургии" },
        { value: 12, label: "Кафедра оториноларингологии" },
    ];
    const hours = {
        ...oldHours, code: "Б1.О.34", name: "Оториноларингология",
        department: "Оториноларингология", departmentNumber: "11", departmentAbbreviation: "ЛОР",
    };
    const subject = create(SubjectSchema, { id: "existing-catalog-id", name: hours.name, departmentId: 12 });
    const sameNameElsewhere = create(SubjectSchema, { id: "other-catalog-id", name: hours.name, departmentId: 11 });
    const [matched] = plxPlanLines([], [hours], [subject, sameNameElsewhere], departments, []);
    assert.equal(matched.subjectId, subject.id);
    assert.equal(matched.departmentId, 12);
    const [unknown] = plxPlanLines([], [{ ...hours, departmentAbbreviation: "НЕИЗВЕСТНАЯ" }], [subject, sameNameElsewhere], departments, []);
    assert.equal(unknown.subjectId, "");
    assert.equal(unknown.departmentId, 0);
});

test("changing an elective removes the previously imported alternative and flags a legacy manual alternative", () => {
    const imported = plxPlanLines([{ ...oldLine, id: oldHours.sourceKey }], [newHours], [oldSubject, newSubject], [department], electives);
    assert.deepEqual(imported.map(line => line.subjectId), [newSubject.id]);
    const withManual = plxPlanLines([oldLine], [newHours], [oldSubject, newSubject], [department], electives);
    assert.deepEqual([...conflictingElectiveLines(withManual, electives, [oldSubject, newSubject])], [oldLine.id]);
    assert.equal(conflictingElectiveLines([oldLine], electives, [oldSubject, newSubject]).size, 0);
});

test("manually chosen PLX subject reuses a matching row and rejects an ambiguous merge", () => {
    const corrected = { ...oldLine, id: oldHours.sourceKey, source: oldHours, plannedHours: "60", instructorId: "" };
    const merged = mergePlxLines([oldLine, corrected]);
    assert.equal(merged.error, "");
    assert.deepEqual(merged.lines.map(({ id, plannedHours, instructorId }) => ({ id, plannedHours, instructorId })), [
        { id: oldLine.id, plannedHours: "60", instructorId: "teacher" },
    ]);
    assert.match(mergePlxLines([oldLine, { ...oldLine, id: "ambiguous" }, corrected]).error, /несколько строк/i);
});

test("the same hours and groups in hyphenated course group order yield a no-op", () => {
    const dates = { dateFrom: "2026-09-01", dateTo: "2027-02-14" };
    const calendar = [{ type: PeriodType.CLASSES, ...dates }];
    const original = create(CoursePlanSchema, { ...dates, calendar, groups: ["101-ЛД", "102-ЛД"], disciplines: [planDiscipline(oldLine)] });
    const ready = { ...dates, calendar, groups: ["102-ЛД", "101-ЛД"], disciplines: [planDiscipline(oldLine)] };
    assert.equal(plxPlanChanges(original, ready).same, true);
    assert.equal(plxPlanChanges(original, { ...ready, disciplines: [] }).removed, 1);
});

test("PLX file checks reject extensions, other encodings and unsupported XML before parsing", () => {
    assert.throws(() => readPlxFile(new File([], "wrong.xlsx")), /\.plx/);
    assert.throws(() => parsePlx(new TextEncoder().encode("<invalid/>").buffer), /UTF-16LE/);
    assert.throws(() => parsePlx(Uint8Array.from([0xff, 0xfe, 0x11]).buffer), /кодировка/i);
    const encode = (text: string) => Uint8Array.from(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, "utf16le")])).buffer;
    assert.throws(() => parsePlx(encode("<!DOCTYPE Документ><Документ/>")), /объявления XML/);
    assert.throws(() => parsePlx(encode('<?xml version="1.0" encoding="utf-8"?><Документ/>')), /UTF-16/);
});

const year = { academicYear: 2026, dateFrom: "2026-09-01", dateTo: "2027-08-31" };
const first: plx.PlxSemester = {
    semester: 1, dateFrom: year.dateFrom, dateTo: "2027-02-14", lastCalendarDate: "2027-02-08", calendarDays: 160,
    required: [oldHours], optional: electives, assessments: [],
};
const second = { ...first, semester: 2, dateFrom: "2027-02-15", dateTo: undefined, lastCalendarDate: year.dateTo };
const file: plx.PlxPlan = {
    academicYear: "2026-2027", course: 3, cohort: 2024, programCode: "31.05.01", program: "Лечебное дело",
    faculty: "Лечебный", semesters: [first, second],
};

test("годовой импорт сохраняет границу курса в феврале и берёт последнюю дату КУГ при открытом окончании", () => {
    assert.deepEqual(availablePlxSemesters(file, year), [first, second]);
    assert.deepEqual(planDates(year, 1, first), { dateFrom: year.dateFrom, dateTo: "2027-02-14" });
    assert.deepEqual(planDates(year, 2, second), { dateFrom: "2027-02-15", dateTo: year.dateTo });
    assert.deepEqual(availablePlxSemesters({ ...file, academicYear: "2025-2026" }, year), []);
    assert.deepEqual(availablePlxSemesters(file, { ...year, dateFrom: "2026-11-01" }), [second]);
});

test("выбор электива независим у двух семестров с одинаковым кодом", () => {
    const choices = { [`1:${electives[0].code}`]: newHours.code };
    assert.deepEqual(plxSemesterHours(first, choices), [oldHours, newHours]);
    assert.deepEqual(plxSemesterHours(second, choices), [oldHours]);
});

test("после первого плана курса остаётся свободен второй семестр с началом после первого", () => {
    const existing = create(CoursePlanSchema, { course: 3, semester: 1, dateFrom: year.dateFrom, dateTo: first.dateTo });
    const next = create(CoursePlanSchema, { course: 3, semester: 2, dateFrom: second.dateFrom, dateTo: year.dateTo });
    assert.deepEqual(freePlanSemesters(true, [existing], 3), [2]);
    assert.deepEqual(freePlanSemesters(true, [existing, next], 3), []);
    assert.deepEqual(freePlanSemesters(true, [existing, next], 4), [1, 2]);
    assert.deepEqual(planDates(year, 2, undefined, existing), { dateFrom: second.dateFrom, dateTo: year.dateTo });
    assert.deepEqual(planDates(year, 1, undefined, next), { dateFrom: year.dateFrom, dateTo: first.dateTo });
});

test("для старого периода сохраняются один план курса и ограничение дат рамками периода", () => {
    const legacy = { academicYear: 0, dateFrom: "2026-11-01", dateTo: "2027-01-31" };
    assert.deepEqual(availablePlxSemesters(file, legacy), [first]);
    assert.deepEqual(planDates(legacy, 0, first), { dateFrom: legacy.dateFrom, dateTo: legacy.dateTo });
    assert.deepEqual(freePlanSemesters(false, [], 3), [0]);
    assert.deepEqual(freePlanSemesters(false, [create(CoursePlanSchema, { course: 3 })], 3), []);
});
