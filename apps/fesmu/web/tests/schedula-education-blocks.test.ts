import assert from "node:assert/strict";
import test from "node:test";
import { create } from "@bufbuild/protobuf";
import type * as entities from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import type * as enums from "@fesmu/contract/schedula/enum/schedule.enum_pb";
import type * as service from "@fesmu/contract/schedula/service/schedula.service_pb";
import type * as blocks from "../src/widgets/schedula/schedula-education-blocks.utils.ts";
import { createSchedulaServer } from "./schedula-vite.ts";

const vite = await createSchedulaServer();
const { EventSchema } = await vite.ssrLoadModule("@fesmu/contract/schedula/entity/schedule.entity_pb") as typeof entities;
const { EventType, EventStatus, Recurrence } = await vite.ssrLoadModule("@fesmu/contract/schedula/enum/schedule.enum_pb") as typeof enums;
const { EventWorkloadSchema, WorkloadItemSchema } = await vite.ssrLoadModule("@fesmu/contract/schedula/service/schedula.service_pb") as typeof service;
const { groupBlocks, lectureHallSelection, seriesDates, workloadCandidates, matchedWorkload, workloadTypeFilter } =
    await vite.ssrLoadModule("/src/widgets/schedula/schedula-education-blocks.utils.ts") as typeof blocks;

const lesson = (date: string, seriesId = "", groups = ["20203"]) => create(EventSchema, {
    id: seriesId + date, seriesId, departmentId: 30, status: EventStatus.DRAFT,
    recurrence: seriesId ? Recurrence.WEEKLY : Recurrence.UNSPECIFIED,
    details: { date, subjectId: "bio", type: EventType.LAB, startMinute: 480, durationMinutes: 145,
        audiences: groups.map(group => ({ group, course: 2 })) },
});

test("one visible class retains its ordered series, dates, and actual groups for actions", () => {
    const first = lesson("2026-09-02", "a");
    const second = lesson("2026-09-16", "a");
    const third = lesson("2026-10-07", "b", ["20212", "20203"]);
    const single = lesson("2026-10-21");
    first.recurrence = second.recurrence = Recurrence.ODD;
    third.recurrence = Recurrence.EVEN;
    const events = [single, second, third, first];
    const lanes = groupBlocks(events, ["20203"]);
    assert.equal(lanes.length, 1);
    assert.equal(lanes[0].length, 1);
    const block = lanes[0][0];
    assert.deepEqual(block.series, [[first, second], [third], [single]]);
    assert.equal(block.dates.size, 4);
    assert.match(seriesDates(block.series[0]), /2 сентября.*16 сентября.*2$/);
    assert.match(seriesDates(block.series[2]), /21 октября$/);
    assert.equal(groupBlocks(events, ["20203", "20212"]).length, 2);
});

test("a conflicting date keeps the entire second series separate", () => {
    const a = lesson("2026-09-02", "a"), b = lesson("2026-09-09", "a");
    const c = lesson("2026-09-09", "b"), d = lesson("2026-09-16", "b");
    const lanes = groupBlocks([a, b, c, d], ["20203"]);
    assert.deepEqual(lanes.map(lane => lane[0].series), [[[a, b]], [[c, d]]]);
});

test("visible subgroup, subject, department, type, status, time and cycles stay distinct", () => {
    const first = lesson("2026-09-02", "a");
    const second = lesson("2026-10-07", "b");
    for (const change of [{ subjectId: "other" }, { type: EventType.CLASS }, { durationMinutes: 100 }, { startMinute: 500 }]) {
        assert.equal(groupBlocks([first, { ...second, details: { ...second.details!, ...change } }], ["20203"]).length, 2);
    }
    for (const change of [{ departmentId: 31 }, { status: EventStatus.PUBLISHED }, { cycleId: "cycle" }]) {
        assert.equal(groupBlocks([first, { ...second, ...change }], ["20203"]).length, 2);
    }
    for (const type of [EventType.CYCLE, EventType.CLINICAL_CYCLE]) {
        assert.equal(groupBlocks([first, second].map(e => ({ ...e, details: { ...e.details!, type } })), ["20203"]).length, 2);
    }
    second.details!.audiences[0].subgroup = "1";
    assert.equal(groupBlocks([first, second], ["20203"]).length, 2);
});

test("highlight checks one event per series and includes charges from later series", () => {
    const a = lesson("2026-09-02", "a"), b = lesson("2026-09-09", "a"), c = lesson("2026-10-07", "b");
    const block = groupBlocks([a, b, c], ["20203"])[0][0];
    const selected = ["first", "second"].map(id => create(WorkloadItemSchema, {
        id, subjectId: "bio", type: EventType.LAB, draftHours: 3, audiences: [{ group: "20203" }],
    }));
    assert.deepEqual(workloadCandidates(block, selected), [a.id, c.id]);
    const later = create(EventWorkloadSchema, { items: [selected[1]] });
    assert.deepEqual(matchedWorkload(selected, [undefined, later]), [selected[1]]);
    assert.deepEqual(matchedWorkload(selected, [create(EventWorkloadSchema, { item: selected[0] }), later]), selected);
});

test("workload type filter keeps all lecture groups, including completed workload", () => {
    const rows = [EventType.LAB, EventType.LECTURE, EventType.LECTURE].map((type, i) => create(WorkloadItemSchema, {
        id: String(i), subjectId: "bio", type, plannedHours: 2, draftHours: i === 1 ? 2 : 0,
    }));
    const filtered = workloadTypeFilter(rows, String(EventType.LECTURE));
    assert.deepEqual(filtered.options, [
        { value: String(EventType.LECTURE), label: "Лекция" },
        { value: String(EventType.LAB), label: "Лабораторное занятие" },
    ]);
    assert.deepEqual(filtered.rows, rows.slice(1));
    assert.deepEqual(workloadTypeFilter(rows).rows, rows);
});

test("hall assignment offers only scheduled department lecture drafts", () => {
    const event = lesson("2026-09-02");
    assert.equal(lectureHallSelection([event]), undefined);
    event.details!.type = EventType.LECTURE;
    assert.deepEqual(lectureHallSelection([event])?.members, [{ id: event.id, revision: event.revision }]);
    for (const change of [{ status: EventStatus.PUBLISHED }, { departmentId: 0 }, { cycleId: "cycle" },
        { details: { ...event.details!, startMinute: undefined } }]) {
        assert.equal(lectureHallSelection([{ ...event, ...change }]), undefined);
    }
});

test("hall assignment defaults to unassigned visible dates and warns before explicit replacement", () => {
    const series = ["02", "09", "16", "23"].map((day, i) => {
        const event = lesson("2026-09-" + day, "a");
        event.details!.type = EventType.LECTURE;
        event.revision = i + 2;
        return event;
    });
    const [empty, room, split, hall] = series;
    room.details!.roomId = "room";
    split.roomAllocations = create(EventSchema, { roomAllocations: [{ room: { id: "split" }, seats: 8 }] }).roomAllocations;
    hall.lectureHallAssigned = true;
    const ref = ({ id, revision }: entities.Event) => ({ id, revision });
    assert.deepEqual(lectureHallSelection(series), { members: [ref(empty)], replacesRoom: false });
    assert.deepEqual(lectureHallSelection(series, []), { members: [], replacesRoom: false });
    for (const event of [room, split, hall]) {
        assert.deepEqual(lectureHallSelection(series, [event.id, "other"]), { members: [ref(event)], replacesRoom: true });
    }
});
