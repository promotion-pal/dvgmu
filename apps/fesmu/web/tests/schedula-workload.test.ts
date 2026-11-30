import assert from "node:assert/strict";
import test from "node:test";
import { workloadWithRemainingFirst } from "../src/widgets/schedula/schedula-lecture.utils.ts";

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
