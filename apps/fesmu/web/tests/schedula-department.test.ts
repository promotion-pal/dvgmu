import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

test("department lessons keep their place until every date has both resources", async (t) => {
    const vite = await createServer({
        root: fileURLToPath(new URL("../", import.meta.url)), ssr: { noExternal: ["@fesmu/contract"] },
        optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, ws: false },
        plugins: [{ name: "department-board", enforce: "pre", transform(_, id) {
            if (id.endsWith("/schedula-planner.fn.ts")) return `
                export const lessons = [];
                const terms = [{ id: "term", name: "Весна", dateFrom: "2027-02-01", dateTo: "2027-06-30" }];
                export function usePlannerQuery(_, input) {
                    if (input) return { data: { terms, lessons, rooms: [], instructors: [], publishedEvents: [] } };
                }
            `;
        } }],
    });
    t.after(() => vite.close());
    const { SchedulaDepartment } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-department.ui.tsx");
    const { lessons } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-planner.fn.ts");
    const event = (id: string, startMinute: number) => ({
        id, subject: { name: id }, recurrence: 0, roomAllocations: [], assignedInstructors: [],
        details: { date: "2027-02-08", startMinute, durationMinutes: 90, audiences: [], type: 1, roomId: "", instructorId: "" },
    });
    const first = event("Первая", 480), second = event("Вторая", 600), third = event("Третья", 720);
    lessons.push(...[third, first, second].map(e => ({ events: [e], rooms: [], instructors: [], warnings: [] })));
    const render = () => renderToStaticMarkup(createElement(SchedulaDepartment, {
        departmentId: 30, departments: [30], params: new URLSearchParams("workload=term"), update: () => undefined,
    }));
    const order = () => Array.from(render().matchAll(/<strong>(Первая|Вторая|Третья)<\/strong>/g), m => m[1]);
    assert.deepEqual(order(), ["Первая", "Вторая", "Третья"]);
    second.details.roomId = "room";
    third.details.instructorId = "teacher";
    assert.deepEqual(order(), ["Первая", "Вторая", "Третья"]);
    second.details.instructorId = "teacher";
    assert.deepEqual(order(), ["Первая", "Третья", "Вторая"]);
    assert.match(render(), /назначены для 1 из 3 занятий/);
    const next = event("Повтор", 600);
    next.details.date = "2027-02-15";
    next.details.roomId = "room";
    lessons.find(l => l.events[0] === second).events.push(next);
    assert.deepEqual(order(), ["Первая", "Вторая", "Третья"]);
    next.details.instructorId = "teacher";
    assert.deepEqual(order(), ["Первая", "Третья", "Вторая"]);
});
