import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { createSchedulaServer } from "./schedula-vite.ts";

const year = { id: "year", name: "2026/27", academicYear: 2026, dateFrom: "2026-09-01", dateTo: "2027-08-31" };
const legacy = { id: "old", name: "Архив", academicYear: 0, dateFrom: "2025-09-01", dateTo: "2026-01-31" };
const terms = [legacy, year];
const items = [1, 2].map(semester => ({
    id: "row" + semester, revision: 1, semester, termId: year.id, subjectId: "subject" + semester, departmentId: 30, type: 1,
    dateFrom: "2027-02-08", dateTo: "2027-02-14", audiences: [{ group: String(semester), course: semester }],
    hoursPerClass: 2, durationMinutes: 100, plannedHours: 8, draftHours: 0, publishedHours: 0,
}));
const subjects = items.map(item => ({ id: item.subjectId, name: "Предмет " + item.semester, departmentId: 30 }));
const vite = await createSchedulaServer([{ name: "planner-periods", enforce: "pre", transform(_, id) {
    if (id.endsWith("/schedula.fn.ts")) return `
        export const usePlanningDesktop = () => true;
        export const useSchedulaWorkload = () => ({ state: { items: ${JSON.stringify(items)} }, version: 0 });
    `;
    if (id.endsWith("/schedula-planner.fn.ts")) return `
        import { schedulaClient } from "./schedula.api";
        const catalog = ${JSON.stringify({ terms, subjects })};
        export const requests = [];
        export const officeCycles = [];
        export const rights = { canEdit: true, canPublish: false };
        export function usePlannerQuery(method, input) {
            if (!input) return;
            if (method === schedulaClient.scheduleFetch) return { data: { ...rights, assignmentDepartments: [30], cycleDepartments: [30] } };
            if (method === schedulaClient.catalogFetch) return { data: { catalog } };
            if (method === schedulaClient.cyclesFetch && !input.cycleId) {
                const workload = ${JSON.stringify(items)};
                const cycles = workload.map(item => ({ id: item.id, workload: item, workloads: [item],
                    days: [{ event: { details: { date: item.dateFrom, audiences: item.audiences } } }] }));
                return { data: { ...catalog, workload: [...workload, ...officeCycles.flatMap(c => c.workloads)],
                    holidays: [], cycles: input.departmentId ? cycles : officeCycles } };
            }
            if (method === schedulaClient.departmentBoardFetch) {
                if (!input.termsOnly) requests.push(input);
                return { data: { ...catalog, rooms: [], instructors: [], lessons: [], publishedEvents: [] } };
            }
        }
    `;
} }]);

const { plannerPeriod, changePlannerPeriod } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-planner.utils.ts");

test("the semester of a plan takes precedence over February dates and manual workload uses intersections", () => {
    const autumn = plannerPeriod(terms, new URLSearchParams("workload=year&semester=1&from=2027-02-10"));
    const spring = plannerPeriod(terms, new URLSearchParams("from=2027-02-01"));
    assert.deepEqual(autumn.workload(items), [items[0]]);
    assert.deepEqual(spring.workload(items), [items[1]]);
    for (const [dateFrom, dateTo, first, second] of [
        ["2027-01-31", "2027-01-31", true, false],
        ["2027-01-31", "2027-02-01", true, true],
        ["2027-02-01", "2027-02-01", false, true],
    ]) {
        const manual = { semester: 0, dateFrom, dateTo };
        assert.equal(!!autumn.workload([manual]).length, first);
        assert.equal(!!spring.workload([manual]).length, second);
    }
    const fullYear = { semester: 0, dateFrom: year.dateFrom, dateTo: year.dateTo };
    assert.deepEqual(autumn.workload([fullYear]), [{ ...fullYear, dateTo: "2027-01-31" }]);
    assert.deepEqual(spring.workload([fullYear]), [{ ...fullYear, dateFrom: "2027-02-01" }]);
    const placed = { workloads: [fullYear], days: [{ event: { details: { date: "2027-02-08" } } }] };
    assert.equal(autumn.includesCycle(placed), false);
    assert.equal(spring.includesCycle(placed), true);
    assert.equal(autumn.includesCycle({ ...placed, workloads: [items[0]] }), true);
    const old = plannerPeriod(terms, new URLSearchParams("workload=old&semester=2"));
    assert.equal(old.semester, 0);
    assert.deepEqual(old.workload(items), items);
});

test("cycle groups from a plan cannot mix with manual groups with the same hours", async () => {
    const { cycleWorkloadKey } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-cycles.utils.ts");
    assert.notEqual(cycleWorkloadKey(items[0]), cycleWorkloadKey({ ...items[0], semester: 0 }));
    assert.notEqual(cycleWorkloadKey(items[0]), cycleWorkloadKey({ ...items[0], semester: 2 }));
});

