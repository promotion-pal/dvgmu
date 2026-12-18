import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { grid } from "./schedula-grid.mjs";
import { subjects } from "./schedula-plx.mjs";

const types = [null, "EVENT_TYPE_LECTURE", "EVENT_TYPE_CLASS", "EVENT_TYPE_LAB"];
const key = (subject, type, group) => [subject, type, group].join("/");

export function seriesFor(items) {
    const rows = new Map(items.map(item => [
        key(item.subjectId, item.type, Number(item.audiences[0].group) - 10100), item,
    ]));
    const series = new Map();
    const counts = new Map();
    for (const { subject, type, groups, start, date, hours } of grid) {
        const { id, departmentId } = subjects.find(s => s.name === subject);
        const weekday = new Date(date).getUTCDay();
        const code = [id, type, groups, start, weekday].join("/");
        if (!series.has(code)) {
            const workloads = groups.map(group => rows.get(key(id, types[type], group)));
            series.set(code, { workloads, departmentId, start, weekday, dates: [], lecture: type === 1 });
        }
        const lesson = series.get(code);
        lesson.dates.push(date);
        for (const item of lesson.workloads) {
            assert.equal(item.hoursPerClass, hours, code);
            counts.set(item.id, (counts.get(item.id) ?? 0) + hours);
        }
    }
    for (const item of items) assert.equal(counts.get(item.id), item.plannedHours, item.disciplineId);
    return [...series.values()];
}

async function place(rpc, { workloads: [item, ...others], dates, start, weekday, departmentId }) {
    const day = {
        workloadId: item.id, revision: item.revision, departmentId, date: dates[0],
        additionalWorkloads: others.map(({ id, revision }) => ({ id, revision })),
        repeat: { dateTo: dates.at(-1), weekday, recurrence: "RECURRENCE_WEEKLY" },
    };
    const { eventIds } = await rpc("WorkloadPlace", { day, startMinute: start, selectedDates: dates, requestId: randomUUID() });
    assert.equal(eventIds.length, dates.length);
    return eventIds;
}

export function allocate(series, instructors, rooms) {
    const busy = new Map();
    for (const lesson of series.sort((a, b) => a.start - b.start || b.dates.length - a.dates.length)) {
        const { departmentId, dates, start, lecture, workloads } = lesson;
        const prefix = "test-d" + departmentId + "-";
        const available = rooms.filter(r => r.id.startsWith(prefix) && r.id.endsWith("-hall") === lecture);
        for (const [field, options] of [["roomId", available], ["instructorId", instructors]]) {
            const id = options.map(o => o.id).sort().find(id => dates.every(d => (busy.get(id + d) ?? 0) <= start));
            assert.ok(id, field + " " + departmentId + " " + dates[0] + " " + start);
            lesson[field] = id;
            for (const d of dates) busy.set(id + d, start + workloads[0].durationMinutes + 10);
        }
    }
}

export async function seedFirstStream(rpc, loginChair, items, termId) {
    const target = i => i.coursePlanId === "ld-1-1" && Number(i.audiences[0].group) <= 10110 && types.includes(i.type);
    const rows = items.filter(target);
    const series = seriesFor(rows);
    if (rows.every(i => i.publishedHours === i.plannedHours)) return;
    assert.ok(rows.every(i => !i.publishedHours && !i.draftHours), "Первый поток уже частично размещён");
    for (const [id, lessons] of Object.entries(Object.groupBy(series, l => l.departmentId))) {
        const chair = await loginChair(Number(id));
        const board = { departmentId: Number(id), termId, minBreak: 10, omitOccupied: true };
        const { instructors, rooms } = await chair("DepartmentBoardFetch", board);
        allocate(lessons, instructors, rooms);
        for (const lesson of lessons) {
            const ids = await place(rpc, lesson);
            const members = ids.map(id => ({ id, revision: 1 }));
            for (const field of ["roomId", "instructorId"]) {
                const result = await chair("DepartmentAssign", { board, members, [field]: lesson[field] });
                assert.ok(!result.blocker && !result.warnings?.length, JSON.stringify(result));
                for (const member of members) member.revision++;
            }
            const result = await rpc("EventPublish", { ...members[0], series: ids.length > 1 });
            assert.equal(result.events?.length, ids.length, JSON.stringify(result.issues));
        }
    }
    const saved = await rpc("WorkloadFetch", { termId });
    const published = saved.items.filter(target);
    assert.equal(published.length, rows.length);
    for (const item of published) assert.equal(item.publishedHours, item.plannedHours, item.id);
}
