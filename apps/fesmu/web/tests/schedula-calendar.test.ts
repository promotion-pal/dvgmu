import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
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
        assert.deepEqual(mobileCalendarRange("2027-01-03", "2026-12-30", "2026-12-30", true), { dateFrom: "2026-12-30", dateTo: "2026-12-30" });
        assert.deepEqual(mobileCalendarRange("2027-01-03", "2026-12-01", "2026-12-31", true), { dateFrom: "2026-12-01", dateTo: "2026-12-31" });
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

test("room labels distinguish the same room number by building and use a separate address", async (t) => {
    const vite = await createServer({
        root: fileURLToPath(new URL("../", import.meta.url)),
        configFile: false,
        optimizeDeps: { noDiscovery: true },
        server: { middlewareMode: true, ws: false },
    });
    t.after(() => vite.close());
    const { eventFields, publicRoomLabel, roomLabel } = await vite.ssrLoadModule("/src/widgets/schedula/schedula.utils.ts");
    const room = { name: "Аудитория №201", roomNumber: "201" };
    const secondBuilding = "Корпус №2";
    const thirdBuilding = "Корпус №3";
    assert.equal(roomLabel({ ...room, site: { name: secondBuilding } }), "Корпус №2 · ауд. 201");
    assert.equal(roomLabel({ ...room, site: { name: thirdBuilding } }), "Корпус №3 · ауд. 201");
    assert.equal(roomLabel({ ...room, name: "Малый зал", site: { name: thirdBuilding } }), "Корпус №3 · ауд. 201 · Малый зал");
    assert.equal(roomLabel({ ...room, site: { address: "ул. Пушкина, 31" } }, true), "ул. Пушкина, 31 · ауд. 201");
    assert.equal(roomLabel(room), "Корпус не указан · ауд. 201");
    assert.equal(roomLabel({ name: "Дистанционно", remote: true }), "Дистанционно");
    assert.equal(roomLabel(undefined), "");
    assert.equal(publicRoomLabel({ ...room, id: "room-201-2" }, secondBuilding), "Корпус №2 · ауд. 201");
    assert.equal(publicRoomLabel({ ...room, id: "room-201-external", location: "ул. Пушкина, 31" }), "ул. Пушкина, 31 · ауд. 201");
    assert.equal(eventFields({ $typeName: "contract.schedula.entity.PublicEvent", room: "Аудитория №201", groups: [],
        roomLabel: "Корпус №3 · ауд. 201" }).location, "Корпус №3 · ауд. 201");
});

test("allocated rooms with the same number link to their own building and room", async (t) => {
    const vite = await createServer({
        root: fileURLToPath(new URL("../", import.meta.url)), ssr: { noExternal: ["@fesmu/contract"] },
        optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, ws: false },
    });
    t.after(() => vite.close());
    const { SchedulaEventDetails } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-event-details.ui.tsx");
    const room = (building: number) => ({ id: `room-${building}-201`, name: "201", roomNumber: "201", site: { name: `Корпус №${building}` } });
    const event = { $typeName: "contract.schedula.entity.Event", id: "event", status: 2, change: 0,
        details: { date: "2026-12-07", startMinute: 540, durationMinutes: 45, type: 2, audiences: [] },
        roomAllocations: [{ room: room(2), seats: 15 }, { seats: 3 }, { room: room(3), seats: 12 }] };
    const html = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(SchedulaEventDetails, {
        event, withWorkload: false, canCancel: false, canGoRemote: false, onRefresh() {},
        venueLink: (_event: unknown, selectedRoom: { id: string }) => `?room=${selectedRoom.id}`,
    })));
    assert.match(html, /href="\/\?room=room-2-201"[^>]*>Корпус №2 · ауд\. 201/);
    assert.match(html, /href="\/\?room=room-3-201"[^>]*>Корпус №3 · ауд\. 201/);
    assert.doesNotMatch(html, /3 чел\./);
});

