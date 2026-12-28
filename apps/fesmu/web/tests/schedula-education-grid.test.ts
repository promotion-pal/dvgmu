import assert from "node:assert/strict";
import test from "node:test";
import { create } from "@bufbuild/protobuf";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import type * as entities from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import type * as service from "@fesmu/contract/schedula/service/schedula.service_pb";
import type * as grid from "../src/widgets/schedula/schedula-education-grid.utils.ts";
import { createSchedulaServer } from "./schedula-vite.ts";

const vite = await createSchedulaServer();
const { EventSchema } = await vite.ssrLoadModule("@fesmu/contract/schedula/entity/schedule.entity_pb") as typeof entities;
const { WorkloadItemSchema } = await vite.ssrLoadModule("@fesmu/contract/schedula/service/schedula.service_pb") as typeof service;
const { educationFlows, educationPeriod, visibleFlows, educationCells, educationStarts, educationRow } =
    await vite.ssrLoadModule("/src/widgets/schedula/schedula-education-grid.utils.ts") as typeof grid;
const row = (id: string, ...groups: string[]) => create(WorkloadItemSchema, {
    id, termId: "autumn", subjectId: id, dateFrom: "2026-09-01", dateTo: "2027-01-31", type: 2, departmentId: 30,
    plannedHours: 16, hoursPerClass: 2, durationMinutes: 100, audiences: groups.map(group => ({ group, course: Number(group[2]) })),
});
const lesson = (subjectId: string, startMinute: number, durationMinutes: number, groups: string[]) => create(EventSchema, {
    id: subjectId, subject: { name: subjectId }, status: 1,
    details: { termId: "autumn", subjectId, startMinute, durationMinutes, date: "2026-10-05", type: 2,
        audiences: groups.map(group => ({ group, course: 1 })) },
});

test("medical cohorts keep fixed group ranges and twelve pediatric groups stay together", () => {
    const pediatrics = row("p", ...Array.from({ length: 12 }, (_, i) => String(20101 + i)));
    const second = row("second", "10111");
    const shared = row("both", "10120", "10110", "10101", "10111");
    const flows = educationFlows([second, pediatrics, shared, row("senior", "10311")]);
    assert.deepEqual(flows.map(f => [f.course, f.faculty, f.number, f.groups.length]), [
        [1, "Лечебное дело", 1, 2], [1, "Лечебное дело", 2, 2], [1, "Педиатрия", 1, 12], [3, "Лечебное дело", 2, 1],
    ]);
    assert.deepEqual(visibleFlows(flows, [second], false).map(f => f.groups), [["10111", "10120"]]);
    assert.deepEqual(visibleFlows(flows, [shared], false), flows.slice(0, 2));
    assert.deepEqual(visibleFlows(flows, [second], true), flows.slice(0, 2));
});

test("five workbook rows keep early starts, long blocks and different dates in a shared cell", () => {
    assert.deepEqual(educationStarts, [510, 640, 770, 885, 995]);
    assert.deepEqual([480, 570, 600, 630, 750, 840, 900, 970, 995, 1150].map(educationRow), [0, 0, 1, 1, 2, 2, 3, 3, 4, 4]);
    const groups = ["10101", "10102", "10103"];
    const joint = lesson("Анатомия", 510, 210, groups.slice(0, 2));
    const early = lesson("Физика", 480, 155, [groups[2]]);
    const later = lesson("Химия", 510, 100, [groups[2]]);
    later.details!.date = "2026-10-12";
    const cells = educationCells([joint, later, early], groups);
    assert.deepEqual(cells[0].map(c => [c.col, c.width, c.height]), [[0, 2, 2], [2, 1, 1]]);
    assert.deepEqual(cells[0][1].lessons.map(l => l.first.id), ["Физика", "Химия"]);
    assert.deepEqual(cells[1].map(c => c.col), [2]);
    assert.equal(cells[2].length, 3);
    const other = lesson("История", 640, 100, ["10102"]);
    other.details!.date = "2026-10-12";
    const overlapping = educationCells([joint, other], groups);
    assert.equal(overlapping[0][0].height, 1);
    assert.equal(overlapping[1][1].lessons[0].first.id, "История");
});

