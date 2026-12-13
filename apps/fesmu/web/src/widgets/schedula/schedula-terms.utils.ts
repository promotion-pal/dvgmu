import type { Term } from "@fesmu/contract/schedula/entity/schedule.entity_pb";

export type ScheduleTerm = Pick<Term, "id" | "name" | "dateFrom" | "dateTo" | "academicYear" | "publicArchive">;

export function academicYearStart(date: string) {
    return Number(date.slice(0, 4)) - Number(date.slice(5) < "09-01");
}

export function academicYearLabel(year: number) {
    return `${year}/${String(year + 1).slice(-2)}`;
}

export function academicYearTerm(year: number) {
    return { academicYear: year, publicArchive: false, name: `Учебный год ${academicYearLabel(year)}`, dateFrom: `${year}-09-01`, dateTo: `${year + 1}-08-31` };
}

export function academicYearSemesters(year: number) {
    const label = academicYearLabel(year);
    return {
        autumn: { name: `Осенний семестр ${label}`, dateFrom: `${year}-09-01`, dateTo: `${year + 1}-01-31` },
        spring: { name: `Весенний семестр ${label}`, dateFrom: `${year + 1}-02-01`, dateTo: `${year + 1}-08-31` },
    };
}

export function planningYears(terms: ScheduleTerm[]) {
    return terms.filter(term => term.academicYear > 0 && !term.publicArchive);
}

export function academicYears(terms: ScheduleTerm[]) {
    return [...new Set(terms.map(term => academicYearStart(term.dateFrom)))].sort((a, b) => b - a);
}

export function termsInAcademicYear(terms: ScheduleTerm[], year: number) {
    return terms.filter(term => academicYearStart(term.dateFrom) === year)
        .sort((a, b) => a.dateFrom.localeCompare(b.dateFrom));
}

export function termOnDate<T extends ScheduleTerm>(terms: T[], date: string) {
    return terms.find(term => term.dateFrom <= date && date <= term.dateTo);
}

export function overlappingTerm(terms: ScheduleTerm[], id: string, from: string, to: string) {
    return terms.find(t => t.id !== id && (from || to) <= t.dateTo && t.dateFrom <= (to || from));
}