test("remote conversion excludes cycle days, makeups and reserved halls from group choices", async t => {
    const vite = await createServer({ root: fileURLToPath(new URL("../", import.meta.url)), server: { middlewareMode: true, ws: false }, optimizeDeps: { noDiscovery: true } });
    t.after(() => vite.close());
    const { canGoRemote } = await vite.ssrLoadModule("/src/widgets/schedula/schedula.utils.ts");
    const { EventStatus, EventType } = await vite.ssrLoadModule("@fesmu/contract/schedula/enum/schedule.enum_pb");
    const event = { status: EventStatus.PUBLISHED, room: { id: "room" }, details: { type: EventType.CLASS, startMinute: 540 } };
    assert.equal(canGoRemote(event, true, true), true);
    assert.equal(canGoRemote(event, false, true), false);
    assert.equal(canGoRemote({ ...event, cycleId: "cycle" }, true, true), false);
    assert.equal(canGoRemote({ ...event, lectureHallAssigned: true }, true, true), false);
    assert.equal(canGoRemote({ ...event, departmentId: 30, details: { ...event.details, type: EventType.MAKEUP } }, true, true), false);
    assert.equal(canGoRemote({ ...event, status: EventStatus.DRAFT }, false, true), true);
    assert.equal(canGoRemote({ ...event, status: EventStatus.DRAFT, departmentId: 30 }, true, true), false);
});

test("department makeup cards show the teacher, room and personal conflict outside the group calendar", async (t) => {
    const vite = await createServer({
        root: fileURLToPath(new URL("../", import.meta.url)), ssr: { noExternal: ["@fesmu/contract"] },
        optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, ws: false },
    });
    t.after(() => vite.close());
    const { EventCard } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-calendar-grid.ui.tsx");
    const { SchedulaEventDetails } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-event-details.ui.tsx");
    const { calendarViewParams, isDepartmentMakeup } = await vite.ssrLoadModule("/src/widgets/schedula/schedula.utils.ts");
    const { EventType } = await vite.ssrLoadModule("@fesmu/contract/schedula/enum/schedule.enum_pb");
    const view = calendarViewParams("?view=groups&group=101&room=12", "groups", "makeups");
    assert.equal(view.toString(), "view=makeups");
    assert.equal(calendarViewParams(view.toString(), "makeups", "transfers").toString(), "view=transfers");
    const event = {
        $typeName: "contract.schedula.entity.Event", id: "session", instructorName: "Иванова П. В.", departmentId: 30, status: 2, change: 0,
        subject: { name: "Отработка" }, room: { name: "201", roomNumber: "201", site: { name: "Корпус №2" } },
        details: { type: EventType.MAKEUP, date: "2026-12-07", startMinute: 540, durationMinutes: 45, audiences: [] },
        roomAllocations: [], assignmentWarnings: ["Пересекается с занятием по анатомии"],
    };
    assert.equal(isDepartmentMakeup(event), true);
    assert.equal(isDepartmentMakeup({ ...event, subject: { id: "anatomy" } }), false);
    assert.equal(isDepartmentMakeup({ ...event, details: { ...event.details, subjectId: "anatomy" } }), false);
    const card = (hideAudience: boolean) => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(EventCard, {
        event, hideAudience, to: { search: view.toString(), hash: "event=session" },
    })));
    const details = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(SchedulaEventDetails, {
        event, withWorkload: false, canCancel: false, canGoRemote: false, onRefresh() {},
    })));
    for (const html of [card(true), details]) {
        assert.match(html, /09:00–09:45/);
        assert.match(html, /Иванова П. В./);
        assert.match(html, /Корпус №2 · ауд\. 201/);
        assert.match(html, /Пересекается с занятием по анатомии/);
    }
    assert.match(card(true), /view=makeups#event=session/);
    assert.match(card(true), />Иванова П\. В\.<\/h3>/);
    assert.match(card(false), />Отработка<\/h3>/);
});

