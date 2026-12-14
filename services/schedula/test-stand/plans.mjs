import assert from "node:assert/strict";
import { term } from "./stand.mjs";

// Практические и лабораторные работы из осенних сеток потоков, по коду Б1.О.
const autumnHours = {
    1: { 11: 4, 53: 4, "03": 3, "07": 3, "08": 3, 10: 3 },
    2: { 11: 5, 14: 4, 55: 4, 56: 4, "09": 3, 13: 3, 28: 3 },
    3: { 16: 3, 17: 3, 20: 3, 62: 3, 18: 4, 19: 4, 34: 4, 43: 4, 58: 4 },
};

function lessonHours({ EventType: type }, line, course, semester) {
    if (line.type === type.LECTURE) return 2;
    if (line.type === type.CYCLE) return 6;
    if (line.type === type.PRACTICE) return 4;
    const number = /^Б1\.О\.(\d+)$/u.exec(line.source.code)?.[1];
    const hours = semester === 1 ? autumnHours[course]?.[number] : undefined;
    return hours ?? (Number(line.plannedHours) % 2 ? 3 : 2);
}

function previousDay(date) {
    return new Date(Date.parse(date) - 86400000).toISOString().slice(0, 10);
}

export function calendar(ui, days, dates) {
    const { CLASSES, EXAMS, PRACTICE, HOLIDAYS } = ui.PeriodType;
    const types = { 1: CLASSES, 3: EXAMS, 4: PRACTICE, 5: PRACTICE, 11: EXAMS, 12: HOLIDAYS };
    const spans = [];
    for (const [date, code] of days) {
        if (date > dates.dateTo) break;
        if (code === 15) continue;
        const type = types[code];
        assert.ok(type, `Неизвестный вид деятельности КУГ ${code}`);
        if (date <= dates.dateFrom) spans[0] = { ...dates, type };
        else if (spans.at(-1)?.type !== type) {
            assert.ok(spans.length, "Нет начала КУГ");
            spans.at(-1).dateTo = previousDay(date);
            spans.push({ type, dateFrom: date, dateTo: dates.dateTo });
        }
    }
    return spans;
}

export function coursePlans(ui, plans, subjects, facultyId, firstCourseGroups) {
    const report = [];
    const mappings = new Map();
    const result = plans.map(plan => {
        const { course } = plan;
        return ui.availablePlxSemesters(plan, term).map(sem => {
            const { semester } = sem;
            const dates = ui.planDates(term, semester, sem);
            const convert = (source, optional) => {
                let [line] = ui.plxPlanLines([], [source], subjects, ui.TEACHING_DEPARTMENT_OPTIONS, sem.optional);
                const row = { course, semester, optional, code: source.code, name: source.name, hours: source.plannedHours,
                    department: source.department, matched: !!line.subjectId, typeRequired: !line.type };
                report.push(row);
                if (optional) return [];
                if (!line.subjectId) {
                    if (course === 6 && semester === 2 && source.code === "Б3.01(Г)" && !source.department) {
                        row.skipped = "В PLX не указана кафедра госэкзамена";
                        return [];
                    }
                    const dep = { 16: 25, 48: 29 }[source.departmentNumber];
                    assert.ok(dep, `Не сопоставлена дисциплина ${source.name}`);
                    line = ui.selectPlanDepartment(line, dep, subjects);
                    assert.ok(line.subjectId, `Проверьте кафедру дисциплины ${source.name}`);
                }
                const department = ui.plxDepartmentSource(source);
                const key = JSON.stringify(department);
                const previous = mappings.get(key);
                assert.ok(!previous || previous.departmentId === line.departmentId, source.department);
                mappings.set(key, { ...department, departmentId: line.departmentId });
                assert.ok(line.type, `Проверьте вид занятия ${source.name}`);
                const discipline = ui.planDiscipline({ ...line, hoursPerClass: lessonHours(ui, line, course, semester) });
                Object.assign(row, { departmentId: discipline.departmentId, type: ui.EventType[discipline.type],
                    hoursPerClass: discipline.hoursPerClass });
                return [discipline];
            };
            const disciplines = sem.required.flatMap(row => convert(row, false));
            for (const option of sem.optional) for (const variant of option.variants) {
                for (const row of variant.hours) convert(row, true);
            }
            return { id: `ld-${course}-${semester}`, termId: term.id, facultyId, course, semester, ...dates, groups: course === 1 ? firstCourseGroups : [],
                calendar: calendar(ui, plan.days, dates), disciplines };
        });
    });
    return { result, report, mappings: [...mappings.values()] };
}

export async function savePlans(office, result) {
    const current = (await office("CoursePlanFetch", { termId: term.id })).plans ?? [];
    for (const pair of result) {
        assert.equal(pair.length, 2);
        if (!pair.every(p => p.facultyId === "medicine" && p.course === 1)) continue;
        const pending = pair.filter(p => !current.some(other => other.facultyId === p.facultyId &&
            other.course === p.course && other.semester === p.semester));
        if (!pending.length) continue;
        const [plan, secondPlan] = pending;
        await office("CoursePlanPreview", { plan, secondPlan });
        await office("CoursePlanSave", { plan, secondPlan });
        console.log(`Курс ${plan.course}, группы ${plan.groups[0]} — ${plan.groups.at(-1)}`);
    }
}
