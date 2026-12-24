import test from "node:test";
import assert from "node:assert/strict";
import { remainingHallSlots, latestPublications } from "../src/widgets/overview/favorite-previews.ts";
import type { Hall } from "../src/widgets/schedule/schedule_hall/schedule_hall.schema.ts";

test("new books use creation time, not the last edit or edition year", () => {
    const books = [
        { id: "2", title: "Older", createdAt: new Date("2026-03-10"), updatedAt: new Date("2026-05-01") },
        { id: "3", title: "Newer", createdAt: new Date("2026-04-04"), updatedAt: new Date("2026-04-04") },
    ];
    assert.deepEqual(latestPublications(books).map(x => x.id), ["3", "2"]);
});

test("manuals include only published editions, newest publication first", () => {
    assert.deepEqual(latestPublications([
        { id: "1", status: "archived", title: "Archived", publishedAt: new Date("2026-05-03") },
        { id: "2", status: "draft", title: "Draft" },
        { id: "3", status: "published", title: "Newer", publishedAt: new Date("2026-04-04") },
        { id: "4", status: "published", title: "Older", publishedAt: new Date("2026-01-03") },
    ]).map(x => x.id), ["3", "4"]);
});

test("hall previews respect closures, hidden rooms, elapsed and occupied windows", () => {
    const day = "2026-12-24";
    const hours = { start: "08:00", end: "18:00" };
    const hall = (id: string, free?: typeof hours[]) => ({
        id, name: "Зал " + id, building: "Корпус", availability: {
            hours, closures: [], days: free ? { [day]: { free } } : {},
        },
    } as Hall);
    const closed = hall("3");
    closed.availability!.closures = [{ dateFrom: day, dateTo: day }] as typeof closed.availability.closures;
    const rooms = [
        hall("1", [{ start: "08:00", end: "13:10" }, { start: "15:00", end: "16:00" }]),
        hall("2"), closed, hall("4", []), { ...hall("5"), unavailable: true }, { ...hall("6"), calendarHidden: true },
    ];
    assert.deepEqual(remainingHallSlots(rooms, day, "13:10").map(x => [x.id, x.start, x.end]), [
        ["2", "13:10", "18:00"], ["1", "15:00", "16:00"],
    ]);
    assert.deepEqual(remainingHallSlots(rooms, day, "18:00"), []);
});