test("personal event links open a full group, course or room scope and restore the original query", async (t) => {
    const vite = await createServer({
        root: fileURLToPath(new URL("../", import.meta.url)), configFile: false,
        optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, ws: false },
    });
    t.after(() => vite.close());
    const { calendarRoomFilter, calendarScopeParams, calendarViewParams } = await vite.ssrLoadModule("/src/widgets/schedula/schedula.utils.ts");
    const search = "view=mine&day=2026-12-09&layout=list&teacher=mine&rooms=id%3Dold&subject=old&type=2";
    const from = "2026-12-07";
    const to = "2026-12-12";
    const group = calendarScopeParams(search, "groups", { group: "301", subgroup: "2", course: "3" }, from, to);
    assert.deepEqual(Object.fromEntries(group), {
        view: "groups", day: "2026-12-09", layout: "list", group: "301", subgroup: "2", course: "3", from, to, back: search,
    });
    const course = calendarScopeParams(group.toString(), "groups", { course: "3" }, from, to);
    assert.deepEqual(Object.fromEntries(course), {
        view: "groups", day: "2026-12-09", layout: "list", course: "3", from, to, back: search,
    });
    const room = calendarScopeParams(course.toString(), "groups", { site: "clinic", room: "307", day: undefined }, "2026-12-09", "2026-12-09");
    assert.deepEqual(Object.fromEntries(room), {
        view: "groups", layout: "list", site: "clinic", room: "307", from: "2026-12-09", to: "2026-12-09", back: search,
    });
    const transfers = calendarViewParams(room.toString(), "groups", "transfers");
    const mine = calendarViewParams(transfers.toString(), "transfers", "mine");
    assert.deepEqual(Object.fromEntries(mine), {
        view: "mine", layout: "list", from: "2026-12-09", to: "2026-12-09", back: search,
    });
    for (const roomIds of [["campus-201"], []]) {
        const selection = { siteId: "clinic", roomId: "307", ...calendarRoomFilter(roomIds) };
        assert.deepEqual(selection, { siteId: undefined, roomId: undefined, roomIds });
    }
});

test("returning to a cached calendar week refreshes cancellations without duplicating pending requests", async (t) => {
    const vite = await createServer({
        root: fileURLToPath(new URL("../", import.meta.url)), configFile: false,
        optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, ws: false },
    });
    t.after(() => vite.close());
    const { shouldFetchCalendarWeek } = await vite.ssrLoadModule("/src/widgets/schedula/schedula.utils.ts");
    const week = "2026-12-14";
    const cache = { visibleWeek: week, pages: new Map([[week, "published"]]), pending: new Set<string>() };
    assert.equal(shouldFetchCalendarWeek(week, cache), true);
    cache.pending.add(week);
    assert.equal(shouldFetchCalendarWeek(week, cache), false);
    cache.pending.clear();
    cache.visibleWeek = "2026-12-21";
    assert.equal(shouldFetchCalendarWeek(week, cache), false);
    assert.equal(shouldFetchCalendarWeek("2026-12-28", cache), true);
});

test("cabinet calendar keeps a selected semester and opens one week of it at a time", async (t) => {
    const vite = await createServer({
        root: fileURLToPath(new URL("../", import.meta.url)), configFile: false,
        optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, ws: false },
    });
    t.after(() => vite.close());
    const { calendarWeekPage, calendarWeekDates, calendarRequestStart } = await vite.ssrLoadModule("/src/widgets/schedula/schedula.utils.ts");
    const day = "2026-12-07";
    assert.deepEqual(calendarWeekPage(day), {
        start: day, dateFrom: day, dateTo: "2026-12-12", previous: undefined, next: undefined, paged: false,
    });
    assert.deepEqual(calendarWeekPage(day, "2026-11-01", "2027-01-31"), {
        start: day, dateFrom: day, dateTo: "2026-12-13", previous: "2026-11-30", next: "2026-12-14", paged: true,
    });
    assert.deepEqual(calendarWeekPage(day, "2026-11-03", "2027-01-29", "2026-11-02"), {
        start: "2026-11-02", dateFrom: "2026-11-03", dateTo: "2026-11-08", previous: undefined, next: "2026-11-09", paged: true,
    });
    assert.deepEqual(calendarWeekPage(day, "2026-11-03", "2027-01-29", "2027-02-01"), {
        start: "2027-01-25", dateFrom: "2027-01-25", dateTo: "2027-01-29", previous: "2027-01-18", next: undefined, paged: true,
    });
    assert.deepEqual(calendarWeekDates("2026-12-28"), { dateFrom: "2026-12-28", dateTo: "2027-01-02" });
    for (const to of ["2027-09-01", "2028-08-31"]) {
        const page = calendarWeekPage(day, "2027-09-01", to);
        assert.deepEqual(calendarWeekDates(calendarRequestStart(page)), { dateFrom: "2027-09-01", dateTo: "2027-09-04" });
    }
    assert.equal(calendarRequestStart(calendarWeekPage(day, "2027-08-31")), "2027-08-30");
    assert.equal(calendarRequestStart(calendarWeekPage(day, "2027-09-02")), "2027-09-02");
    assert.deepEqual(calendarWeekPage(day, "2027-01-03"), {
        start: "2026-12-28", dateFrom: "2027-01-03", dateTo: "2027-01-03", previous: undefined, next: undefined, paged: false,
    });
});

