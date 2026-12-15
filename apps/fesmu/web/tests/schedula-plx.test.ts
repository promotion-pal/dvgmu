import assert from "node:assert/strict";
import test from "node:test";
import { create } from "@bufbuild/protobuf";
import { createSchedulaServer } from "./schedula-vite.ts";
import type * as entities from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import type * as enums from "@fesmu/contract/schedula/enum/schedule.enum_pb";
import type * as service from "@fesmu/contract/schedula/service/schedula.service_pb";
import type * as departments from "../src/shared/config/departments.ts";
import type * as plxPlan from "../src/widgets/schedula/schedula-plx-plan.utils.ts";
import type * as plx from "../src/widgets/schedula/schedula-plx.utils.ts";

const vite = await createSchedulaServer();
const { SubjectSchema } = await vite.ssrLoadModule("@fesmu/contract/schedula/entity/schedule.entity_pb") as typeof entities;
const { EventType, PeriodType } = await vite.ssrLoadModule("@fesmu/contract/schedula/enum/schedule.enum_pb") as typeof enums;
const { CoursePlanSchema, PlxDepartmentMappingSchema } = await vite.ssrLoadModule("@fesmu/contract/schedula/service/schedula.service_pb") as typeof service;
const { TEACHING_DEPARTMENT_OPTIONS: mdm, DEPARTMENT_OPTIONS, teachingDepartmentLabel } = await vite.ssrLoadModule("/src/shared/config/departments.ts") as typeof departments;
const { availablePlxSemesters, conflictingElectiveLines, freePlanSemesters, mergePlxLines, planDates, planDiscipline,
    plxDepartmentGroups, plxPlanChanges, plxPlanLines, plxSemesterHours, selectPlanDepartment } =
    await vite.ssrLoadModule("/src/widgets/schedula/schedula-plx-plan.utils.ts") as typeof plxPlan;
const { parsePlx, readPlxFile, plxWorkType } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-plx.utils.ts") as typeof plx;

test("новые назначения используют один код MDM на название, прежние коды читаются", () => {
    assert.equal(new Set(DEPARTMENT_OPTIONS.map(d => d.label)).size, DEPARTMENT_OPTIONS.length);
    assert.equal(mdm.length, 46);
    for (const [id, alias] of [[11, 118], [32, 112], [35, 117]]) {
        const label = teachingDepartmentLabel(id);
        assert.equal(teachingDepartmentLabel(alias), label);
        assert.deepEqual(mdm.filter(d => d.label === label).map(d => d.value), [id]);
    }
    assert.deepEqual(DEPARTMENT_OPTIONS.filter(d => d.label === "Ректорат").map(d => d.value), [46]);
});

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

test("смена порога Б1 в обе стороны сохраняет сопоставленную ручную строку без удвоения часов", () => {
    for (const [before, after] of [[EventType.CLASS, EventType.CYCLE], [EventType.CYCLE, EventType.CLASS]]) {
        const row = { ...oldHours, type: before, cycleEligible: true };
        const [first] = plxPlanLines([{ ...oldLine, type: before }], [row], [oldSubject], [department], []);
        const saved = planDiscipline(first);
        const current = { ...saved, plannedHours: String(saved.plannedHours), hoursPerClass: String(saved.hoursPerClass) };
        const lines = plxPlanLines([current], [{ ...row, type: after }], [oldSubject], [department], []);
        const merged = mergePlxLines(lines, [saved]);
        assert.equal(merged.error, "");
        assert.deepEqual(merged.lines.map(planDiscipline), [saved]);
    }
});

