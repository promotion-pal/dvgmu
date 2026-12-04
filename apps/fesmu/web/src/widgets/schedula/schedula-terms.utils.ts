import type { Term } from "@fesmu/contract/schedula/entity/schedule.entity_pb";

export type Semester = Pick<Term, "id" | "name" | "dateFrom" | "dateTo">;

export function academicYearStart(date: string) {
    return Number(date.slice(0, 4)) - Number(date.slice(5) < "09-01");
}

export function academicYearSemesters(year: number) {
    const label = `${year}/${String(year + 1).slice(-2)}`;
    return {
        autumn: { name: `Осенний семестр ${label}`, dateFrom: `${year}-09-01`, dateTo: `${year + 1}-01-31` },
        spring: { name: `Весенний семестр ${label}`, dateFrom: `${year + 1}-02-01`, dateTo: `${year + 1}-08-31` },
    };
}

export function termsInAcademicYear(terms: Semester[], year: number) {
    const { autumn, spring } = academicYearSemesters(year);
    const names = [autumn.name, spring.name, spring.name.replace("Весенний", "Зимний")];
    return terms.filter(term => academicYearStart(term.dateFrom) === year && names.includes(term.name));
}

export function holidayTerms(terms: Semester[], selected: Semester) {
    const year = academicYearStart(selected.dateFrom);
    const related = termsInAcademicYear(terms, year);
    const { autumn } = academicYearSemesters(year);
    return related.length === 2 && related[0].name === autumn.name && related[1].name !== autumn.name &&
        related.some(term => term.id === selected.id) ? related : [selected];
}

export function semesterOnDate(terms: Semester[], date: string) {
    return terms.find(term => term.dateFrom <= date && date <= term.dateTo);
}
