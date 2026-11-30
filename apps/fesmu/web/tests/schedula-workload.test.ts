import assert from "node:assert/strict";
import test from "node:test";
import { eventAcademicHours, workloadWithRemainingFirst } from "../src/widgets/schedula/schedula-lecture.utils.ts";

test("workload with any hours left precedes completed positions while preserving order within each group", () => {
    const row = { plannedHours: 4, hoursPerClass: 2, draftHours: 0, publishedHours: 0 };
    const published = { ...row, id: "published", publishedHours: 4 };
    const partial = { ...row, id: "partial", draftHours: 2, publishedHours: 1 };
    const placed = { ...row, id: "placed", draftHours: 2, publishedHours: 2 };
    const unused = { ...row, id: "unused" };
    const items = [published, partial, placed, unused];

    assert.deepEqual(workloadWithRemainingFirst(items), [partial, unused, published, placed]);
    assert.deepEqual(items, [published, partial, placed, unused]);
    const reopened = { ...placed, draftHours: 0 };
    assert.deepEqual(workloadWithRemainingFirst([published, partial, reopened, unused]), [partial, reopened, unused, published]);
});

test("event hours use the original placement or the catalog norm for a standalone lesson", () => {
    const durations = [45, 100, 145, 185, 255];
    assert.equal(eventAcademicHours(3, 100, durations), 3);
    assert.equal(eventAcademicHours(2), 2);
    assert.equal(eventAcademicHours(undefined, 100, durations), 2);
    assert.equal(eventAcademicHours(undefined, 90, durations), 0);
    assert.equal(eventAcademicHours(undefined, 100), 0);
});
