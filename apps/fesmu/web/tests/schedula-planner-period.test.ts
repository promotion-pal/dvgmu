import assert from "node:assert/strict";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { createServer } from "vite";

const year = { id: "year", name: "2026/27", academicYear: 2026, dateFrom: "2026-09-01", dateTo: "2027-08-31" };
const legacy = { id: "old", name: "Архив", academicYear: 0, dateFrom: "2025-09-01", dateTo: "2026-01-31" };
const terms = [legacy, year];
const items = [1, 2].map(semester => ({
    id: "row" + semester, revision: 1, semester, termId: year.id, subjectId: "subject" + semester, departmentId: 30, type: 1,
    dateFrom: "2027-02-08", dateTo: "2027-02-14", audiences: [{ group: String(semester), course: semester }],
    hoursPerClass: 2, durationMinutes: 100, plannedHours: 8, draftHours: 0, publishedHours: 0,
}));
const subjects = items.map(item => ({ id: item.subjectId, name: "Предмет " + item.semester, departmentId: 30 }));
const vite = await createServer({
    root: fileURLToPath(new URL("../", import.meta.url)), ssr: { noExternal: ["@fesmu/contract"] },
    optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, ws: false },
    plugins: [{ name: "planner-periods", enforce: "pre", transform(_, id) {
        if (id.endsWith("/schedula.fn.ts")) return `
            export const usePlanningDesktop = () => true;
            export const useSchedulaWorkload = () => ({ state: { items: ${JSON.stringify(items)} }, version: 0 });
        `;
        if (id.endsWith("/schedula-planner.fn.ts")) return `
            import { schedulaClient } from "./schedula.api";
            const catalog = ${JSON.stringify({ terms, subjects })};
            export const requests = [];
            export function usePlannerQuery(method, input) {
                if (!input) return;
                if (method === schedulaClient.scheduleFetch) return { data: { canEdit: true, assignmentDepartments: [30], cycleDepartments: [30] } };
                if (method === schedulaClient.catalogFetch) return { data: { catalog } };
                if (method === schedulaClient.cyclesFetch && !input.cycleId) {
                    const workload = ${JSON.stringify(items)};
                    const cycles = workload.map(item => ({ id: item.id, workload: item, workloads: [item],
                        days: [{ event: { details: { date: item.dateFrom, audiences: item.audiences } } }] }));
                    return { data: { ...catalog, workload, holidays: [], cycles: input.departmentId ? cycles : [] } };
                }
                if (method === schedulaClient.departmentBoardFetch) {
                    if (!input.termsOnly) requests.push(input);
                    return { data: { ...catalog, rooms: [], instructors: [], lessons: [], publishedEvents: [] } };
                }
            }
        `;
    } }],
});
after(() => vite.close());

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
