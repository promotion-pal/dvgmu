import assert from "node:assert/strict";
import test from "node:test";
import { academicYears, academicYearSemesters, academicYearStart, academicYearTerm, overlappingTerm, planningYears, termOnDate, termsInAcademicYear } from "../src/widgets/schedula/schedula-terms.utils.ts";

const defaults = academicYearSemesters(2026);
const autumn = { ...defaults.autumn, academicYear: 0, publicArchive: false, id: "autumn", dateTo: "2027-01-15" };
const spring = { ...defaults.spring, academicYear: 0, publicArchive: false, id: "spring" };
const archive = { academicYear: 0, publicArchive: false, id: "archive", name: "Архив расписания", dateFrom: "2027-01-16", dateTo: "2027-01-25" };

test("one academic year covers both semesters and holidays between plan periods", () => {
    const year = { id: "year", ...academicYearTerm(2027) };
    assert.deepEqual(year, {
        id: "year", academicYear: 2027, publicArchive: false, name: "Учебный год 2027/28", dateFrom: "2027-09-01", dateTo: "2028-08-31",
    });
    for (const date of ["2027-09-01", "2028-01-20", "2028-02-29", "2028-08-31"]) assert.equal(termOnDate([year], date), year);
    assert.equal(termOnDate([year], "2028-09-01"), undefined);
    assert.equal(overlappingTerm([spring], "", year.dateFrom, year.dateTo), undefined);
    assert.equal(overlappingTerm([year], "", year.dateFrom, year.dateTo), year);
    const previous = academicYearTerm(2026);
    assert.equal(overlappingTerm([archive], "", previous.dateFrom, previous.dateTo), archive);
});

test("semester defaults across two calendar years stay available for manual dates", () => {
    assert.equal(academicYearStart("2026-08-31"), 2025);
    assert.equal(academicYearStart("2026-09-01"), 2026);
    assert.deepEqual(defaults, {
        autumn: { name: "Осенний семестр 2026/27", dateFrom: "2026-09-01", dateTo: "2027-01-31" },
        spring: { name: "Весенний семестр 2026/27", dateFrom: "2027-02-01", dateTo: "2027-08-31" },
    });
});

test("holiday dates are limited to the configured semesters of the chosen academic year", () => {
    const nextAutumn = { ...academicYearSemesters(2027).autumn, academicYear: 0, publicArchive: false, id: "next-autumn" };
    const ranges = termsInAcademicYear([nextAutumn, spring, autumn], 2026);
    assert.deepEqual(ranges, [autumn, spring]);
    assert.equal(termOnDate(ranges, "2026-11-04"), autumn);
    assert.equal(termOnDate(ranges, "2027-01-15"), autumn);
    assert.equal(termOnDate(ranges, "2027-01-20"), undefined);
    assert.equal(termOnDate(ranges, "2027-01-31"), undefined);
    assert.equal(termOnDate(ranges, "2027-02-01"), spring);
    assert.equal(termOnDate(ranges, "2027-08-31"), spring);
    assert.equal(termOnDate(ranges, "2027-09-01"), undefined);
});

test("each year is listed once and includes historic semesters regardless of their names", () => {
    const winter = { ...spring, name: "Зимний семестр 2026/27" };
    const nextAutumn = { ...academicYearSemesters(2027).autumn, academicYear: 0, publicArchive: false, id: "next-autumn" };
    const terms = [winter, nextAutumn, archive, autumn];
    assert.deepEqual(academicYears(terms), [2027, 2026]);
    assert.deepEqual(termsInAcademicYear(terms, 2026), [autumn, archive, winter]);
    assert.deepEqual(termsInAcademicYear(terms, 2027), [nextAutumn]);
    assert.equal(termOnDate(termsInAcademicYear(terms, 2026), "2027-01-20"), archive);
});

test("semester calendars reject inclusive overlaps while either boundary can be cleared", () => {
    const terms = [autumn, archive, spring];
    assert.equal(overlappingTerm(terms, autumn.id, autumn.dateFrom, autumn.dateTo), undefined);
    assert.equal(overlappingTerm(terms, autumn.id, autumn.dateFrom, "2027-01-16"), archive);
    assert.equal(overlappingTerm(terms, autumn.id, autumn.dateFrom, "2027-01-31"), archive);
    assert.equal(overlappingTerm(terms, spring.id, "2027-01-25", spring.dateTo), archive);
    assert.equal(overlappingTerm(terms, spring.id, "2027-01-26", spring.dateTo), undefined);
    assert.equal(overlappingTerm(terms, spring.id, "2027-01-25", ""), archive);
    assert.equal(overlappingTerm(terms, autumn.id, "", "2027-01-25"), archive);
    assert.equal(overlappingTerm(terms, autumn.id, "", "2027-01-26"), undefined);
});

test("the year editor lists only academic years and never offers to convert old periods", () => {
    const year = { id: "year", ...academicYearTerm(2026) };
    const publicArchive = { ...archive, publicArchive: true };
    assert.deepEqual(planningYears([autumn, publicArchive, spring]), []);
    assert.deepEqual(planningYears([publicArchive, autumn, year]), [year]);
});
