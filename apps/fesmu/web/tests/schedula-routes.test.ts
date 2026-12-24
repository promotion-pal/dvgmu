import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { createSchedulaServer } from "./schedula-vite.ts";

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
