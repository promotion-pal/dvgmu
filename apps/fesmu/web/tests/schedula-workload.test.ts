import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import type { WorkloadItem } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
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

test("the regular planner previews a senior-course lecture and excludes a junior-course cycle", async (t) => {
    const dateFrom = "2026-09-01";
    const dateTo = "2027-01-31";
    const primary = {
        id: "shared", revision: 3, termId: "term", subjectId: "biochem", departmentId: 30, type: 1,
        audiences: [{ group: "401", course: 4 }, { group: "402", course: 4 }],
        dateFrom, dateTo, hoursPerClass: 2, durationMinutes: 100, plannedHours: 8, draftHours: 2, publishedHours: 0,
    };
    const single = { ...primary, id: "single", revision: 1, audiences: primary.audiences.slice(0, 1) };
    const cycle = { ...single, id: "cycle", type: 12, subjectId: "junior-cycle", audiences: [{ group: "101", course: 1 }] };
    const catalog = { terms: [{ id: "term", name: "Семестр", dateFrom, dateTo }],
        subjects: [{ id: "biochem", name: "Биохимия", departmentId: 30 }] };
    const vite = await createServer({
        root: fileURLToPath(new URL("../", import.meta.url)), ssr: { noExternal: ["@fesmu/contract"] },
        optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, ws: false },
        plugins: [{
            name: "schedula-planner-test-data",
            enforce: "pre",
            transform(_, id) {
                if (id.endsWith("/schedula.fn.ts")) return `
                    const items = ${JSON.stringify([cycle, single, primary])};
                    export const useSchedulaWorkload = () => ({ state: { items }, version: 0, loading: false, reload() {} });
                `;
                if (id.endsWith("/schedula-planner.fn.ts")) return `
                    import { schedulaClient } from "./schedula.api";
                    export const gridRequests = [];
                    export function usePlannerQuery(method, request) {
                        if (method === schedulaClient.catalogFetch) return { data: { catalog: ${JSON.stringify(catalog)} } };
                        if (method === schedulaClient.groupWeekFetch && request) {
                            gridRequests.push(request);
                            return { data: { days: [] } };
                        }
                    }
                `;
            },
        }],
    });
    t.after(() => vite.close());
    const { SchedulaEducation } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-education.ui.tsx");
    const { gridRequests } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-planner.fn.ts");
    const html = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(SchedulaEducation, {
        allowed: [], params: new URLSearchParams("workload=term&workloadItem=shared&stream=shared"),
        update() {}, canPublish: false, canEditCatalog: false,
    })));
    assert.match(html, /401, 402/);
    assert.doesNotMatch(html, /junior-cycle/);
    assert.match(html, /Остаток 6 ак\. ч\./);
    assert.equal(gridRequests.length, 1);
    assert.equal(gridRequests[0].day.workloadId, primary.id);
    assert.equal(gridRequests[0].day.revision, primary.revision);
    assert.deepEqual(gridRequests[0].day.additionalWorkloads, []);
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

test("the faculty filter includes cycles and regular work and keeps unassigned rows in the full list", async (t) => {
    const vite = await createServer({ root: fileURLToPath(new URL("../", import.meta.url)), server: { middlewareMode: true, ws: false }, optimizeDeps: { noDiscovery: true } });
    t.after(() => vite.close());
    const { workloadFacultyFilter } = await vite.ssrLoadModule("/src/widgets/schedula/schedula.utils.ts");
    const { EventType } = await vite.ssrLoadModule("@fesmu/contract/schedula/enum/schedule.enum_pb");
    const [cycle, other, regular, unassigned] = [
        { id: "cycle", type: EventType.CYCLE, facultyName: "Педиатрический факультет" },
        { id: "other", type: EventType.CLASS, facultyName: "Лечебный факультет" },
        { id: "regular", type: EventType.LECTURE, facultyName: "Педиатрический факультет" },
        { id: "unassigned", type: EventType.CLASS, facultyName: "" },
    ] as WorkloadItem[];
    const items = [cycle, other, regular, unassigned];
    const options = ["Лечебный факультет", "Педиатрический факультет"].map(value => ({ value, label: value }));

    assert.deepEqual(workloadFacultyFilter(items), { options, rows: items });
    assert.deepEqual(workloadFacultyFilter(items, cycle.facultyName), { options, rows: [cycle, regular] });
    assert.deepEqual(workloadFacultyFilter(items, "Другой факультет"), { options, rows: [] });
    assert.deepEqual(workloadFacultyFilter([unassigned]), { options: [], rows: [unassigned] });
});

test("the lecture picker keeps explicitly checked workloads visible outside the current filters", async (t) => {
    const vite = await createServer({ root: fileURLToPath(new URL("../", import.meta.url)), server: { middlewareMode: true, ws: false }, optimizeDeps: { noDiscovery: true } });
    t.after(() => vite.close());
    const { SchedulaLecture } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-lecture.ui.tsx");
    const row = { id: "first", termId: "term", subjectId: "chem", audiences: [{ group: "301" }], plannedHours: 4, draftHours: 0, publishedHours: 0, hoursPerClass: 2, revision: 1 };
    const next = { ...row, id: "next", audiences: [{ group: "302" }] };
    const render = (selected: typeof row[]) => renderToStaticMarkup(createElement(SchedulaLecture, {
        lecture: next, selected, choices: [next], date: "2026-12-01", onSelect() {},
    }));
    assert.doesNotMatch(render([]), /301|checked=""/);
    const pinned = render([row]);
    assert.match(pinned, /301/);
    assert.match(pinned, /302/);
    assert.match(pinned, /вне выбранных фильтров/);
    assert.equal(pinned.match(/checked=""/g)?.length, 1);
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
