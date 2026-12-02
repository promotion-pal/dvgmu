import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

test("Schedula uses 16 subject borders consistently across public and private events", async () => {
    const vite = await createServer({
        root: fileURLToPath(new URL("../", import.meta.url)),
        configFile: false,
        optimizeDeps: { noDiscovery: true },
        server: { middlewareMode: true, ws: false },
    });
    try {
        const { eventSubjectBorder } = await vite.ssrLoadModule("/src/widgets/schedula/schedula.utils.ts");
        const lecture = { $typeName: "contract.schedula.entity.PublicEvent", type: 1, subject: { id: "anatomy", name: "Анатомия" } };
        const practice = { $typeName: "contract.schedula.entity.Event", details: { type: 2, subjectId: "anatomy" } };
        const border = eventSubjectBorder(lecture);
        assert.equal(border, "border-yellow-700 dark:border-yellow-500");
        assert.equal(eventSubjectBorder(practice), border);
        assert.equal(eventSubjectBorder({ ...practice, subject: { id: "anatomy", name: "Анатомия человека" } }), border);
        assert.equal(eventSubjectBorder({ ...lecture, subject: { id: "biochemistry", name: "Биохимия" } }), "border-teal-600 dark:border-teal-500");
        assert.equal(eventSubjectBorder({ ...lecture, subject: undefined }), undefined);

        const borders = Array.from({ length: 256 }, (_, index) => {
            const subject = { ...lecture.subject, id: `subject-${index}` };
            return eventSubjectBorder({ ...lecture, subject }).split(" ");
        });
        assert.equal(new Set(borders.map(([light]) => light)).size, 16);
        assert.equal(new Set(borders.map(([light, dark]) => dark?.replace("dark:", "") ?? light)).size, 16);
    } finally {
        await vite.close();
    }
});

test("Schedula resolves valid week dates and copies only public calendar filters", async () => {
    const vite = await createServer({
        root: fileURLToPath(new URL("../", import.meta.url)),
        configFile: false,
        optimizeDeps: { noDiscovery: true },
        server: { middlewareMode: true, ws: false },
    });
    try {
        const { scheduleDate, scheduleWeek, skipSunday, scheduleDayInRange, publicScheduleParams, mobileCalendarRange } = await vite.ssrLoadModule("/src/widgets/schedula/schedula.utils.ts");
        assert.equal(scheduleDate("2026-02-29"), undefined);
        assert.equal(scheduleDate("2028-02-29"), "2028-02-29");
        assert.equal(scheduleDate("0000-01-01"), undefined);
        assert.deepEqual(scheduleWeek("2027-01-03"), { from: "2026-12-28", to: "2027-01-02" });
        assert.equal(skipSunday("2027-01-03"), "2027-01-04");
        assert.equal(skipSunday("2027-01-03", -1), "2027-01-02");
        assert.equal(skipSunday("2027-01-02"), "2027-01-02");
        assert.equal(scheduleDayInRange("2027-01-03", "2027-01-03", "2027-01-09"), "2027-01-04");
        assert.equal(scheduleDayInRange("2027-01-03", "2027-01-01", "2027-01-03"), "2027-01-02");
        assert.equal(scheduleDayInRange("2027-01-03", "2027-01-03", "2027-01-03"), "");

        assert.deepEqual(mobileCalendarRange("2027-01-03"), { dateFrom: "2027-01-04", dateTo: "2027-01-09" });
        assert.deepEqual(mobileCalendarRange("2027-01-03", "2026-12-30", "2026-12-30"), { dateFrom: "2026-12-28", dateTo: "2027-01-02" });
        assert.deepEqual(mobileCalendarRange("2027-01-03", "2026-12-01", "2026-12-31"), { dateFrom: "2026-12-01", dateTo: "2026-12-31" });
        const params = publicScheduleParams(
            "?from=2026-01-01&group=401&subject=anatomy&type=1&layout=list&teacher=private&subgroup=2&sources=1,2&view=mine&back=private&x=unknown",
            "2026-12-28",
            "2027-01-03",
        );
        assert.deepEqual(Object.fromEntries(params), {
            from: "2026-12-28", to: "2027-01-03", group: "401", subject: "anatomy", type: "1", layout: "list",
        });
    } finally {
        await vite.close();
    }
});

