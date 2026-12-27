import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { createSchedulaServer } from "./schedula-vite.ts";

test("inbox links distinguish a lesson, a day and the three Schedula queues", async () => {
    const vite = await createSchedulaServer();
    const { schedulePath } = await vite.ssrLoadModule("/src/widgets/notifications/notifications.utils.ts");
    const day = "2026-12-24";
    const calendar = "/lk/schedula?from=2026-12-24&to=2026-12-24&day=2026-12-24";
    assert.equal(schedulePath("day", day), calendar);
    assert.equal(schedulePath("lesson&2", day), calendar + "#event=lesson%262");
    assert.equal(schedulePath("requests", ""), "/lk/schedula?tab=requests");
    assert.equal(schedulePath("department-requests", ""), "/lk/schedula?tab=department-requests");
    assert.equal(schedulePath("transfers:30", ""), "/lk/schedula/planner?stage=department&tab=transfers&department=30");
    for (const id of ["legacy", "transfers:0", "transfers:30&tab=rooms"]) {
        assert.equal(schedulePath(id, ""), "/lk/schedula");
    }
});

test("a transfer notification does not switch a revoked department to the first accessible one", async () => {
    const vite = await createSchedulaServer([{ name: "transfer-access", enforce: "pre", transform(_, id) {
        if (id.endsWith("/schedula-planner.fn.ts")) return `
            export const usePlannerQuery = () => ({ data: { assignmentDepartments: [20], cycleDepartments: [] } });
        `;
    } }]);
    const { SchedulaPlanner } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-planner.ui.tsx");
    const render = (department: string) => renderToStaticMarkup(createElement(MemoryRouter, {
        initialEntries: ["/lk/schedula/planner?stage=department&tab=transfers" + department],
    }, createElement(SchedulaPlanner)));
    assert.match(render("&department=30"), /Заявки выбранной кафедры недоступны/);
    for (const available of ["&department=20", ""]) {
        assert.match(render(available), /Заявки на перенос/);
    }
});

test("the public timetable and collection form remain accessible without signing in", async () => {
    const vite = await createSchedulaServer();
    const { default: App } = await vite.ssrLoadModule("/src/App.tsx");
    const render = (path: string) => renderToStaticMarkup(
        createElement(MemoryRouter, { initialEntries: [path] }, createElement(App)),
    );
    assert.match(render("/schedule"), /Учебное расписание по специальностям/);
    const collection = render("/schedule/collect");
    assert.match(collection, /Сбор данных расписания/);
    assert.match(collection, /<form\b/);
    assert.match(collection, /Добавить запись/);
});

test("the home calendar always opens the personal schedule", async () => {
    const vite = await createSchedulaServer();
    const { DaySchedule } = await vite.ssrLoadModule("/src/widgets/overview/day-schedule.tsx");
    const html = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(DaySchedule)));
    assert.match(html, /view=mine/);
    assert.doesNotMatch(html, /view=groups|view=all/);
});

test("the home page excludes cancelled lessons from personal days and keeps them in the general calendar", async () => {
    const vite = await createSchedulaServer();
    const { dayLessons } = await vite.ssrLoadModule("/src/widgets/overview/day-lessons.ts");
    const { EventStatus } = await vite.ssrLoadModule("@fesmu/contract/schedula/enum/schedule.enum_pb");
    const date = "2026-12-24";
    const cancelled = { status: EventStatus.CANCELLED, details: { date, startMinute: 540 } };
    const published = { status: EventStatus.PUBLISHED, details: { date, startMinute: 660 } };
    const events = [published, cancelled, { ...published, details: { date: "2026-12-25" } }];
    assert.deepEqual(dayLessons(events, date, true), [published]);
    assert.deepEqual(dayLessons(events, date, false), [cancelled, published]);
});

test("only heads see the rooms link directly before the calendar in the planner header", async () => {
    const vite = await createSchedulaServer([{ name: "planner-access", enforce: "pre", transform(_, id) {
        if (id.endsWith("/schedula-planner.fn.ts")) return `
            export const access = { assignmentDepartments: [30], cycleDepartments: [], headedDepartments: [] };
            export const usePlannerQuery = () => ({ data: access });
        `;
    } }]);
    const { SchedulaPlanner } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-planner.ui.tsx");
    const { access } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-planner.fn.ts");
    const render = () => renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: ["/lk/schedula/planner?stage=department"] },
        createElement(SchedulaPlanner)));
    assert.doesNotMatch(render(), /Мои закреплённые аудитории/);
    access.headedDepartments = [30];
    const html = render();
    assert.equal(html.match(/Мои закреплённые аудитории/g)?.length, 1);
    assert.match(html, /<\/nav>.*href="[^"]*stage=department&amp;tab=rooms"[^>]*>Мои закреплённые аудитории<\/a><a [^>]*>К календарю<\/a>/);
});
