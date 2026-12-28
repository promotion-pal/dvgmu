import { EventType } from "@fesmu/contract/schedula/enum/schedule.enum_pb";
import type { CoursePlan, PlxDepartmentMapping } from "@fesmu/contract/schedula/service/schedula.service_pb";
import type { Subject, Term } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import type { PlxHours, PlxOption, PlxPlan, PlxSemester } from "./schedula-plx.utils";
import { teachingDepartmentLabel } from "@/widgets/schedula/shared/config/departments";
import { addDays } from "./schedula.utils";
import { academicYearSemesters } from "./schedula-terms.utils";
import { groupImportRows, indexDepartments, sourceDepartmentChoices, sourceDepartmentKey, subjectImportName, type Department } from "./schedula-subject-import.utils";

type PlanTerm = Pick<Term, "academicYear" | "dateFrom" | "dateTo">;

export function availablePlxSemesters(plan: PlxPlan, term: PlanTerm) {
    if (term.academicYear && plan.academicYear !== `${term.academicYear}-${term.academicYear + 1}`) return [];
    return plan.semesters.filter(item => {
        const end = item.dateTo ?? item.lastCalendarDate;
        if (term.academicYear) return item.dateFrom >= term.dateFrom && end <= term.dateTo;
        return item.dateFrom <= term.dateTo && term.dateFrom <= end;
    });
}

export function plxSemesterHours(semester: PlxSemester, options: Record<string, string>) {
    return [...semester.required, ...semester.optional.flatMap(subject =>
        subject.variants.find(variant => variant.code === options[`${semester.semester}:${subject.code}`])?.hours ?? [])];
}

export function planDates(term: PlanTerm, semester: number, source?: PlxSemester, other?: CoursePlan) {
    if (source) {
        const end = source.dateTo ?? source.lastCalendarDate;
        return {
            dateFrom: source.dateFrom < term.dateFrom ? term.dateFrom : source.dateFrom,
            dateTo: end > term.dateTo ? term.dateTo : end,
        };
    }
    if (semester === 2 && other && other.dateTo < term.dateTo) return { dateFrom: addDays(other.dateTo, 1), dateTo: term.dateTo };
    if (semester === 1 && other && other.dateFrom > term.dateFrom) return { dateFrom: term.dateFrom, dateTo: addDays(other.dateFrom, -1) };
    const { autumn, spring } = academicYearSemesters(term.academicYear);
    return {
        dateFrom: semester === 2 ? spring.dateFrom : term.dateFrom,
        dateTo: semester === 1 ? autumn.dateTo : term.dateTo,
    };
}

export function freePlanSemesters(annual: boolean, plans: CoursePlan[], course: number) {
    return (annual ? [1, 2] : [0]).filter(semester => !plans.some(plan => plan.course === course && plan.semester === semester));
}

export type PlanLine = {
    id: string;
    subjectId: string;
    departmentId: number;
    type: EventType;
    subgroup: string;
    instructorId?: string;
    plannedHours: string;
    hoursPerClass: string;
    source?: PlxHours;
    pinnedDepartmentId?: number;
};

function normalizedName(name: string) {
    return subjectImportName(name).replaceAll("ё", "е");
}

function matchesPlxType(row: PlxHours, type: EventType) {
    return row.type === type || (row.type === EventType.CYCLE && type === EventType.CLASS) ||
        (row.cycleEligible && row.type === EventType.CLASS && type === EventType.CYCLE);
}

function lineMatches(existing: PlanLine, incoming: PlanLine, allowTypeChange: boolean) {
    return existing.subjectId !== "" && existing.type !== EventType.UNSPECIFIED && existing.subjectId === incoming.subjectId &&
        existing.subgroup.trim() === incoming.subgroup.trim() && (existing.type === incoming.type ||
            allowTypeChange && incoming.source?.type === incoming.type && matchesPlxType(incoming.source, existing.type));
}

function otherVariants(options: PlxOption[], chosen: Set<string>) {
    return options.flatMap(option => {
        const selected = option.variants.find(variant => variant.hours.some(row => chosen.has(row.sourceKey)));
        return selected ? option.variants.filter(variant => variant !== selected).flatMap(variant => variant.hours) : [];
    });
}

export function plxDepartmentSource(row: PlxHours) {
    return { number: row.departmentNumber ?? "", abbreviation: row.departmentAbbreviation ?? "", name: row.department };
}

function mappingKey(source: ReturnType<typeof plxDepartmentSource>) {
    return [source.number, source.abbreviation, source.name].map(value => value.toLowerCase().replace(/ё/g, "е").trim().replace(/\s+/g, " ")).join("\n");
}