test("практика Б1 не подменяет лекцию, подгруппу, семинар или строку с собственным ключом PLX", () => {
    const cycle = { ...oldHours, type: EventType.CYCLE, cycleEligible: true };
    const seminar = { ...oldHours, sourceKey: "seminar", kinds: ["Семинарские занятия"], cycleEligible: false };
    const saved = [{ ...oldLine, type: EventType.LECTURE }, { ...oldLine, id: "group", subgroup: "2" },
        { ...oldLine, id: seminar.sourceKey }];
    const lines = plxPlanLines(saved, [cycle, seminar], [oldSubject], [department], []);
    assert.deepEqual(lines.map(line => line.id), [...saved.map(line => line.id), cycle.sourceKey]);
    assert.equal(mergePlxLines(lines, saved).error, "");
    for (const hours of [[cycle, seminar], [seminar, cycle]]) {
        const manual = plxPlanLines([oldLine], hours, [oldSubject], [department], []);
        assert.equal(manual[0].source, seminar);
        assert.equal(manual[1].source, cycle);
        assert.equal(mergePlxLines(manual, [oldLine]).error, "");
    }
    const onlyCycle = [{ ...oldLine, type: EventType.CYCLE }];
    const separate = plxPlanLines(onlyCycle, [seminar], [oldSubject], [department], []);
    assert.equal(mergePlxLines(separate, onlyCycle).lines.length, 2);
});