test("reloading Schedula resets the period and display mode while keeping calendar filters", async () => {
    const vite = await createServer({
        root: fileURLToPath(new URL("../", import.meta.url)),
        configFile: false,
        optimizeDeps: { noDiscovery: true },
        server: { middlewareMode: true, ws: false },
    });
    try {
        const { schedulaReloadUrl } = await vite.ssrLoadModule("/src/widgets/schedula/schedula.utils.ts");
        const origin = "https://portal.example";
        const query = "?group=401&from=2026-11-23&to=2026-11-28&day=2026-11-25&layout=list#event=lesson";
        assert.equal(schedulaReloadUrl(`${origin}/schedula${query}`, "reload"), `${origin}/schedula?group=401`);
        assert.equal(schedulaReloadUrl(`${origin}/lk/schedula/?view=groups&${query.slice(1)}`, "reload"),
            `${origin}/lk/schedula/?view=groups&group=401`);
        assert.equal(schedulaReloadUrl(`${origin}/schedula${query}`, "navigate"), undefined);
        assert.equal(schedulaReloadUrl(`${origin}/schedula${query}`, "back_forward"), undefined);
        assert.equal(schedulaReloadUrl(`${origin}/schedula?group=401#calendar`, "reload"), undefined);
        assert.equal(schedulaReloadUrl(`${origin}/lk/schedula/workload${query}`, "reload"), undefined);
        assert.equal(schedulaReloadUrl(`${origin}/lk/schedula?workload=term&${query.slice(1)}`, "reload"), undefined);
    } finally {
        await vite.close();
    }
});

test("returning from a course restores the complete grid selection, including after reload", async () => {
    const vite = await createServer({
        root: fileURLToPath(new URL("../", import.meta.url)),
        configFile: false,
        optimizeDeps: { noDiscovery: true },
        server: { middlewareMode: true, ws: false },
    });
    try {
        const { calendarViewParams } = await vite.ssrLoadModule("/src/widgets/schedula/schedula.utils.ts");
        const grid = new URLSearchParams({
            view: "all", from: "2026-12-01", to: "2026-12-07", group: "301", subgroup: "1",
            course: "3", teacher: "lecturer", subject: "anatomy", site: "main", room: "101", layout: "grid",
        });
        const groups = calendarViewParams(grid.toString(), "all", "groups");
        assert.equal(groups.has("teacher"), false);
        assert.equal(groups.has("group"), false);
        groups.set("course", "4");
        groups.set("from", "2026-12-03");
        const restored = calendarViewParams(groups.toString(), "groups", "all");
        assert.deepEqual(Object.fromEntries(restored), Object.fromEntries(grid));
    } finally {
        await vite.close();
    }
});

test("calendar URLs retain group-specific subgroups across views and omit them from public links", async () => {
    const vite = await createServer({
        root: fileURLToPath(new URL("../", import.meta.url)),
        configFile: false,
        optimizeDeps: { noDiscovery: true },
        server: { middlewareMode: true, ws: false },
    });
    try {
        const { calendarAudienceFilter, calendarAudiencesCodec, calendarViewParams, publicScheduleParams } =
            await vite.ssrLoadModule("/src/widgets/schedula/schedula.utils.ts");
        const audiences = [{ group: "301, А", subgroup: "1/2" }, { group: "402", subgroup: "1/2" }, { group: "503", subgroup: undefined }];
        const grid = new URLSearchParams({ view: "all", audiences: calendarAudiencesCodec.format(audiences), layout: "list" });
        const groups = calendarViewParams(grid.toString(), "all", "groups", audiences);
        assert.deepEqual(calendarAudiencesCodec.parse(groups.get("audiences")), audiences);
        assert.deepEqual(calendarViewParams(groups.toString(), "groups", "all"), grid);
        assert.equal(publicScheduleParams(groups.toString(), "2026-12-01", "2026-12-01").has("audiences"), false);
        assert.deepEqual(calendarAudienceFilter(audiences.slice(0, 1)), { ...audiences[0], audiences: undefined });
    } finally {
        await vite.close();
    }
});

