import assert from "node:assert/strict";
import test from "node:test";
import { createSchedulaServer } from "./schedula-vite.ts";

test("personal home preview uses campus dates, published intervals and the actual moved slot", async () => {
    const vite = await createSchedulaServer();
    const { lessonTime, lessonPreview } = await vite.ssrLoadModule("/src/widgets/overview/day-lessons.ts");
    const { EventStatus, ChangeType } = await vite.ssrLoadModule("@fesmu/contract/schedula/enum/schedule.enum_pb");
    const date = "2026-12-24";
    const details = { date, startMinute: 510, durationMinutes: 100 };
    const lesson = { status: EventStatus.PUBLISHED, details };
    const at = (utc: string) => lessonTime(Date.parse(utc));
    const start = at("2026-12-23T22:30:00Z");
    assert.deepEqual(start, { date, minute: 510 });
    assert.deepEqual(at("2026-12-24T14:00:00Z"), { date: "2026-12-25", minute: 0 });
    for (const [utc, active] of [
        ["2026-12-23T22:29:59.999Z", false],
        ["2026-12-23T22:30:00Z", true],
        ["2026-12-24T00:09:59.999Z", true],
        ["2026-12-24T00:10:00Z", false],
        ["2026-12-24T22:30:00Z", false],
    ] as const) {
        assert.deepEqual(lessonPreview([lesson], at(utc)).current, active ? [lesson] : []);
    }
    const moved = { ...lesson, change: ChangeType.MOVE, details: { ...details, startMinute: 640 } };
    const events = [
        ...[EventStatus.DRAFT, EventStatus.TRANSFER, EventStatus.CANCELLED].map(status => ({ ...lesson, status })),
        { ...lesson, change: ChangeType.CANCEL },
        { ...lesson, details: { ...details, startMinute: undefined } },
        { ...lesson, details: { ...details, durationMinutes: 0 } },
        moved,
    ];
    assert.deepEqual(lessonPreview(events, start).current, []);
    const preview = { ...lesson, status: EventStatus.DRAFT, unassignedPreview: true };
    assert.deepEqual(lessonPreview([...events, preview], start).current, [preview]);
    assert.deepEqual(lessonPreview(events, { date, minute: 640 }).current, [moved]);
});

test("home keeps three rows, prioritizing simultaneous lessons even beyond the first three", async () => {
    const vite = await createSchedulaServer();
    const { lessonPreview } = await vite.ssrLoadModule("/src/widgets/overview/day-lessons.ts");
    const { EventStatus } = await vite.ssrLoadModule("@fesmu/contract/schedula/enum/schedule.enum_pb");
    const date = "2026-12-24";
    const events = [480, 540, 600, 660, 720, 780].map(startMinute => ({
        status: EventStatus.PUBLISHED, details: { date, startMinute, durationMinutes: 50 },
    }));
    const preview = (minute: number) => lessonPreview(events, { date, minute });
    assert.deepEqual(preview(715), { visible: events.slice(0, 3), current: [] });
    assert.deepEqual(preview(720), { visible: events.slice(2, 5), current: [events[4]] });
    events[0].details.durationMinutes = 300;
    assert.deepEqual(preview(720), { visible: [events[0], events[3], events[4]], current: [events[0], events[4]] });
});