test("неоднозначное сопоставление и поздний выбор дисциплины не удаляют сохранённые строки", () => {
    const cycle = { ...oldHours, type: EventType.CYCLE, cycleEligible: true };
    const saved = [oldLine, { ...oldLine, id: "manual-cycle", type: EventType.CYCLE }];
    const lines = plxPlanLines(saved, [cycle], [oldSubject], [department], []);
    const ambiguous = mergePlxLines(lines, saved);
    assert.match(ambiguous.error, /несколько строк/i);
    assert.deepEqual(ambiguous.lines.slice(0, 2), saved);
    const unmapped = plxPlanLines([oldLine], [cycle], [oldSubject], [], []);
    const mapped = selectPlanDepartment(unmapped[1], department.value, [oldSubject]);
    assert.match(mergePlxLines([oldLine, mapped], [oldLine]).error, /выберите тот же вид/i);
    const existing = { ...mapped, type: EventType.CLASS };
    assert.match(mergePlxLines([oldLine, existing], [oldLine, existing]).error, /несколько строк/i);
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
    const [suggestion] = plxDepartmentGroups([unmapped], [], departments);
    assert.deepEqual(suggestion.choices.map(c => c.value), [46, 12]);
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

test("онкология предлагается для обеих строк PLX, выбор уточняет дисциплину только на выбранной кафедре", () => {
    const source = { ...oldHours, departmentNumber: "48", departmentAbbreviation: "ОСКХиЭДПО",
        department: "Онкология с курсом хирургии и эндоскопии ДПО", name: "Онкология, лучевая терапия" };
    const subject = create(SubjectSchema, { id: "oncology", departmentId: 29, name: "ОНКОЛОГИЯ,  лучевая терапия" });
    const subjects = [subject, create(SubjectSchema, { id: "other", departmentId: 30, name: source.name })];
    const [lecture, practice] = plxPlanLines([], [{ ...source, type: EventType.LECTURE }, { ...source, sourceKey: "practice" }], subjects, mdm, []);
    assert.equal(lecture.departmentId, 0);
    assert.equal(lecture.subjectId, "");
    const [suggestion] = plxDepartmentGroups([lecture, practice], subjects, mdm);
    assert.deepEqual(suggestion.choices.map(c => c.value), [29]);
    assert.equal(suggestion.lines.size, 2);
    const selected = selectPlanDepartment(lecture, 29, subjects);
    assert.equal(selected.subjectId, subject.id);
    assert.equal(selectPlanDepartment(selected, 25, subjects).subjectId, "");
    assert.equal(selectPlanDepartment(lecture, 29, [...subjects, { ...subject, id: "duplicate" }]).subjectId, "");
    const [existing] = plxPlanLines([{ ...oldLine, id: source.sourceKey }], [source], subjects, mdm, []);
    assert.equal(existing.departmentId, oldLine.departmentId);
    assert.deepEqual(plxDepartmentGroups([existing, selected], subjects, mdm), []);
});

test("при двух кодах сначала предлагается кафедра с дисциплинами, без автоматического выбора", () => {
    const source = { ...oldHours, departmentNumber: "16", departmentAbbreviation: "ФТСКЭ",
        department: "Факультетская терапия с курсом эндокринологии" };
    const subjects = [create(SubjectSchema, { id: "therapy", departmentId: 126, name: "Терапия" }), oldSubject];
    const lines = plxPlanLines([], [source, { ...source, department: "", sourceKey: "empty" },
        { ...source, department: "Онкология с курсом неизвестного профиля", sourceKey: "unknown" }], subjects, mdm, []);
    const groups = plxDepartmentGroups(lines, subjects, mdm);
    assert.deepEqual(groups.map(g => g.source.sourceKey), [source.sourceKey, "unknown"]);
    const suggestions = groups.filter(group => group.choices.length);
    assert.equal(suggestions.length, 1);
    assert.equal(suggestions[0].lines.size, 1);
    assert.deepEqual(suggestions[0].choices.map(c => [c.value, c.count]), [[126, 1], [25, 0]]);
    assert.equal(selectPlanDepartment(lines[0], 126, subjects).subjectId, "");
    assert.ok(lines.every(line => !line.departmentId && !line.subjectId));
});

test("закрепление действует для новых планов при совпадении номера, сокращения и названия PLX", () => {
    const source = { ...oldHours, departmentNumber: "48", departmentAbbreviation: "ОСКХиЭДПО",
        department: "Онкология с курсом хирургии и эндоскопии ДПО", name: "Онкология, лучевая терапия" };
    const mapping = create(PlxDepartmentMappingSchema, { number: "48", abbreviation: "оскхиэдпо",
        name: " Онкология  С КУРСОМ хирургии и эндоскопии ДПО ", departmentId: 29, revision: 1 });
    const subject = create(SubjectSchema, { id: "oncology", departmentId: 29, name: source.name });
    const [lecture, practice, renamed, renumbered, changed] = plxPlanLines([], [
        { ...source, type: EventType.LECTURE }, { ...source, sourceKey: "practice", name: "Другая дисциплина" },
        { ...source, sourceKey: "new", department: "Другая кафедра" }, { ...source, sourceKey: "number", departmentNumber: "47" },
        { ...source, sourceKey: "short", departmentAbbreviation: "ДРУГАЯ" },
    ], [subject], mdm, [], [mapping]);
    assert.equal(lecture.subjectId, subject.id);
    assert.equal(lecture.pinnedDepartmentId, 29);
    assert.equal(practice.departmentId, 29);
    assert.equal(practice.subjectId, "");
    assert.ok([renamed, renumbered, changed].every(line => !line.departmentId && !line.subjectId));
    const [unavailable] = plxPlanLines([], [source], [subject], mdm, [], [{ ...mapping, departmentId: 99999 }]);
    assert.equal(unavailable.departmentId, 0);
    const [existing] = plxPlanLines([{ ...oldLine, id: source.sourceKey }], [source], [subject], mdm, [], [mapping]);
    assert.equal(existing.departmentId, oldLine.departmentId);
    assert.equal(existing.subjectId, oldLine.subjectId);
    assert.equal(existing.pinnedDepartmentId, undefined);
});

test("при совпадении названий кафедр закреплённый код не получает чужую дисциплину", () => {
    const source = { ...oldHours, departmentNumber: "2", departmentAbbreviation: "ГТ", department: "Госпитальная терапия" };
    const mapping = create(PlxDepartmentMappingSchema, { number: "2", abbreviation: "ГТ", name: source.department, departmentId: 110 });
    const subjects = [create(SubjectSchema, { id: "other", name: source.name, departmentId: 5 })];
    const [line] = plxPlanLines([], [source], subjects, mdm, [], [mapping]);
    assert.equal(line.departmentId, 110);
    assert.equal(line.subjectId, "");
    assert.deepEqual(plxDepartmentGroups([line], subjects, mdm), []);
    const [reset] = plxPlanLines([], [source], subjects, mdm, [], []);
    assert.equal(reset.departmentId, 5);
    assert.equal(reset.subjectId, "other");
});

test("changing an elective removes the previously imported alternative and flags a legacy manual alternative", () => {
    const imported = plxPlanLines([{ ...oldLine, id: oldHours.sourceKey }], [newHours], [oldSubject, newSubject], [department], electives);
    assert.deepEqual(imported.map(line => line.subjectId), [newSubject.id]);
    const withManual = plxPlanLines([oldLine], [newHours], [oldSubject, newSubject], [department], electives);
    assert.deepEqual([...conflictingElectiveLines(withManual, electives, [oldSubject, newSubject])], [oldLine.id]);
    assert.equal(conflictingElectiveLines([oldLine], electives, [oldSubject, newSubject]).size, 0);
});

test("старый вариант электива требует сверки при смене порога в обе стороны", () => {
    for (const [before, after] of [[EventType.CLASS, EventType.CYCLE], [EventType.CYCLE, EventType.CLASS]]) {
        const options = electives.map(option => ({ ...option, variants: option.variants.map(variant => ({
            ...variant, hours: variant.hours.map(row => ({ ...row, cycleEligible: true, type: after })),
        })) }));
        const current = [{ ...oldLine, type: before }, { ...oldLine, id: "lab", type: EventType.LAB }];
        const lines = plxPlanLines(current, options[0].variants[1].hours, [oldSubject, newSubject], [department], options);
        assert.deepEqual([...conflictingElectiveLines(lines, options, [oldSubject, newSubject])], [oldLine.id]);
        assert.deepEqual(lines.slice(0, 2), current);
    }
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

test("циклы Б1 начинаются с заданного курса включительно, в том числе у элективов", () => {
    for (const work of [103, 116]) {
        assert.equal(plxWorkType("Б1.О.13", work, 3), EventType.CLASS);
        assert.equal(plxWorkType("Б1.О.13", work, 4), EventType.CYCLE);
        for (const from of [1, 3, 5, 6]) {
            for (let course = 1; course <= 6; course++) {
                assert.equal(plxWorkType("Б1.В.ДВ.03.01", work, course, from), course >= from ? EventType.CYCLE : EventType.CLASS);
            }
        }
        assert.equal(plxWorkType("Б2.О.08.02(П)", work, 4), EventType.PRACTICE);
        assert.equal(plxWorkType("Б3.01(Г)", work, 6), EventType.GIA);
        assert.notEqual(plxWorkType("Б10.О.01", work, 6), EventType.CYCLE);
    }
    assert.equal(plxWorkType("Б1.О.13", 101, 4), EventType.LECTURE);
    assert.equal(plxWorkType("Б1.О.13", 102, 4), EventType.LAB);
    assert.equal(plxWorkType("Б1.О.13", 104, 4), EventType.CLASS);
    assert.equal(plxWorkType("Б1.О.13", 141, 4), EventType.CONSULTATION);
    assert.equal(plxWorkType("Б1.О.13", 107, 4), undefined);
});

test("при повторном импорте предложение цикла сохраняет ручной вид, норму и подгруппу", () => {
    const source = { ...oldHours, type: EventType.CYCLE };
    const manual = { ...oldLine, id: source.sourceKey, subgroup: "2" };
    const lines = plxPlanLines([manual], [source], [oldSubject], [department], []);
    assert.deepEqual(lines, [{ ...manual, source, plannedHours: "60" }]);
    const [added] = plxPlanLines([], [source], [oldSubject], [department], []);
    assert.equal(added.type, EventType.CYCLE);
    assert.equal(planDiscipline({ ...added, type: EventType.CLASS }).type, EventType.CLASS);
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
    semester: 1, dateFrom: year.dateFrom, dateTo: "2027-02-14", lastCalendarDate: "2027-02-08",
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