test("calendar URLs restore multiple rooms only in the schedule tab", async () => {
    const vite = await createServer({
        root: fileURLToPath(new URL("../", import.meta.url)),
        configFile: false,
        optimizeDeps: { noDiscovery: true },
        server: { middlewareMode: true, ws: false },
    });
    try {
        const { calendarRoomIdsCodec, calendarViewParams, publicScheduleParams } =
            await vite.ssrLoadModule("/src/widgets/schedula/schedula.utils.ts");
        const roomIds = ["101, А", "202+Б"];
        const grid = new URLSearchParams({ view: "all", room: "office" });
        const groups = calendarViewParams(grid.toString(), "all", "groups", [], roomIds);
        const opened = new URLSearchParams(groups.toString());
        assert.deepEqual(calendarRoomIdsCodec.parse(opened.get("rooms")), roomIds);
        assert.equal(opened.has("room"), false);
        assert.deepEqual(calendarViewParams(opened.toString(), "groups", "all"), grid);
        assert.equal(calendarViewParams(opened.toString(), "groups", "mine").has("rooms"), false);
        assert.equal(publicScheduleParams(opened.toString(), "2026-12-01", "2026-12-01").has("rooms"), false);
    } finally {
        await vite.close();
    }
});

test("calendar groups lessons by their exact start, regardless of duration", async () => {
    const vite = await createServer({
        root: fileURLToPath(new URL("../", import.meta.url)),
        configFile: false,
        optimizeDeps: { noDiscovery: true },
        server: { middlewareMode: true, ws: false },
    });
    try {
        const { calendarEventsByStart } = await vite.ssrLoadModule("/src/widgets/schedula/schedula.utils.ts");
        const first = { $typeName: "contract.schedula.entity.Event", id: "a", details: { startMinute: 480, durationMinutes: 45 } };
        const next = { ...first, id: "b", details: { startMinute: 495, durationMinutes: 45 } };
        const same = { $typeName: "contract.schedula.entity.PublicEvent", id: "c", startMinute: 480, durationMinutes: 100, groups: [] };
        const midnight = { ...first, id: "d", details: { startMinute: 0, durationMinutes: 45 } };
        const untimed = { ...first, id: "e", details: {} };

        assert.deepEqual([...calendarEventsByStart([first, next, same, midnight, untimed])], [
            [480, [first, same]], [495, [next]], [0, [midnight]], [undefined, [untimed]],
        ]);
    } finally {
        await vite.close();
    }
});

test("return to a lecture restores current rows and explains rows changed in the registry", async () => {
    const { restoreLectureRows } = await import("../src/widgets/schedula/schedula-lecture.utils.ts");
    const row = { instructorId: "teacher", dateFrom: "2026-12-01", dateTo: "2026-12-20", plannedHours: 4,
        hoursPerClass: 2, durationMinutes: 100, publishedHours: 0, draftHours: 0, revision: 1 };
    const first = { ...row, id: "a", audiences: [{ group: "101" }] };
    const second = { ...row, id: "b", audiences: [{ group: "102" }] };
    const saved = [{ id: "a", groups: "101", revision: 1 }, { id: "b", groups: "102", revision: 1 }];
    assert.deepEqual(restoreLectureRows([first, second], saved).selected, [first, second]);
    const changed = restoreLectureRows([{ ...first, revision: 2, instructorId: "new" }, second], saved);
    assert.deepEqual(changed.selected, [second]);
    assert.match(changed.notices[0], /101.*Другой преподаватель/);
    const spent = restoreLectureRows([first, { ...second, revision: 2, plannedHours: 1 }], saved);
    assert.deepEqual(spent.selected, [first]);
    assert.match(spent.notices[0], /102.*Недостаточно часов/);
    assert.deepEqual(restoreLectureRows([first], []).selected, []);
});