test("the end of a plan is inclusive per group and shared lessons retain their full audience for actions", () => {
    const groups = ["10101", "20101"];
    const items = groups.map((group, i) => ({ ...row("План", group), semester: 1, dateTo: i ? "2027-02-13" : "2027-02-07" }));
    const inPeriod = educationPeriod(items, educationFlows(items));
    const exam = lesson("Экзамен", 510, 100, groups);
    exam.details!.type = 5;
    exam.details!.date = "2027-02-07";
    assert.equal(educationCells([exam], groups, inPeriod)[0][0].width, 2);
    exam.details!.date = "2027-02-08";
    const cells = educationCells([exam], groups, inPeriod)[0];
    assert.equal(cells[0].lessons.length, 0);
    assert.deepEqual(cells[1].lessons[0].audiences.map(a => a.group), ["20101"]);
    assert.deepEqual(cells[1].lessons[0].first.details!.audiences.map(a => a.group), groups);
});

test("fit view keeps full group numbers and a keyboard-accessible grid across faculties", async () => {
    const { EducationGrid } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-education-grid.ui.tsx");
    const html = renderToStaticMarkup(createElement(EducationGrid, {
        flows: educationFlows([row("Поток", "10101", "20101")]), overview: true, scale: 0,
        events: [], days: [], selected: [], remaining: 0, version: 0,
    }));
    assert.match(html, /role="region"[^>]*tabindex="0"[^>]*aria-label="Общая сетка"/i);
    assert.equal(html.match(/scope="colgroup"/g)?.length, 2);
    for (const group of ["10101", "20101"]) assert.ok(html.includes('>' + group + '</th>'));
});

