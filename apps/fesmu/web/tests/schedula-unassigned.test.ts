import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { createSchedulaServer } from "./schedula-vite.ts";

const vite = await createSchedulaServer();
const { EventStatus, EventType } = await vite.ssrLoadModule("@fesmu/contract/schedula/enum/schedule.enum_pb");
const { visibilityRows, setVisibility, visibilityChanges } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-unassigned.utils.ts");

test("overlapping visibility filters change only the selected groups and dates, including shared exams", () => {
    const a = { eventId: "exam", group: "10101", revision: 3, visible: false, course: 1, subjectName: "Анатомия", date: "2026-12-10", type: EventType.EXAM };
    const b = { ...a, group: "10102" };
    const next = { ...a, eventId: "test", date: "2026-12-17", visible: true, type: EventType.COMPUTER_CLASS_TEST };
    const other = { ...a, eventId: "other", course: 2, group: "20201", facultyName: "Другой факультет" };
    const rows = [a, b, next, other];
    const all = { faculties: [], courses: [], groups: [], search: "" };
    assert.deepEqual(visibilityRows(rows, all), rows);
    assert.deepEqual(visibilityRows(rows, { ...all, faculties: ["Лечебное дело"], groups: [a.group, other.group] }), [a, next]);
    assert.deepEqual(visibilityRows(rows, { ...all, courses: ["1"], search: "ЭКЗАМЕН" }), [a, b]);
    assert.deepEqual(visibilityRows(rows, { ...all, search: "тестирование" }), [next]);
    assert.deepEqual(visibilityRows(rows, { ...all, search: "17.12" }), [next]);
    let changes = setVisibility(new Set(), rows, true);
    changes = setVisibility(changes, visibilityRows(rows, { ...all, groups: [b.group, other.group] }), false);
    changes = setVisibility(changes, [next], false);
    assert.deepEqual(visibilityChanges(changes), [
        { eventId: "exam", group: a.group, revision: 3, visible: true },
        { eventId: "test", group: a.group, revision: 3, visible: false },
    ]);
    assert.deepEqual(visibilityChanges(setVisibility(changes, rows, false)), [
        { eventId: "test", group: a.group, revision: 3, visible: false },
    ]);
});

test("personal previews are labelled without treating ordinary drafts as visible lessons", async () => {
    const { EventCard } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-calendar-grid.ui.tsx");
    const { SchedulaEventDetails } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-event-details.ui.tsx");
    const render = (unassignedPreview: boolean) => {
        const event = {
            $typeName: "contract.schedula.entity.Event", id: "test", status: EventStatus.DRAFT, unassignedPreview,
            subject: { name: "Анатомия" }, roomAllocations: [], change: 0,
            details: { type: EventType.COMPUTER_CLASS_TEST, date: "2026-12-17", startMinute: 540, durationMinutes: 45, audiences: [{ group: "10101" }] },
        };
        return renderToStaticMarkup(createElement(MemoryRouter, null,
            createElement(EventCard, { event, to: { search: "?view=mine", hash: "event=test" } }),
            createElement(SchedulaEventDetails, { event })));
    };
    const personal = render(true);
    assert.match(personal, /view=mine#event=test.*Анатомия/);
    assert.equal(personal.match(/Без назначения/g)?.length, 2);
    assert.doesNotMatch(personal, /Черновик/);
    assert.equal(render(false).match(/Черновик/g)?.length, 2);
});
