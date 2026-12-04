import assert from "node:assert/strict";
import test from "node:test";
import { academicYearSemesters, academicYearStart, holidayTerms, semesterOnDate } from "../src/widgets/schedula/schedula-terms.utils.ts";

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

test("both semester links offer holidays on the same pair of date ranges", () => {
    const terms = [autumn, archive, spring];
    const ranges = holidayTerms(terms, spring);
    assert.deepEqual(ranges, [autumn, spring]);
    assert.deepEqual(holidayTerms(terms, autumn), ranges);
    assert.equal(semesterOnDate(ranges, "2026-11-04"), autumn);
    assert.equal(semesterOnDate(ranges, "2027-01-15"), autumn);
    assert.equal(semesterOnDate(ranges, "2027-01-20"), undefined);
    assert.equal(semesterOnDate(ranges, "2027-01-31"), undefined);
    assert.equal(semesterOnDate(ranges, "2027-02-01"), spring);
    assert.equal(semesterOnDate(ranges, "2027-08-31"), spring);
    assert.equal(semesterOnDate(ranges, "2027-09-01"), undefined);
});

test("historic semesters with no partner keep their own holidays and a named winter semester can pair with autumn", () => {
    const winter = { ...spring, name: "Зимний семестр 2026/27" };
    const nextAutumn = { ...academicYearSemesters(2027).autumn, id: "next-autumn" };
    assert.deepEqual(holidayTerms([autumn, archive, nextAutumn], autumn), [autumn]);
    assert.deepEqual(holidayTerms([autumn, archive, winter], archive), [archive]);
    assert.deepEqual(holidayTerms([autumn, archive, winter], autumn), [autumn, winter]);
});