test("transfer cards show the saved series dates before and after the decision", async (t) => {
    const vite = await createServer({
        root: fileURLToPath(new URL("../", import.meta.url)), ssr: { noExternal: ["@fesmu/contract"] },
        optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, ws: false },
    });
    t.after(() => vite.close());
    const { SchedulaChangeCard } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-change-queue.ui.tsx");
    const { ChangeStage, ChangeStatus, ChangeType } = await vite.ssrLoadModule("@fesmu/contract/schedula/enum/schedule.enum_pb");
    const render = (status: number, canDecide: boolean, seriesDates: string[], readOnly = false) => renderToStaticMarkup(
        createElement(SchedulaChangeCard, { change: { status, canDecide, seriesDates, reviews: [], submittedAt: "2026-12-07T04:30:00Z" },
            readOnly, onChanged() {} }),
    );
    const dates = ["2026-12-07", "2026-12-14"];
    const pending = render(ChangeStatus.PENDING, true, dates);
    assert.match(pending, /Даты серии · пн, 7 декабря · пн, 14 декабря/);
    assert.match(pending, /Утвердить/);
    assert.match(render(ChangeStatus.PENDING, false, dates, true), /Даты серии/);
    for (const status of [ChangeStatus.APPROVED, ChangeStatus.REJECTED]) {
        const decided = render(status, false, dates);
        assert.match(decided, /Даты серии/);
        assert.doesNotMatch(decided, /Утвердить/);
    }
    assert.match(render(ChangeStatus.APPROVED, false, dates.slice(0, 1)), /Даты серии/);
    assert.doesNotMatch(render(ChangeStatus.APPROVED, false, []), /Даты серии/);

    await t.test("the history shows every room assigned on a multi-room date", () => {
        const secondBuildingRoom = { id: "room-201-2", name: "Аудитория 201", roomNumber: "201", site: { name: "Корпус №2" } };
        const thirdBuildingRoom = { id: "room-201-3", name: "Аудитория 201", roomNumber: "201", site: { name: "Корпус №3" } };
        const before = {
            room: secondBuildingRoom,
            roomAllocations: [
                { room: secondBuildingRoom, seats: 15 },
                { room: thirdBuildingRoom, seats: 12 },
            ],
            details: { date: dates[0], startMinute: 540, durationMinutes: 45, audiences: [] },
        };
        const markup = renderToStaticMarkup(createElement(SchedulaChangeCard, { change: {
            before, after: before, type: ChangeType.MOVE, status: ChangeStatus.APPROVED,
            seriesDates: dates, reviews: [], submittedAt: "2026-12-07T04:30:00Z",
        }, onChanged() {} }));
        assert.match(markup, /Корпус №2 · ауд\. 201 \(15 чел\.\), Корпус №3 · ауд\. 201 \(12 чел\.\)/);
    });

    await t.test("a makeup move is decided at the department step", () => {
        const html = renderToStaticMarkup(createElement(SchedulaChangeCard, { change: {
            before: { subject: { name: "Отработка" } }, type: ChangeType.MOVE, status: ChangeStatus.PENDING,
            stage: ChangeStage.DEPARTMENT, reviewStep: 1, reviewRoute: [ChangeStage.DEPARTMENT],
            canDecide: true, seriesDates: [], reviews: [], submittedAt: "2026-12-07T04:30:00Z",
        }, onChanged() {} }));
        assert.match(html, /Отработка · Перенос/);
        assert.match(html, />Кафедра</);
        assert.match(html, />Утвердить</);
        assert.match(html, />Отклонить</);
        assert.doesNotMatch(html, /Передать дальше|Деканат|Отдел расписания/);
    });

    await t.test("the last deanery approval assigns a slot and is shown as final in history", () => {
        const submittedAt = "2026-12-07T04:30:00Z";
        const review = { stage: ChangeStage.DEPARTMENT, approve: true, decidedAt: submittedAt };
        const change = {
            type: ChangeType.SLOT, status: ChangeStatus.PENDING, stage: ChangeStage.DEANERY, reviewStep: 2,
            reviewRoute: [ChangeStage.DEPARTMENT, ChangeStage.DEANERY], canDecide: true, seriesDates: [], submittedAt,
            reviews: [review],
        };
        const markup = (value: typeof change) => renderToStaticMarkup(createElement(SchedulaChangeCard, { change: value, onChanged() {} }));
        assert.match(markup(change), />Назначить</);
        assert.match(markup({ ...change, reviewRoute: [...change.reviewRoute, ChangeStage.SCHEDULING] }), />Передать дальше</);
        const approved = markup({ ...change, status: ChangeStatus.APPROVED, canDecide: false,
            reviews: [review, { ...review, stage: ChangeStage.DEANERY }] });
        assert.match(approved, /Кафедра[^<]+Передано дальше/);
        assert.match(approved, /Деканат[^<]+Утверждено/);
    });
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

test("weekly calendar starts with early lessons and keeps untimed lessons last", async (t) => {
    const vite = await createServer({
        root: fileURLToPath(new URL("../", import.meta.url)), ssr: { noExternal: ["@fesmu/contract"] },
        optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, ws: false },
    });
    t.after(() => vite.close());
    const { WeekGrid } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-calendar-grid.ui.tsx");
    const from = "2026-12-07";
    const lesson = (id: string, startMinute?: number) => ({
        id, $typeName: "contract.schedula.entity.PublicEvent", date: from, startMinute, groups: [],
    });
    const lessons = [lesson("untimed"), lesson("late", 630), lesson("regular", 510), lesson("early", 495)];
    const render = (items: typeof lessons) => renderToStaticMarkup(createElement(WeekGrid, {
        from, to: "2026-12-12", today: from, days: new Map([[from, items]]), desktop: true, eventOpen: false, onDay() {},
        renderEvent: (event: { id: string }) => createElement("span", { key: event.id }, event.id),
    }));
    const rows = [...render(lessons).matchAll(/<th scope="row"[^>]*>([^<]+)<\/th>.*?<span>([^<]+)<\/span>/g)];
    assert.deepEqual(rows.map((match) => match.slice(1)), [
        ["До 08:30", "early"], ["08:30", "regular"], ["10:30", "late"], ["Без времени", "untimed"],
    ]);
    assert.doesNotMatch(render([lessons[2]]), /До 08:30|Без времени/);
});

test("collapsed lessons keep a count and preview distinct subjects in both calendar layouts", async (t) => {
    const vite = await createServer({
        root: fileURLToPath(new URL("../", import.meta.url)), ssr: { noExternal: ["@fesmu/contract"] },
        optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, ws: false },
    });
    t.after(() => vite.close());
    const { CalendarEventGroup } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-calendar-grid.ui.tsx");
    const render = (desktop: boolean, names: string[]) => renderToStaticMarkup(createElement(CalendarEventGroup, {
        desktop, date: "2026-12-07", start: 630, eventOpen: false, events: names.map(name => ({ subject: { name } })),
    }, "Одиночное занятие"));
    for (const desktop of [false, true]) {
        assert.equal(render(desktop, ["Анатомия"]), "Одиночное занятие");
        const pair = render(desktop, ["Анатомия", "Биохимия"]);
        assert.match(pair, /aria-expanded="false"/);
        assert.match(pair, /10:30.*На это время — 2 пары.*Анатомия · Биохимия/);
        const duplicate = render(desktop, ["Анатомия", "Анатомия"]);
        assert.match(duplicate, /2 пары/);
        assert.equal(duplicate.match(/Анатомия/g)?.length, 1);
    }
});