function plxDepartments(row: PlxHours, departments: Map<string, Department[]>) {
    const fromAbbreviation = row.departmentNumber && row.departmentAbbreviation ? sourceDepartmentChoices({
        department: row.departmentAbbreviation, departmentCode: row.departmentNumber,
    }, departments) : [];
    return fromAbbreviation.length ? fromAbbreviation
        : sourceDepartmentChoices({ department: row.department, departmentCode: "" }, departments);
}

const suggestedNames = new Map([
    ["онкология с курсом хирургии и эндоскопии дпо", "онкологии"],
    ["факультетская терапия с курсом эндокринологии", "факультетской и поликлинической терапии с курсом эндокринологии"],
]);

// Для старых каталогов и закреплений PLX учитываем только реально использованные дополнительные коды.
export function catalogDepartments(departments: Department[], references: { departmentId: number }[]) {
    const ids = new Set(departments.map(d => d.value));
    const labels = new Set(departments.map(d => d.label));
    const options = [...departments];
    for (const { departmentId: value } of references) {
        if (!value || ids.has(value)) continue;
        const label = teachingDepartmentLabel(value);
        if (!labels.has(label)) continue;
        options.push({ value, label: `${label} (код MDM ${value})` });
        ids.add(value);
    }
    return options;
}

export function plxDepartmentGroups(lines: PlanLine[], subjects: Subject[], departments: Department[]) {
    const groups = new Map<string, { source: PlxHours; lines: Set<PlanLine> }>();
    for (const line of lines) {
        const row = line.source;
        if (!row?.department || line.departmentId || line.subjectId) continue;
        const key = mappingKey(plxDepartmentSource(row));
        const group = groups.get(key) ?? { source: row, lines: new Set<PlanLine>() };
        group.lines.add(line);
        groups.set(key, group);
    }
    if (!groups.size) return [];
    const byName = indexDepartments(catalogDepartments(departments, subjects));
    const counts = new Map<number, number>();
    for (const { departmentId } of subjects) counts.set(departmentId, (counts.get(departmentId) ?? 0) + 1);
    return [...groups].map(([key, group]) => {
        const exact = plxDepartments(group.source, byName);
        const name = suggestedNames.get(sourceDepartmentKey({ department: group.source.department, departmentCode: "" }));
        const options = !exact.length && name ? sourceDepartmentChoices({ department: name, departmentCode: "" }, byName) : exact;
        const choices = options.map(option => ({
            ...option, count: counts.get(option.value) ?? 0,
        })).sort((a, b) => Number(!!b.count) - Number(!!a.count));
        return { key, ...group, choices };
    });
}

function matchingSubject(row: PlxHours, subjects: Subject[], departmentIds: Set<number>) {
    const name = normalizedName(row.name);
    const matches = subjects.filter(s => departmentIds.has(s.departmentId) && normalizedName(s.name) === name);
    return matches.length === 1 ? matches[0] : undefined;
}

export function selectPlanDepartment(line: PlanLine, departmentId: number, subjects: Subject[]): PlanLine {
    if (line.departmentId === departmentId) return line;
    const subject = line.source && matchingSubject(line.source, subjects, new Set([departmentId]));
    return { ...line, departmentId, subjectId: subject?.id ?? "", instructorId: "" };
}

export function plxPlanLines(current: PlanLine[], hours: PlxHours[], subjects: Subject[], departments: Department[], electives: PlxOption[],
    mappings: PlxDepartmentMapping[] = []) {
    const options = catalogDepartments(departments, [...subjects, ...mappings]);
    const byName = indexDepartments(options);
    const byCode = groupImportRows(hours, row => row.code);
    const available = new Set(options.map(d => d.value));
    const pinned = new Map(mappings.filter(m => available.has(m.departmentId)).map(m => [mappingKey(m), m.departmentId]));
    const sourceKeys = new Set(hours.map(row => row.sourceKey));
    const replaced = new Set(otherVariants(electives, sourceKeys).map(row => row.sourceKey));
    const lines = current.filter(line => !replaced.has(line.id));
    for (const row of hours) {
        const pinnedDepartmentId = pinned.get(mappingKey(plxDepartmentSource(row)));
        const departmentChoices = new Set(pinnedDepartmentId ? [pinnedDepartmentId] : plxDepartments(row, byName).map(d => d.value));
        const subject = matchingSubject(row, subjects, departmentChoices);
        const departmentId = subject?.departmentId ?? (departmentChoices.size === 1 ? [...departmentChoices][0] : 0);
        const incoming: PlanLine = {
            id: row.sourceKey, source: row, subjectId: subject?.id ?? "", pinnedDepartmentId,
            departmentId, type: row.type, subgroup: "", plannedHours: String(row.plannedHours), hoursPerClass: "",
        };
        let matches = lines.filter(line => !line.source && line.id === row.sourceKey);
        if (!matches.length) {
            const sameCode = byCode.get(row.code)!;
            matches = lines.filter(line => !line.source && !sourceKeys.has(line.id) &&
                lineMatches(line, incoming, !sameCode.some(other => other.type === line.type)));
        }
        if (matches.length === 1) {
            const existing = matches[0];
            lines[lines.indexOf(existing)] = { ...existing, source: row, plannedHours: incoming.plannedHours };
        } else {
            lines.push(incoming);
        }
    }
    return lines;
}