test("a group placement stays in its own column under a shared lecture at every start", async () => {
    const { EducationGrid } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-education-grid.ui.tsx");
    const groups = ["10101", "10102", "10103", "10104", "10105"];
    const audience = groups.slice(1);
    const lecture = lesson("Анатомия", 510, 210, audience);
    lecture.details!.type = 1;
    const render = (...selected: string[]) => renderToStaticMarkup(createElement(EducationGrid, {
        flows: educationFlows([row("Поток", ...groups)]), scale: 100, events: [lecture], selected: [row("Химия", ...selected)],
        days: [{ weekday: 1, dates: ["2026-10-05"], events: [], slots: [{ start: 510, blocker: "Занята" }, { start: 640, idle: 0 }] }],
        remaining: 2, version: 0,
    })).match(/<td[^>]*colSpan="4" rowSpan="2"[^>]*>(.*?)<\/td>/i)?.[1];
    for (const [index, group] of audience.entries()) {
        const cell = render(group);
        assert.ok(cell);
        assert.equal(cell.match(/class="stage-booked/g)?.length, 1);
        const slots = cell.match(/<button[^>]*data-start="(?:510|640)"[^>]*>/g);
        assert.ok(cell.includes("grid-template-columns:repeat(4, minmax(0, 1fr))"));
        assert.ok(slots);
        assert.equal(slots.length, 2);
        for (const slot of slots) {
            assert.ok(slot.includes(`grid-column:${index + 1}`));
            assert.ok(slot.includes(group));
        }
    }
    const stream = render(...audience);
    assert.ok(stream);
    assert.equal(stream.match(/data-start=/g)?.length, 2);
    assert.doesNotMatch(stream, /grid-column/);
    assert.doesNotMatch(render(groups[0])!, /data-start=/);
});

test("a workload changes the board independently of explicit filters, overview includes all courses", async () => {
    const items = [row("Анатомия", "10101"), row("Химия", "10111"), row("Физика", "10112"), row("История", "20201")];
    items[1].draftHours = items[1].plannedHours;
    items[2].publishedHours = items[2].plannedHours - 1;
    const events = [lesson("Биология", 480, 100, ["10112"]), lesson("Иностранный язык", 640, 210, ["10101"])];
    const mock = await createSchedulaServer([{
        name: "education-grid-fixtures", enforce: "pre",
        transform(_, id) {
            if (id.endsWith("/shared/components/filter/index.ts")) return `
                import { createElement } from "react";
                import { CommonFilterSelect as Select } from "./filter-controls";
                export const filters = new Map();
                export function CommonFilterSelect(props) {
                    filters.set(props.label, props.onChange);
                    return createElement(Select, props);
                }
            `;
            if (id.endsWith("/schedula.fn.ts")) return `
                const items = ${JSON.stringify(items)};
                let version = 0;
                export function reload() { version++; }
                export const useSchedulaWorkload = () => ({ state: { items }, version, loading: false, reload });
            `;
            if (id.endsWith("/schedula-planner.fn.ts")) return `
                import { schedulaClient } from "./schedula.api";
                export let loadBoard;
                export function usePlannerQuery(method, request) {
                    if (method === schedulaClient.catalogFetch) return { data: { catalog: {
                        terms: [{ id: "autumn", name: "Осень", dateFrom: "2026-09-01", dateTo: "2027-01-31" }], subjects: []
                    } } };
                    if (method === schedulaClient.groupWeekFetch && request) return { version: 0, data: { days: [
                        { weekday: 1, dates: ["2026-10-05"], events: [${JSON.stringify(lesson("Гистология", 995, 100, ["10111"]))}], slots: [{ start: 620, idle: 0 }, { start: 640, idle: 10 }] },
                    ] } };
                    if (request?.groups) {
                        loadBoard = signal => method(request, { signal });
                        return { version: 0, data: ${JSON.stringify(events)} };
                    }
                }
            `;
        },
    }]);
    const { SchedulaEducation } = await mock.ssrLoadModule("/src/widgets/schedula/schedula-education.ui.tsx");
    const render = (values: Record<string, string>, update: (values: Record<string, string>) => void = () => {}) => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(SchedulaEducation, {
        params: new URLSearchParams(values), allowed: [], canPublish: false, canEditCatalog: false, update,
    })));
    const second = render({ workloadItem: "Химия" });
    assert.equal(second.match(/stage-flow-choice/g)?.length, 4);
    assert.match(second, /с 08:00<\/span><strong>Биология/);
    assert.doesNotMatch(second, /Иностранный язык/);
    assert.equal(second.match(/scope="row"/g)?.length, 30);
    assert.equal(second.match(/scope="rowgroup"/g)?.length, 6);
    assert.match(second, /aria-label="Переход по дням недели".*Пн.*Вт.*Ср.*Чт.*Пт.*Сб/s);
    assert.doesNotMatch(second, /Перейти к курсу/);
    const remaining = render({ workloadItem: "Химия", remainingOnly: "1" });
    assert.equal(remaining.match(/stage-flow-choice/g)?.length, 3);
    assert.match(remaining, /Только непроставленная/);
    assert.doesNotMatch(remaining, /<strong[^>]*>Химия/);
    assert.match(remaining, /Остаток 1 из 16/);
    const first = render({ gridFlow: educationFlows(items)[0].id, workloadItem: "Химия" });
    assert.equal(first.match(/stage-flow-choice/g)?.length, 1);
    assert.match(first, /Иностранный язык/);
    assert.doesNotMatch(first, /Биология|Химия/);
    const merged = first.match(/<td[^>]*rowSpan="2"[^>]*>(.*?)<\/td>/i)?.[1];
    assert.ok(merged);
    assert.match(merged, /data-start="640" class="stage-flow-slot signal green"/);
    assert.match(merged, /data-start="770"/);
    assert.doesNotMatch(merged, /data-start="620"/);
    const all = render({ board: "all" });
    assert.equal(all.match(/<table/g)?.length, 2);
    assert.match(all, /Перейти к курсу.*1 курс.*2 курс/s);
    assert.doesNotMatch(all, /Только непроставленная|Выбранная нагрузка уже в расписании/);
    assert.equal(render({ board: "all", remainingOnly: "1" }), all);
    assert.match(all, /Иностранный язык/);
    assert.match(all, /Биология/);
    assert.doesNotMatch(all, /stage-flow-choice/);
    const { filters } = await mock.ssrLoadModule("/src/shared/components/filter/index.ts");
    const applied = { board: "all", gridFlow: "old" };
    render(applied, values => Object.assign(applied, values));
    filters.get("Факультет")("Лечебное дело");
    filters.get("Курс")("1");
    filters.get("Вид занятия")("2");
    assert.deepEqual(applied, { board: "all", gridFaculty: "Лечебное дело", gridCourse: "1", gridFlow: "", gridType: "2" });
    const { loadBoard } = await mock.ssrLoadModule("/src/widgets/schedula/schedula-planner.fn.ts");
    const { schedulaClient } = await mock.ssrLoadModule("/src/widgets/schedula/schedula.api.ts");
    const windows: string[][] = [];
    const original = schedulaClient.scheduleFetch;
    try {
        schedulaClient.scheduleFetch = async ({ filter, includeDrafts }: service.ScheduleFetchRequest) => {
            assert.equal(includeDrafts, true);
            assert.deepEqual(filter!.audiences.map(a => a.group), ["10101", "10111", "10112", "20201"]);
            windows.push([filter!.dateFrom, filter!.dateTo]);
            const draft = events[0];
            return { events: windows.length > 1 ? [] : [draft, { ...draft, status: 3 },
                { ...draft, details: { ...draft.details, termId: "other" } }] };
        };
        assert.deepEqual(await loadBoard(new AbortController().signal), [events[0]]);
        assert.equal(windows[0][0], "2026-09-01");
        assert.equal(windows.at(-1)?.[1], "2027-01-31");
        for (let i = 1; i < windows.length; i++) assert.equal(Date.parse(windows[i][0]) - Date.parse(windows[i - 1][1]), 86400000);
    } finally {
        schedulaClient.scheduleFetch = original;
    }
    assert.match(second, /Гистология/);
    const { reload } = await mock.ssrLoadModule("/src/widgets/schedula/schedula.fn.ts");
    reload();
    const refreshing = render({ workloadItem: "Химия" });
    assert.doesNotMatch(refreshing, /Гистология|data-start=/);
    assert.match(refreshing, /Рассчитываем сетку/);
});