test("a registry link to a placed annual workload opens its actual semester and respects publication rights", async t => {
    const { SchedulaCycles } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-cycles.ui.tsx");
    const { officeCycles } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-planner.fn.ts");
    const manual = { ...items[1], type: 12, semester: 0, id: "annual", publishedHours: 8, dateFrom: year.dateFrom, dateTo: year.dateTo };
    const day = { event: { id: "day", assignedInstructors: [], roomAllocations: [],
        details: { date: "2027-02-08", startMinute: 510, durationMinutes: 360, audiences: manual.audiences } } };
    officeCycles.push({ id: "cycle", revision: 1, workloads: [manual], confirmed: true, days: [day] });
    t.after(() => { officeCycles.length = 0; });
    const render = (canPublish: boolean) => renderToStaticMarkup(createElement(SchedulaCycles, {
        params: new URLSearchParams("tab=cycles&workload=year&semester=1&workloadItem=annual"), allowed: [], update() {}, canPublish,
    }));
    const office = render(false);
    assert.match(office, /Семестр: 2-й семестр/);
    assert.match(office, /<h2>Предмет 2<\/h2>/);
    assert.match(office, /2027-02-08/);
    assert.doesNotMatch(office, /Предмет 1|Снять цикл/);
    assert.match(render(true), /Снять цикл/);
});

test("an agreed date that becomes a holiday blocks that cycle start instead of moving the day silently", async () => {
    const { cycleDates, availableCycleStarts } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-cycles.utils.ts");
    const item = { dateFrom: "2026-12-07", dateTo: "2026-12-17", plannedHours: 8, draftHours: 8, publishedHours: 0 };
    const saved = { date: item.dateFrom, dates: [item.dateFrom, "2026-12-09"], hoursPerDay: 4, startMinute: 510, overrides: [] };
    const holidays = new Set(["2026-12-09"]);
    const preview = cycleDates(item, 8, saved, holidays);
    assert.equal(preview.fits, false);
    assert.equal(preview.blockedDate, "2026-12-09");
    assert.deepEqual(preview.days.map((day: { date: string }) => day.date), [saved.date]);
    const starts = availableCycleStarts([item], saved, holidays, () => false, 8, saved);
    assert.ok(!starts.includes(saved.date));
    assert.ok(starts.includes("2026-12-08"));
});

test("period changes reset selected items, dates and series across both stages and cycles", () => {
    const change = changePlannerPeriod("year", "2");
    assert.equal(change.workload, "year");
    assert.equal(change.semester, "2");
    for (const key of ["cycleTerm", "cycle", "cycleWorkload", "stream", "workloadItem", "seriesFrom", "lesson", "chartDate", "makeupWeek"]) {
        assert.equal(change[key], "");
    }
});

test("office palette and department requests follow the same semester in a direct link", async () => {
    const { SchedulaPlanner } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-planner.ui.tsx");
    const { requests } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-planner.fn.ts");
    const render = (stage: string) => renderToStaticMarkup(createElement(MemoryRouter, {
        initialEntries: ["/lk/schedula/planner?workload=year&semester=2&stage=" + stage],
    }, createElement(SchedulaPlanner)));
    const office = render("education");
    assert.match(office, /Предмет 2/);
    assert.doesNotMatch(office, /Предмет 1/);
    assert.match(office, /workload=year&amp;semester=2&amp;stage=department/);
    render("department");
    assert.equal(requests[0].termId, year.id);
    assert.equal(requests[0].semester, 2);
    for (const stage of ["education", "department"]) {
        const cycles = render(stage + "&tab=cycles");
        assert.match(cycles, /Предмет 2/);
        assert.doesNotMatch(cycles, /Предмет 1/);
    }
});

test("only schedule editors with publication rights can open the visibility dialog from the office grid", async t => {
    const { SchedulaPlanner } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-planner.ui.tsx");
    const { rights } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-planner.fn.ts");
    t.after(() => Object.assign(rights, { canEdit: true, canPublish: false }));
    const render = (stage: string) => renderToStaticMarkup(createElement(MemoryRouter, {
        initialEntries: ["/lk/schedula/planner?workload=year&semester=2&stage=" + stage],
    }, createElement(SchedulaPlanner)));
    assert.doesNotMatch(render("education"), /Отображение пар/);
    rights.canPublish = true;
    assert.match(render("education"), /Дистант.*Отображение пар/);
    assert.doesNotMatch(render("department"), /Отображение пар/);
    rights.canEdit = false;
    assert.doesNotMatch(render("education"), /Отображение пар/);
});
