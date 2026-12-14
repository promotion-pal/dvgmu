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