export function conflictingElectiveLines(lines: PlanLine[], electives: PlxOption[], subjects: Subject[]) {
    const chosen = new Set(lines.flatMap(line => line.source ? [line.source.sourceKey] : []));
    const other = otherVariants(electives, chosen);
    if (!other.length || lines.every(line => line.source)) return new Set<string>();
    const alternatives = groupImportRows(other, row => normalizedName(row.name));
    const names = new Map(subjects.map(subject => [subject.id, subject.name]));
    return new Set(lines.filter(line => {
        if (line.source || !names.has(line.subjectId)) return false;
        const matches = alternatives.get(normalizedName(names.get(line.subjectId)!));
        return matches?.some(row => !row.type || matchesPlxType(row, line.type));
    }).map(line => line.id));
}

export function mergePlxLines(lines: PlanLine[], saved: { id: string }[] = []) {
    const bySubject = groupImportRows(lines, line => line.subjectId);
    const savedIds = new Set(saved.map(line => line.id));
    const replaced = new Map<string, PlanLine>();
    for (const line of lines) {
        if (!line.source) continue;
        const savedLine = savedIds.has(line.id);
        const matches = bySubject.get(line.subjectId)!.filter(old => old.id !== line.id && lineMatches(old, line, !old.source && !savedLine));
        if (matches.length > 1 || matches[0]?.source || (matches[0] && (savedLine || replaced.has(matches[0].id)))) {
            return { lines, error: `Несколько строк подходят для «${line.source.name}» (${line.source.code}). Проверьте виды занятий и подгруппы.` };
        }
        if (matches[0]) {
            const old = matches[0];
            if (old.type !== line.type) {
                return { lines, error: `Для «${line.source.name}» в плане уже есть практика или цикл. Выберите тот же вид занятия для сопоставления или уберите лишнюю строку.` };
            }
            replaced.set(old.id, { ...line, id: old.id, instructorId: old.instructorId });
        }
    }
    const moved = new Set([...replaced.values()].map(line => line.source?.sourceKey));
    return {
        lines: lines.flatMap(line => replaced.get(line.id) ?? (line.source && moved.has(line.source.sourceKey) ? [] : line)),
        error: "",
    };
}

export function planDiscipline({ id, type, departmentId, subjectId, instructorId, subgroup, plannedHours, hoursPerClass }: PlanLine) {
    return {
        id, type, departmentId, subjectId, instructorId: instructorId ?? "", subgroup: subgroup.trim(),
        plannedHours: Number(plannedHours), hoursPerClass: Number(hoursPerClass),
    };
}

type PlanContents = Pick<CoursePlan, "groups" | "dateFrom" | "dateTo"> & {
    disciplines: ReturnType<typeof planDiscipline>[];
    calendar: Pick<CoursePlan["calendar"][number], "dateFrom" | "dateTo" | "type">[];
};

export function plxPlanChanges(plan: CoursePlan | undefined, draft: PlanContents) {
    const rows = new Map(plan?.disciplines.map(row => [row.id, row]));
    const added = draft.disciplines.filter(row => !rows.has(row.id)).length;
    const changed = draft.disciplines.filter(row => {
        const original = rows.get(row.id);
        return original && (original.plannedHours !== row.plannedHours || original.hoursPerClass !== row.hoursPerClass ||
            original.subjectId !== row.subjectId || original.departmentId !== row.departmentId || original.type !== row.type ||
            original.subgroup !== row.subgroup || original.instructorId !== row.instructorId);
    }).length;
    const removed = (plan?.disciplines.length ?? 0) - draft.disciplines.length + added;
    const periods = (calendar: PlanContents["calendar"]) => JSON.stringify(calendar.map(({ type, dateFrom, dateTo }) => [type, dateFrom, dateTo]));
    const dateChanged = !plan || plan.dateFrom !== draft.dateFrom || plan.dateTo !== draft.dateTo ||
        periods(plan.calendar) !== periods(draft.calendar);
    const groupsChanged = JSON.stringify([...(plan?.groups ?? [])].sort()) !== JSON.stringify([...draft.groups].sort());
    return { added, changed, removed, dateChanged, groupsChanged, same: !added && !changed && !removed && !dateChanged && !groupsChanged };
}
