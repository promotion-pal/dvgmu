import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { DepartmentLesson } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { assignmentDays, assignmentScope, commonResources, matchesSelection } from "../src/widgets/schedula/schedula-department-dates.utils.ts";
import { createSchedulaServer } from "./schedula-vite.ts";

function lesson() {
    return {
        events: ["2026-10-05", "2026-10-12", "2026-10-19"].map((date, i) => ({
            id: "event" + i, seriesId: "series", status: 1, revision: i + 2, departmentId: 30,
            recurrence: 1, subject: { id: "subject", name: "Биохимия" },
            lectureHallAssigned: i === 0, assignedInstructors: [], roomAllocations: [],
            details: {
                date, termId: "term", subjectId: "subject", type: 1, audiences: [{ course: 1, group: "10101", subgroup: "" }],
                startMinute: 510, durationMinutes: 100, roomId: ["hall", "", "lab"][i], instructorId: ["a", "b", ""][i],
            },
        })),
        rooms: [], instructors: [], warnings: [],
    } as unknown as DepartmentLesson;
}

test("зал запрещает менять только аудиторию на закреплённые даты", () => {
    const l = lesson();
    const days = assignmentDays(l, "roomId");
    assert.deepEqual(days.filter(d => d.locked).map(d => d.date), ["2026-10-05"]);
    assert.deepEqual(days.filter(d => d.empty).map(d => d.date), ["2026-10-12"]);
    assert.deepEqual(assignmentDays(l, "instructorId").filter(d => d.empty).map(d => d.date), ["2026-10-19"]);
    const all = days.map(d => d.date);
    assert.equal(assignmentScope(l, "roomId", all), undefined);
    const instructor = assignmentScope(l, "instructorId", all)!;
    assert.deepEqual(instructor.selectedDates, []);
    assert.deepEqual(instructor.members.map(m => m.revision), [2, 3, 4]);
    const rooms = assignmentScope(l, "roomId", all.slice(1).reverse())!;
    assert.deepEqual(rooms.selectedDates, ["2026-10-12", "2026-10-19"]);
    assert.deepEqual(rooms.members, [{ id: "event1", revision: 3 }, { id: "event2", revision: 4 }]);
});

test("пустая или устаревшая выборка не превращается в запрос на всю серию", () => {
    const l = lesson();
    assert.equal(assignmentScope(l, "instructorId", []), undefined);
    assert.equal(assignmentScope(l, "instructorId", ["2026-10-12", "2026-10-26"]), undefined);
    const one = assignmentScope(l, "roomId", ["2026-10-12"])!;
    assert.deepEqual(one.members, [{ id: "event1", revision: 3 }]);
    assert.deepEqual(one.selectedDates, ["2026-10-12"]);
    assert.equal(matchesSelection(l, one.events), false);
    const subset = { ...l, events: [{ ...l.events[1] }] };
    assert.equal(matchesSelection(subset, one.events), true);
    subset.events[0].revision++;
    assert.equal(matchesSelection(subset, one.events), false);
});

test("выбираются все события одной даты с их ревизиями, закреплённый зал защищает дату целиком", () => {
    const l = lesson();
    l.events[1].details!.date = "2026-10-05";
    assert.equal(assignmentDays(l, "roomId").length, 2);
    assert.equal(assignmentScope(l, "roomId", ["2026-10-05"]), undefined);
    assert.deepEqual(assignmentScope(l, "instructorId", ["2026-10-05"])?.members,
        [{ id: "event0", revision: 2 }, { id: "event1", revision: 3 }]);
});

test("разные назначения, отсутствие ресурса и одновременное распределение различаются", () => {
    const l = lesson();
    assert.equal(commonResources(l.events, "instructorId"), undefined);
    assert.equal(commonResources(l.events, "roomId"), undefined);
    assert.deepEqual(commonResources([l.events[1]], "roomId"), []);
    const allocated = (ids: string[]) => ids.map(id => ({ room: { id } })) as typeof l.events[0]["roomAllocations"];
    l.events[1].roomAllocations = allocated(["second", "first"]);
    l.events[2].roomAllocations = allocated(["first", "second"]);
    assert.deepEqual(commonResources(l.events.slice(1), "roomId"), ["first", "second"]);
    assert.equal(l.events[1].roomAllocations[0].room!.id, "second");
});

const vite = await createSchedulaServer([{ name: "department-dates", enforce: "pre", transform(_, id) {
    if (id.endsWith("/schedula-planner.fn.ts")) return `
        export const board = {}, requests = [];
        export const usePlannerQuery = (_, input, version) => {
            if (!input) return;
            requests.push(input);
            if (!input.selectedDates) return { data: board, version };
            const lesson = board.lessons[0];
            const events = lesson.events.filter(e => input.selectedDates.includes(e.details.date));
            return { data: { ...board, lessons: [{ ...lesson, events, rooms: board.dayRooms }] }, version };
        };
    `;
} }]);
const { SchedulaDepartment } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-department.ui.tsx");
const { board, requests } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-planner.fn.ts");

test("смешанная серия доступна списком, в диаграмме свободный день получает свои варианты аудиторий", () => {
    Object.assign(board, {
        terms: [{ id: "term", name: "Осень", dateFrom: "2026-09-01", dateTo: "2026-12-31" }],
        lessons: [lesson()], instructors: [], rooms: [{ id: "lab", name: "Лаборатория", capacity: 30, opensAt: 480, closesAt: 1200 }],
        dayRooms: [{ id: "lab", gaps: [{ date: "2026-10-12", before: 10 }], blocker: "", warning: "" }],
        publishedEvents: [], occupied: [],
    });
    const render = (params: string) => renderToStaticMarkup(createElement(SchedulaDepartment, {
        departmentId: 30, departments: [30], params: new URLSearchParams("workload=term&" + params), update() {},
    }));
    const list = render("");
    assert.match(list, /Аудитория, Разные назначения по датам/);
    assert.match(list, /Преподаватель, Разные назначения по датам/);
    assert.doesNotMatch(list, /Распределение по аудиториям|Назначить по автовыбору/);
    const chart = render("view=resources&chartDate=2026-10-12");
    assert.match(chart, /class="stage-lane-resource signal green"/);
    assert.deepEqual(requests.at(-1).selectedDates, ["2026-10-12"]);
    assert.equal(requests.at(-1).lessonId, "series");
    assert.equal(requests.at(-1).omitOccupied, true);
    assert.match(render("view=resources&chartDate=2026-10-05"), /Зал закреплён отделом/);
});
