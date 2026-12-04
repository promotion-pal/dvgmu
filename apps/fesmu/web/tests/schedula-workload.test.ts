import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import type { WorkloadItem } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { createServer } from "vite";
import { eventAcademicHours, lectureAttendanceLabel, selectedLectureRows, workloadWithRemainingFirst } from "../src/widgets/schedula/schedula-lecture.utils.ts";

test("lecture attendance distinguishes an empty selection from unknown and partial group sizes", () => {
    assert.equal(lectureAttendanceLabel([]), "0 чел.");
    assert.equal(lectureAttendanceLabel([20, 12]), "32 чел.");
    assert.equal(lectureAttendanceLabel([0, 12]), "12 чел. + группы без данных");
    assert.equal(lectureAttendanceLabel([0]), "численность неизвестна");
});

test("the planner restores only an explicit lecture selection", () => {
    const [first, second] = [{ id: "a" }, { id: "b" }] as WorkloadItem[];
    const choices = [first, second];

    assert.deepEqual(selectedLectureRows(choices, first, null), []);
    assert.deepEqual(selectedLectureRows(choices, first, "b"), []);
    assert.deepEqual(selectedLectureRows(choices, first, "a"), [first]);
    assert.deepEqual(selectedLectureRows(choices, first, "a,b,removed"), [first, second]);
});

test("returning to the planner keeps the lecture selection", async (t) => {
    const vite = await createServer({ root: fileURLToPath(new URL("../", import.meta.url)), server: { middlewareMode: true, ws: false }, optimizeDeps: { noDiscovery: true } });
    t.after(() => vite.close());
    const { workloadSearch } = await vite.ssrLoadModule("/src/widgets/schedula/schedula.utils.ts");
    const search = "workload=term&workloadItem=a&stream=a%2Cb&gridGroup=301&seriesTo=2026-12-24&weeks=2";
    assert.equal(workloadSearch(search, "term", "a"), search);
    assert.equal(workloadSearch(search, "term", "c", true), "workload=term&workloadItem=c&weeks=2");
    assert.equal(workloadSearch(search, "next"), "workload=next&weeks=2");
});

test("department choices distinguish MDM codes and offer only own or unassigned subjects", async (t) => {
    const vite = await createServer({ root: fileURLToPath(new URL("../", import.meta.url)), server: { middlewareMode: true, ws: false }, optimizeDeps: { noDiscovery: true } });
    t.after(() => vite.close());
    const { departments, departmentSubjectOptions } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-planner.utils.ts");
    const labels = departments.map((d: { label: string }) => d.label);
    assert.equal(new Set(labels).size, labels.length);
    const subjects = [{ id: "biochem", name: "Биохимия", departmentId: 30 }, { id: "other", name: "Другая", departmentId: 107 }, { id: "new", name: "Новая", departmentId: 0 }];
    assert.deepEqual(departmentSubjectOptions(subjects, 30), [
        { value: "biochem", label: "Биохимия" }, { value: "new", label: "Новая · закрепить за кафедрой" },
    ]);
});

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
