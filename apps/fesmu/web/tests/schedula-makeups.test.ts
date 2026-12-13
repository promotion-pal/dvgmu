import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { createServer } from "vite";

test("department makeup preview uses the selected semester week, duration and instructor, and lists conflicts before saving", async t => {
    const board = {
        terms: [{ id: "term", name: "Осенний семестр", dateFrom: "2026-09-01", dateTo: "2026-12-31" }],
        instructors: [{ id: "teacher", name: "Преподаватель" }],
        rooms: [{ id: "room", name: "Аудитория №201" }],
        lessons: [], publishedEvents: [], academicDurations: [45, 100, 145, 185, 255],
        makeups: [{
            id: "assigned", revision: 1, instructorName: "Преподаватель",
            details: { instructorId: "teacher", date: "2026-10-26", startMinute: 510, durationMinutes: 45 },
        }],
    };
    const preview = {
        groups: ["101", "102"], durationMinutes: 100, confirmation: "verified",
        days: [
            { date: "2026-11-02", week: 10, busyGroups: [] },
            { date: "2026-11-16", week: 12, busyGroups: ["102"] },
            { date: "2026-11-30", week: 14, busyGroups: ["101", "102"] },
            { date: "2026-12-14", week: 16, busyGroups: [], blocker: "Аудитория занята" },
        ],
    };
    const grid = {
        groups: preview.groups, durationMinutes: 100,
        days: [
            { date: "2026-11-02", startMinute: 510, busyGroups: [] },
            { date: "2026-11-02", startMinute: 620, busyGroups: ["102"] },
            { date: "2026-11-03", startMinute: 510, busyGroups: ["101", "102"] },
            { date: "2026-11-03", startMinute: 620, busyGroups: [], blocker: "Преподаватель занят" },
        ],
    };
    const vite = await createServer({
        root: fileURLToPath(new URL("../", import.meta.url)), ssr: { noExternal: ["@fesmu/contract"] },
        server: { middlewareMode: true, ws: false }, optimizeDeps: { noDiscovery: true },
        plugins: [{ name: "department-makeups", enforce: "pre", transform(_, id) {
            if (id.endsWith("/schedula.fn.ts")) return "export const usePlanningDesktop = () => true;";
            if (id.endsWith("/schedula-planner.fn.ts")) return `
                import { schedulaClient } from "./schedula.api";
                export const usePlannerQuery = (method, request, version) => {
                    if (!request) return;
                    if (method === schedulaClient.scheduleFetch) return { data: { assignmentDepartments: [30], cycleDepartments: [] } };
                    if (method === schedulaClient.departmentBoardFetch && (request.termsOnly || request.makeupsOnly))
                        return { version, data: ${JSON.stringify(board)} };
                    if (method === schedulaClient.departmentMakeup && request.startWeek === 10 && request.gridWeek === 10 &&
                        request.gridStarts.join(",") === "510,620,730,840,950,1060,1170" && !request.weekday && !request.startMinute &&
                        request.recurrence === 3 && request.hours === 2 && request.departmentId === 30 && request.termId === "term" &&
                        request.instructorId === "teacher" && request.roomId === "room")
                        return { version, data: ${JSON.stringify(grid)} };
                    if (method === schedulaClient.departmentMakeup && request.startWeek === 10 && request.gridWeek === 12 &&
                        request.gridStarts.includes(555) && !request.weekday && !request.startMinute)
                        return { version, data: {groups:["101"],durationMinutes:100,days:[{date:"2026-11-16",startMinute:555,busyGroups:[]}] } };
                    if (method === schedulaClient.departmentMakeup && request.startWeek === 10 && request.weekday === 1 &&
                        request.recurrence === 3 && request.startMinute === 620 && request.hours === 2 &&
                        request.departmentId === 30 && request.termId === "term" && request.instructorId === "teacher" && request.roomId === "room")
                        return { version, data: ${JSON.stringify(preview)} };
                    throw new Error("Unexpected request " + JSON.stringify(request));
                };
            `;
        } }],
    });
    t.after(() => vite.close());
    const { SchedulaPlanner } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-planner.ui.tsx");
    const render = (options = "") => renderToStaticMarkup(createElement(MemoryRouter, {
        initialEntries: ["/lk/schedula/planner?stage=department&tab=makeups&view=resources&makeupTeacher=teacher&makeupRoom=room&makeupWeeks=3" + options],
    }, createElement(SchedulaPlanner)));
    assert.doesNotMatch(render("&makeupHours=2&makeupStart=620"), /Назначить отработки/);
    assert.doesNotMatch(render("&makeupWeek=10&makeupHours=2&makeupStart=1240"), /Назначить отработки/);
    const gridOnly = render("&makeupWeek=10&makeupHours=2&makeupGridWeek=11");
    assert.match(gridOnly, /Неделя 10 · 02.11–08.11/);
    assert.match(gridOnly, /Время<.*?пн, 2 ноя.*?вт, 3 ноя/);
    assert.match(gridOnly, /signal green.*?пн, 2 ноя.*?08:30–10:10.*?Группы без пар · 2 из 2/);
    assert.match(gridOnly, /signal yellow.*?пн, 2 ноя.*?10:20–12:00.*?Группы без пар · 1 из 2.*?Заняты на паре · 102/);
    assert.match(gridOnly, /signal red.*?вт, 3 ноя.*?08:30–10:10.*?Группы без пар · 0 из 2.*?Заняты на паре · 101, 102/);
    assert.match(gridOnly, /Преподаватель занят[^>]*disabled/);
    assert.doesNotMatch(gridOnly, /Назначить отработки/);
    const custom = render("&makeupWeek=10&makeupHours=2&makeupStart=555&makeupGridWeek=12");
    assert.match(custom, /Неделя 12.*?пн, 16 ноя.*?09:15–10:55.*?Повтор с 10-й недели/);
    assert.doesNotMatch(custom, /Назначить отработки/);
    const html = render("&makeupWeek=10&makeupHours=2&makeupDay=1&makeupStart=620");
    assert.match(html, /aria-current="page"[^>]+>Отработки<\/a>/);
    assert.match(html, /10 · 02.11–08.11/);
    assert.match(html, /10:20–12:00/);
    assert.match(html, /aria-pressed="true"/);
    assert.match(html, /Даты серии.*?пн, 16 ноя.*?Заняты на паре · 102/);
    assert.match(html, /Даты серии.*?пн, 30 ноя.*?Заняты на паре · 101, 102/);
    assert.match(html, /Пропуск.*?Аудитория занята.*?Даты для назначения · 3 из 4.*?Назначить отработки/);
    assert.match(html, /Отменить отработку · пн, 26 окт.*?08:30–09:15 · Преподаватель/);
});