test("the office grid uses the selected groups' semester dates and actual event types", async t => {
    const items = [
        { ...row("Анатомия", "10101"), semester: 1, dateTo: "2027-02-07" },
        { ...row("Анатомия", "10101"), id: "spring", semester: 2, dateFrom: "2027-02-08", dateTo: "2027-08-31" },
        { ...row("Химия", "10201"), semester: 1, dateTo: "2027-02-13" },
    ];
    const event = (name: string, date: string, group = "10101", type = 2) => {
        const e = lesson(name, 510, 100, [group]);
        e.id += date;
        e.status = 2;
        e.details!.audiences[0].course = Number(group[2]);
        Object.assign(e.details!, { date, type });
        return e;
    };
    const autumn = Array.from({ length: 16 }, (_, i) =>
        event("Анатомия", new Date(Date.UTC(2026, 8, 7 + 7 * i)).toISOString().slice(0, 10)));
    const spring = event("Анатомия", "2027-02-08");
    const events = [...autumn, spring, event("Химия", "2027-02-08", "10201"), event("Итоговый контроль", "2027-01-22", "10101", 5)];
    const mock = await createSchedulaServer([{
        name: "education-semesters", enforce: "pre",
        transform(_, id) {
            if (id.endsWith("/schedula.fn.ts")) return `
                export const useSchedulaWorkload = () => ({ state: { items: ${JSON.stringify(items)} }, version: 0 });
            `;
            if (id.endsWith("/schedula-planner.fn.ts")) return `
                import { schedulaClient } from "./schedula.api";
                export function usePlannerQuery(method, request) {
                    if (method === schedulaClient.catalogFetch) return { data: { catalog: {
                        terms: [{ id: "autumn", name: "2026/27", academicYear: 2026, dateFrom: "2026-09-01", dateTo: "2027-08-31" }], subjects: []
                    } } };
                    if (request?.groups) return { version: 0, data: ${JSON.stringify(events)} };
                    if (method === schedulaClient.groupWeekFetch && request) return { version: 0, data: { days: [{
                        weekday: 1, dates: ["2027-02-08"], events: [${JSON.stringify(spring)}], slots: [{ start: 510, blocker: "Занята" }],
                    }] } };
                }
            `;
        },
    }]);
    const { SchedulaEducation } = await mock.ssrLoadModule("/src/widgets/schedula/schedula-education.ui.tsx");
    const render = (search: string) => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(SchedulaEducation, {
        params: new URLSearchParams("workload=autumn&" + search), allowed: [], canPublish: false, canEditCatalog: false, update() {},
    })));
    await t.test("the same February date belongs to different semesters for courses one and two", () => {
        const first = render("semester=1&board=all");
        assert.ok(first.includes("Дат 16"));
        assert.ok(first.includes("Химия"));
        const second = render("semester=2&board=all");
        assert.ok(second.includes("Анатомия"));
        assert.ok(!second.includes("Химия") && !second.includes("Дат "));
    });
    await t.test("an exam without a workload row can be isolated by URL only in its own course", () => {
        const exams = render("semester=1&board=all&gridCourse=1&gridType=5");
        assert.ok(exams.includes("Итоговый контроль"));
        assert.ok(!exams.includes("Анатомия"));
        assert.ok(render("semester=1&board=all&gridCourse=2&gridType=5").includes("Химия"));
    });
    await t.test("flow keeps slot blockers even if the group week also contains a lesson outside the semester", () => {
        const flow = render("semester=1&gridCourse=1&gridType=5");
        assert.ok(flow.includes("Дат 16"));
        assert.ok(flow.includes("Занята"));
        assert.ok(flow.includes("Итоговый контроль"));
    });
});
