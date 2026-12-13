import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createSchedulaServer } from "./schedula-vite.ts";

const vite = await createSchedulaServer([{ name: "department-board", enforce: "pre", transform(_, id) {
    if (id.endsWith("/schedula-planner.fn.ts")) return `
        export const board = {};
        export const usePlannerQuery = (_, input, version) => input && { data: board, version };
    `;
} }]);
const { SchedulaDepartment } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-department.ui.tsx");
const { board } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-planner.fn.ts");

function render(params: string) {
    return renderToStaticMarkup(createElement(SchedulaDepartment, {
        departmentId: 30, departments: [30], params: new URLSearchParams(params), update() {},
    }));
}

test("department lessons keep their place until every date has both resources", () => {
    const terms = [{ id: "term", name: "Весна", dateFrom: "2027-02-01", dateTo: "2027-06-30" }];
    const event = (id: string, startMinute: number) => ({
        id, subject: { name: id }, recurrence: 0, roomAllocations: [], assignedInstructors: [],
        details: { date: "2027-02-08", startMinute, durationMinutes: 90, audiences: [], type: 1, roomId: "", instructorId: "" },
    });
    const first = event("Первая", 480), second = event("Вторая", 600), third = event("Третья", 720);
    const lessons = [third, first, second].map(e => ({ events: [e], rooms: [], instructors: [], warnings: [] }));
    Object.assign(board, { terms, lessons, rooms: [], instructors: [], publishedEvents: [], occupied: [] });
    const order = () => Array.from(render("workload=term").matchAll(/<strong>(Первая|Вторая|Третья)<\/strong>/g), m => m[1]);
    assert.deepEqual(order(), ["Первая", "Вторая", "Третья"]);
    second.details.roomId = "room";
    third.details.instructorId = "teacher";
    assert.deepEqual(order(), ["Первая", "Вторая", "Третья"]);
    second.details.instructorId = "teacher";
    assert.deepEqual(order(), ["Первая", "Третья", "Вторая"]);
    assert.match(render("workload=term"), /назначены для 1 из 3 занятий/);
    const next = event("Повтор", 600);
    next.details.date = "2027-02-15";
    next.details.roomId = "room";
    lessons.find(l => l.events[0] === second).events.push(next);
    assert.deepEqual(order(), ["Первая", "Вторая", "Третья"]);
    next.details.instructorId = "teacher";
    assert.deepEqual(order(), ["Первая", "Третья", "Вторая"]);
});

test("department resource filter keeps confirmable and assigned options", async () => {
    const { availableDepartmentResources } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-planner.utils.ts");
    const free = { id: "free", blocker: "", warning: "" };
    const confirmable = { id: "shared", blocker: "", warning: "Совмещение в 1 из 2 дат" };
    const booked = { id: "booked", blocker: "2026-12-16 · бронь", warning: "Занята в 1 из 2 дат" };
    const assigned = { id: "assigned", blocker: "2026-12-16 · недостаточный перерыв", warning: "" };

    assert.deepEqual(availableDepartmentResources([free, booked, confirmable, assigned], [assigned.id]), [free, confirmable, assigned]);
    assert.deepEqual(availableDepartmentResources([booked, assigned], []), []);
});

test("the department chart orders rooms and instructors by the selected lesson's signal", () => {
    const date = "2026-12-09";
    const term = { id: "term", name: "Осенний семестр", dateFrom: "2026-09-01", dateTo: "2026-12-31" };
    const options = [
        { id: "busy", blocker: "Занят", gaps: [] },
        { id: "gap", gaps: [{ date, before: 30 }] },
        { id: "free", gaps: [{ date, before: 10 }] },
        { id: "also-free", gaps: [{ date, after: 10 }] },
        { id: "warning", warning: "Совмещение", gaps: [] },
    ].map(option => ({ blocker: "", warning: "", ...option }));
    const catalog = (prefix: string) => options.map(({ id }) => ({ id, name: `${prefix} ${id}`, opensAt: 510, closesAt: 1335 }));
    const sites = new Map([["free", "Корпус №2"], ["also-free", "Корпус №3"]]);
    const rooms = catalog("Аудитория").map(room => {
        const building = sites.get(room.id);
        return building ? { ...room, name: "Аудитория №201", roomNumber: "201", site: { name: building } } : room;
    });
    const interval = { date, start: 540, duration: 45, roomIds: [], instructorIds: [], audiences: [] };
    Object.assign(board, {
        terms: [term], rooms, instructors: catalog("Преподаватель"), publishedEvents: [],
        occupied: [
            { ...interval, title: "Общая пара", roomIds: ["free", "also-free"], instructorIds: ["free"] },
            { ...interval, title: "Бронь", roomId: "busy" },
            { ...interval, title: "Другая дата", roomId: "busy", date: "2026-12-10" },
        ],
        lessons: [{ rooms: options, instructors: options, warnings: [], events: [{
            id: "lesson", subject: { name: "Биология" }, roomAllocations: [], assignedInstructors: [],
            details: { date, startMinute: 600, durationMinutes: 90, audiences: [] },
        }] }],
    });
    const html = render("view=resources");
    assert.equal(html.match(/title="Общая пара/g)?.length, 3);
    assert.equal(html.match(/title="Бронь/g)?.length, 1);
    assert.doesNotMatch(html, /Другая дата/);
    const rows = [...html.matchAll(/class="stage-lane-resource signal (\w+)"[^>]*>.*?<strong>(.*?)<\/strong>/gs)]
        .map(([, tone, name]) => [tone, name]);

    assert.deepEqual(rows, [
        ["green", "Преподаватель free"], ["green", "Преподаватель also-free"],
        ["yellow", "Преподаватель gap"], ["yellow", "Преподаватель warning"], ["red", "Преподаватель busy"],
        ["green", "Корпус №2 · ауд. 201"], ["green", "Корпус №3 · ауд. 201"],
        ["yellow", "Корпус не указан · Аудитория gap"], ["yellow", "Корпус не указан · Аудитория warning"],
        ["red", "Корпус не указан · Аудитория busy"],
    ]);
});
