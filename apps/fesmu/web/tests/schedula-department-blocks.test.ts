import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createSchedulaServer } from "./schedula-vite.ts";

const vite = await createSchedulaServer([{ name: "department-blocks", enforce: "pre", transform(_, id) {
    if (id.endsWith("/schedula-planner.fn.ts")) return `
        export const board = {};
        export const usePlannerQuery = (_, input, version) => input && { data: board, version };
    `;
} }]);
const { SchedulaDepartment } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-department.ui.tsx");
const { board } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-planner.fn.ts");
const { departmentBlocks, blockRecurrence, lessonTime } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-department-blocks.utils.ts");
const { EventType, Recurrence } = await vite.ssrLoadModule("@fesmu/contract/schedula/enum/schedule.enum_pb");

function lesson(id: string, dates: string[], recurrence = Recurrence.WEEKLY) {
    return {
        events: dates.map((date, index) => ({
            id: id + index, revision: index + 1, status: 1, departmentId: 30, seriesId: id, recurrence, cycleId: "",
            subject: { id: "subject", name: "Биохимия" }, roomAllocations: [], assignedInstructors: [],
            details: {
                date, termId: "term", subjectId: "subject", type: EventType.CLASS, startMinute: 510, durationMinutes: 100,
                audiences: [{ course: 1, group: "10101", subgroup: "1" }, { course: 1, group: "10102", subgroup: "" }],
                roomId: id, instructorId: "",
            },
        })),
        rooms: [], instructors: [], warnings: [],
    };
}

test("разные комнаты и повторения сворачиваются без изменения серий и ревизий", () => {
    const odd = lesson("odd", ["2026-09-01", "2026-09-15"], Recurrence.ODD);
    const even = lesson("even", ["2026-09-08", "2026-09-22"], Recurrence.EVEN);
    const single = lesson("single", ["2026-09-29"], Recurrence.UNSPECIFIED);
    single.events[0].details.audiences.reverse();
    const source = [even, single, odd];
    const before = structuredClone(source);
    const blocks = departmentBlocks(source);
    assert.equal(blocks.length, 1);
    assert.equal(blockRecurrence(blocks[0]), Recurrence.WEEKLY);
    assert.equal(blocks[0][0], odd);
    assert.equal(blocks[0][1], even);
    assert.equal(blocks[0][2], single);
    assert.deepEqual(source, before);
    assert.match(lessonTime(odd), /01\.09–15\.09 · 2 занятия · Нечётные недели/);
    assert.match(lessonTime(single), /29 сентября/);
});

test("пересечение дат, смена состава, времени, статуса и циклы сохраняют отдельные блоки", () => {
    const first = lesson("a", ["2026-09-01", "2026-09-08"]);
    type Row = typeof first.events[number];
    const cases: ((e: Row) => void)[] = [
        e => { e.details.date = "2026-09-08"; },
        e => { e.details.date = "2026-09-16"; },
        e => { e.details.audiences[0].group = "10103"; },
        e => { e.details.audiences[0].subgroup = "2"; },
        e => { e.details.audiences.pop(); },
        e => { e.details.startMinute++; },
        e => { e.details.durationMinutes++; },
        e => { e.details.type = EventType.LAB; },
        e => { e.details.subjectId = "other"; },
        e => { e.departmentId++; },
        e => { e.status++; },
        e => { e.cycleId = "cycle"; },
    ];
    for (const change of cases) {
        const second = lesson("b", ["2026-09-15", "2026-09-22"]);
        change(second.events[1]);
        assert.equal(departmentBlocks([first, second]).length, 2, String(change));
    }
    for (const type of [EventType.CYCLE, EventType.CLINICAL_CYCLE]) {
        const second = lesson("b", ["2026-09-15"]);
        for (const e of [...first.events, ...second.events]) e.details.type = type;
        assert.equal(departmentBlocks([first, second]).length, 2);
    }
});

test("список и диаграмма сохраняют отдельные действия и выбранную одиночную пару", () => {
    Object.assign(board, {
        terms: [{ id: "term", name: "Осень", dateFrom: "2026-09-01", dateTo: "2026-12-31" }],
        lessons: [lesson("first", ["2026-09-01", "2026-09-08"]), lesson("last", ["2026-09-15"])],
        rooms: [], instructors: [], publishedEvents: [], occupied: [],
    });
    const render = (params: string) => renderToStaticMarkup(createElement(SchedulaDepartment, {
        departmentId: 30, departments: [30], params: new URLSearchParams(params), update() {},
    }));
    const list = render("workload=term");
    assert.equal(list.match(/<summary/g)?.length, 1);
    assert.match(list, /01\.09–15\.09 · 3 занятия/);
    assert.equal(list.match(/class="stage-assignment"/g)?.length, 2);
    assert.match(list, /Назначения по датам · 0 из 3/);
    assert.match(list, /15 сентября/);
    const chart = render("workload=term&view=resources&lesson=last");
    assert.equal(chart.match(/<summary/g)?.length, 1);
    assert.match(chart, /aria-pressed="true"><small>[^<]*15 сентября/);
    assert.match(chart, /Запросить перенос/);
});
