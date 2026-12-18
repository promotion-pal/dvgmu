import assert from "node:assert/strict";
import test from "node:test";
import { people } from "./people.mjs";
import { holidays, semesters, subjects } from "./schedula-plx.mjs";
import { seedFirstStream } from "./schedula-first.mjs";

test("осенний поток 10101–10110 полностью опубликован без пересечений", async () => {
    const plan = semesters.find(s => s.course === 1 && s.semester === 1);
    const items = plan.disciplines.flatMap(d => Array.from({ length: 20 }, (_, i) => ({
        ...d, coursePlanId: "ld-1-1", disciplineId: d.id, revision: 1, id: d.id + "/" + i,
        departmentId: subjects.find(s => s.id === d.subjectId).departmentId,
        audiences: [{ group: String(10101 + i) }], durationMinutes: [0, 45, 100, 145, 185][d.hoursPerClass],
    })));
    const users = people();
    const events = new Map();
    const busy = new Map();
    const counts = new Map();
    const chair = department => async (method, body) => {
        if (method === "DepartmentBoardFetch") {
            const count = department === 35 ? 10 : department === 41 ? 6 : 5;
            return {
                rooms: Array.from({ length: count + 1 }, (_, i) => ({ id: "test-d" + department + "-" + (i || "hall") })),
                instructors: users.filter(u => u.department === department && u.roles.includes(3)).map(u => ({ id: u.uuid })),
            };
        }
        assert.equal(method, "DepartmentAssign");
        for (const { id, revision } of body.members) {
            const event = events.get(id);
            assert.equal(event.rows[0].departmentId, department);
            assert.equal(event.revision++, revision);
            if (body.roomId) event.room = body.roomId;
            if (body.instructorId) event.teacher = body.instructorId;
        }
        return {};
    };
    const rpc = async (method, body) => {
        if (method === "WorkloadFetch") return { items };
        if (method === "WorkloadPlace") {
            const { day, startMinute, selectedDates, requestId } = body;
            const rows = [day.workloadId, ...day.additionalWorkloads.map(w => w.id)].map(id => items.find(i => i.id === id));
            assert.equal(rows.length, rows[0].type === "EVENT_TYPE_LECTURE" ? 10 : 1);
            const eventIds = selectedDates.map(date => requestId + date);
            selectedDates.forEach((date, index) => {
                assert.equal(new Date(date).getUTCDay(), day.repeat.weekday);
                assert.ok(date >= "2026-09-01" && date <= "2026-12-24" && !holidays.includes(date));
                events.set(eventIds[index], { rows, date, startMinute, eventIds, revision: 1 });
            });
            return { eventIds };
        }
        assert.equal(method, "EventPublish");
        const { eventIds, revision } = events.get(body.id);
        assert.equal(body.revision, revision);
        assert.equal(body.series, eventIds.length > 1);
        for (const id of eventIds) {
            const { room, teacher, rows, date, startMinute } = events.get(id);
            assert.ok(room && teacher);
            const groups = rows.map(r => r.audiences[0].group);
            for (const row of rows) row.publishedHours = (row.publishedHours ?? 0) + row.hoursPerClass;
            for (const group of groups) counts.set(group, (counts.get(group) ?? 0) + 1);
            for (const resource of [room, teacher, ...groups]) {
                const key = date + "/" + resource;
                const slots = busy.get(key) ?? [];
                const end = startMinute + rows[0].durationMinutes;
                assert.ok(slots.every(s => end + 10 <= s.start || s.end + 10 <= startMinute), key);
                slots.push({ start: startMinute, end });
                busy.set(key, slots);
            }
        }
        return { events: eventIds };
    };
    await seedFirstStream(rpc, chair, items, "ld-2026");
    await seedFirstStream(rpc, chair, items, "ld-2026");
    assert.equal(events.size, 1864);
    assert.equal(counts.size, 10);
    for (let group = 10101; group <= 10110; group++) {
        const rows = items.filter(i => i.audiences[0].group === String(group));
        assert.equal(counts.get(String(group)), 244);
        assert.equal(rows.reduce((sum, i) => sum + (i.publishedHours ?? 0), 0), 593);
    }
    assert.ok([...events.values()].some(e => e.date === "2026-12-17" && e.rows[0].subjectId === "anatomy" && e.rows.length === 10));
});
