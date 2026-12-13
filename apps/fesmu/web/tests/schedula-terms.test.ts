import assert from "node:assert/strict";
import test from "node:test";
import { academicYears, academicYearSemesters, academicYearStart, overlappingSemester, semesterOnDate, termsInAcademicYear } from "../src/widgets/schedula/schedula-terms.utils.ts";

const defaults = academicYearSemesters(2026);
const autumn = { ...defaults.autumn, id: "autumn", dateTo: "2027-01-15" };
const spring = { ...defaults.spring, id: "spring" };
const archive = { id: "archive", name: "Архив расписания", dateFrom: "2027-01-16", dateTo: "2027-01-25" };

test("the academic year has named autumn and spring semesters across two calendar years", () => {
    assert.equal(academicYearStart("2026-08-31"), 2025);
    assert.equal(academicYearStart("2026-09-01"), 2026);
    assert.deepEqual(defaults, {
        autumn: { name: "Осенний семестр 2026/27", dateFrom: "2026-09-01", dateTo: "2027-01-31" },
        spring: { name: "Весенний семестр 2026/27", dateFrom: "2027-02-01", dateTo: "2027-08-31" },
    });
});

test("holiday dates are limited to the configured semesters of the chosen academic year", () => {
    const nextAutumn = { ...academicYearSemesters(2027).autumn, id: "next-autumn" };
    const ranges = termsInAcademicYear([nextAutumn, spring, autumn], 2026);
    assert.deepEqual(ranges, [autumn, spring]);
    assert.equal(semesterOnDate(ranges, "2026-11-04"), autumn);
    assert.equal(semesterOnDate(ranges, "2027-01-15"), autumn);
    assert.equal(semesterOnDate(ranges, "2027-01-20"), undefined);
    assert.equal(semesterOnDate(ranges, "2027-01-31"), undefined);
    assert.equal(semesterOnDate(ranges, "2027-02-01"), spring);
    assert.equal(semesterOnDate(ranges, "2027-08-31"), spring);
    assert.equal(semesterOnDate(ranges, "2027-09-01"), undefined);
});

test("each year is listed once and includes historic semesters regardless of their names", () => {
    const winter = { ...spring, name: "Зимний семестр 2026/27" };
    const nextAutumn = { ...academicYearSemesters(2027).autumn, id: "next-autumn" };
    const terms = [winter, nextAutumn, archive, autumn];
    assert.deepEqual(academicYears(terms), [2027, 2026]);
    assert.deepEqual(termsInAcademicYear(terms, 2026), [autumn, archive, winter]);
    assert.deepEqual(termsInAcademicYear(terms, 2027), [nextAutumn]);
    assert.equal(semesterOnDate(termsInAcademicYear(terms, 2026), "2027-01-20"), archive);
});

test("semester calendars reject inclusive overlaps while either boundary can be cleared", () => {
    const terms = [autumn, archive, spring];
    assert.equal(overlappingSemester(terms, autumn.id, autumn.dateFrom, autumn.dateTo), undefined);
    assert.equal(overlappingSemester(terms, autumn.id, autumn.dateFrom, "2027-01-16"), archive);
    assert.equal(overlappingSemester(terms, autumn.id, autumn.dateFrom, "2027-01-31"), archive);
    assert.equal(overlappingSemester(terms, spring.id, "2027-01-25", spring.dateTo), archive);
    assert.equal(overlappingSemester(terms, spring.id, "2027-01-26", spring.dateTo), undefined);
    assert.equal(overlappingSemester(terms, spring.id, "2027-01-25", ""), archive);
    assert.equal(overlappingSemester(terms, autumn.id, "", "2027-01-25"), archive);
    assert.equal(overlappingSemester(terms, autumn.id, "", "2027-01-26"), undefined);
});
