import { EventType } from "@fesmu/contract/schedula/enum/schedule.enum_pb";
import type { CoursePlan } from "@fesmu/contract/schedula/service/schedula.service_pb";
import type { Subject, Term } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import type { PlxHours, PlxOption, PlxPlan, PlxSemester } from "./schedula-plx.utils";
import { addDays } from "./schedula.utils";
import { sourceDepartmentChoices } from "./schedula-subject-import.utils";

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
    const next = term.academicYear + 1;
    return {
        dateFrom: semester === 2 ? `${next}-02-01` : term.dateFrom,
        dateTo: semester === 1 ? `${next}-01-31` : term.dateTo,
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
};

function normalizedName(name: string) {
    return name.normalize("NFC").toLocaleLowerCase("ru").replace(/ё/g, "е").replace(/\s+/g, " ").trim();
}

function lineMatches(first: PlanLine, second: PlanLine) {
    return first.subjectId !== "" && first.type !== EventType.UNSPECIFIED && first.subjectId === second.subjectId &&
        first.type === second.type && first.subgroup.trim() === second.subgroup.trim();
}

function otherVariants(options: PlxOption[], chosen: Set<string>) {
    return options.flatMap(option => {
        const selected = option.variants.find(variant => variant.hours.some(row => chosen.has(row.sourceKey)));
        return selected ? option.variants.filter(variant => variant !== selected).flatMap(variant => variant.hours) : [];
    });
}

export function plxPlanLines(current: PlanLine[], hours: PlxHours[], subjects: Subject[], departments: { value: number; label: string }[], electives: PlxOption[]) {
    const replaced = new Set(otherVariants(electives, new Set(hours.map(line => line.sourceKey))).map(row => row.sourceKey));
    const lines = current.filter(line => !replaced.has(line.id));
    for (const row of hours) {
        const fromAbbreviation = row.departmentNumber && row.departmentAbbreviation ? sourceDepartmentChoices({
            department: row.departmentAbbreviation, departmentCode: row.departmentNumber,
        }, departments) : [];
        const matchingDepartments = fromAbbreviation.length ? fromAbbreviation
            : sourceDepartmentChoices({ department: row.department, departmentCode: "" }, departments);
        const departmentChoices = new Set(matchingDepartments.map(d => d.value));
        const normalizedSubject = normalizedName(row.name);
        const subjectChoices = subjects.filter(s => departmentChoices.has(s.departmentId) && normalizedName(s.name) === normalizedSubject);
        const subject = subjectChoices.length === 1 ? subjectChoices[0] : undefined;
        const departmentId = subject?.departmentId ?? (departmentChoices.size === 1 ? [...departmentChoices][0] : 0);
        const incoming: PlanLine = {
            id: row.sourceKey, source: row, subjectId: subject?.id ?? "",
            departmentId, type: row.type, subgroup: "", plannedHours: String(row.plannedHours), hoursPerClass: "",
        };
        let matches = lines.filter(line => !line.source && line.id === row.sourceKey);
        if (!matches.length) matches = lines.filter(line => !line.source && lineMatches(line, incoming));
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
    const names = new Map(subjects.map(subject => [subject.id, normalizedName(subject.name)]));
    return new Set(lines.filter(line => !line.source && other.some(row =>
        normalizedName(row.name) === names.get(line.subjectId) && (!row.type || row.type === line.type)
    )).map(line => line.id));
}

export function mergePlxLines(lines: PlanLine[]) {
    const replaced = new Map<string, PlanLine>();
    for (const line of lines) {
        if (!line.source) continue;
        const matches = lines.filter(old => old.id !== line.id && lineMatches(line, old));
        if (matches.length > 1 || matches[0]?.source || (matches[0] && replaced.has(matches[0].id))) {
            return { lines, error: "Несколько строк PLX или плана относятся к одной дисциплине, виду занятия и подгруппе. Уточните сопоставление." };
        }
        if (matches[0]) {
            const old = matches[0];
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
