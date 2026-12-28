import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { createSchedulaServer } from "./schedula-vite.ts";

const vite = await createSchedulaServer();
const utils = await vite.ssrLoadModule("/src/widgets/schedula/schedula.utils.ts");

test("Schedula uses 16 subject borders consistently across public and private events", () => {
    const { eventSubjectBorder } = utils;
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
});

test("Schedula resolves valid week dates and copies only public calendar filters", () => {
    const { scheduleDate, scheduleWeek, skipSunday, scheduleDayInRange, publicScheduleParams, mobileCalendarRange } = utils;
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
});

test("room labels distinguish the same room number by building and use a separate address", () => {
    const { eventFields, publicRoomLabel, roomLabel } = utils;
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

test("public event details include the site address exactly once alongside the room label", async () => {
    const { SchedulaEventDetails } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-event-details.ui.tsx");
    const address = "ул. Воронежская, 49";
    const roomLabel = "РЖД-Медицина · Корпус № 3/4, 2 этаж";
    const event = { $typeName: "contract.schedula.entity.PublicEvent", id: "lecture", groups: ["616-ЛД"], status: 2,
        date: "2025-12-15", startMinute: 510, durationMinutes: 100, type: 1, change: 0, roomLabel, address };
    const html = renderToStaticMarkup(createElement(SchedulaEventDetails, {
        event, withWorkload: false, canCancel: false, canGoRemote: false, onRefresh() {},
    }));
    assert.ok(html.includes(`${roomLabel} · ${address}`));
    assert.equal(utils.eventFields(event, true).location, roomLabel);
    const labelled = `${address} · ауд. 323`;
    assert.equal(utils.eventFields({ ...event, roomLabel: labelled }).location, labelled);
    const clinic = `Клинический центр ${labelled}`;
    assert.equal(utils.eventFields({ ...event, roomLabel: clinic }).location, clinic);
    assert.equal(utils.eventFields({ ...event, roomLabel: "", room: "323", site: "Корпус" }).location, `323 · Корпус · ${address}`);
    assert.equal(utils.eventFields({ ...event, roomLabel: "Дистанционно", remote: true }).location, "Дистанционно");
});

test("switching calendar layouts keeps the selected week and day, including on mobile", async () => {
    const server = await createSchedulaServer([{ name: "calendar-layout", enforce: "pre", transform(_, id) {
        if (id.endsWith("/schedula.fn.ts")) return `
            export const view = {};
            export const usePlanningDesktop = () => false, useSchedulaMobile = () => view.mobile, useSchedulaDesktop = () => !view.mobile;
            export const useCanViewGeneralCalendar = () => false, useCalendarEvent = () => ({});
            export const useSchedula = () => ({
                filter: view.filter, setFilter: update => { view.filter = update(view.filter); },
                dateFrom: view.filter.dateFrom, dateTo: view.filter.dateTo, range: {}, selectedAudiences: [],
            });
        `;
        if (id.endsWith("/section-nav.tsx")) return `
            export const actions = {};
            export const SectionNav = ({ children }) => children;
            export function SectionButton({ children, onClick }) { actions[children] = onClick; return null; }
        `;
    } }]);
    const { Schedula } = await server.ssrLoadModule("/src/widgets/schedula/schedula.ui.tsx");
    const { view } = await server.ssrLoadModule("/src/widgets/schedula/schedula.fn.ts");
    const { actions } = await server.ssrLoadModule("/src/shared/components/section-nav.tsx");
    const render = () => {
        for (const label of Object.keys(actions)) delete actions[label];
        renderToStaticMarkup(createElement(MemoryRouter, null, createElement(Schedula, { publicView: true })));
    };
    const selected = { course: 4, dateFrom: "2026-12-07", dateTo: "2026-12-12", day: "2026-12-09" };
    for (const mobile of [false, true]) {
        view.mobile = mobile;
        view.filter = selected;
        render();
        actions["Список"]();
        assert.deepEqual(view.filter, { ...selected, layout: "list" });
        render();
        actions[mobile ? "День" : "Сетка"]();
        assert.deepEqual(view.filter, { ...selected, layout: mobile ? undefined : "grid" });
    }
    view.mobile = false;
    view.filter = { layout: "list", dateFrom: selected.day, dateTo: selected.day };
    render();
    actions["Сетка"]();
    assert.equal(view.filter.dateFrom, selected.dateFrom);
    assert.equal(view.filter.dateTo, selected.dateTo);
    assert.equal(view.filter.layout, "grid");
    assert.equal(view.filter.day, selected.day);
    render();
    actions["День"]();
    assert.equal(view.filter.dateFrom, selected.day);
    assert.equal(view.filter.dateTo, selected.day);
    render();
    actions["Неделя"]();
    assert.equal(view.filter.day, selected.day);
    assert.equal(view.filter.dateFrom, selected.dateFrom);
    assert.equal(view.filter.dateTo, selected.dateTo);
});

test("the personal calendar shows the whole list, the selected day's transfers and the student's academic period", async (t) => {
    const server = await createSchedulaServer([{ name: "personal-calendar", enforce: "pre", transform(_, id) {
        if (id.endsWith("/user.provider.ts")) return `
            import { UserRole } from "@fesmu/contract/fesmu/enum/v1/user.enum_pb";
            export const useUserProvider = select => select({ user: { roles: [UserRole.STUDENT] }, hasPermission: () => false });
        `;
        if (id.endsWith("/schedula.fn.ts")) return `
            export const view = {};
            export const usePlanningDesktop = () => false, useSchedulaMobile = () => view.mobile, useSchedulaDesktop = () => !view.mobile;
            export const useCanViewGeneralCalendar = () => false, useCalendarEvent = () => ({});
            export const useSchedula = () => ({ filter: view.filter, range: {}, selectedAudiences: [],
                state: { kind: "private", result: view.result } });
        `;
    } }]);
    const { Schedula } = await server.ssrLoadModule("/src/widgets/schedula/schedula.ui.tsx");
    const { view } = await server.ssrLoadModule("/src/widgets/schedula/schedula.fn.ts");
    const { EventStatus, PeriodType } = await server.ssrLoadModule("@fesmu/contract/schedula/enum/schedule.enum_pb");
    const event = (id: string, date: string, status = EventStatus.PUBLISHED) => ({
        $typeName: "contract.schedula.entity.Event", id, status, roomAllocations: [],
        details: { date, audiences: [{ group: "10101" }], startMinute: 540, durationMinutes: 90 },
    });
    const render = () => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(Schedula)));
    await t.test("list and day on a week ending with an empty Saturday", () => {
        view.result = { dateFrom: "2026-12-21", dateTo: "2026-12-26",
            events: [event("monday", "2026-12-21"), event("wednesday", "2026-12-23")] };
        for (const mobile of [false, true]) {
            view.mobile = mobile;
            for (const day of ["2026-12-21", "2026-12-23", "2026-12-26"]) {
                view.filter = { layout: "list", day };
                assert.match(render(), /event=monday.*event=wednesday/);
            }
        }
        view.filter = { day: "2026-12-23" };
        const html = render();
        assert.match(html, /event=wednesday/);
        assert.doesNotMatch(html, /event=monday/);
    });
    await t.test("a holiday on mobile keeps pending lessons separate from cancellations and other days", () => {
        view.mobile = true;
        view.filter = { day: "2026-12-17" };
        view.result = { dateFrom: "2026-12-14", dateTo: "2026-12-19", events: [event("cancelled", "2026-12-17", EventStatus.CANCELLED)],
            transfers: [event("pending", "2026-12-17", EventStatus.TRANSFER), event("other", "2026-12-18", EventStatus.TRANSFER)] };
        const html = render();
        assert.match(html, /event=pending.*К переносу/);
        assert.doesNotMatch(html, /event=other|event=cancelled|занятий нет/i);
    });
    await t.test("period boundaries are visible without lessons and follow the selected day", () => {
        view.mobile = true;
        view.filter = { day: "2027-01-20" };
        view.result = { dateFrom: "2027-01-18", dateTo: "2027-01-23", events: [], periods: [
            { id: "session", type: PeriodType.EXAMS, dateFrom: "2027-01-11", dateTo: "2027-01-18" },
            { id: "field", type: PeriodType.PRACTICE, dateFrom: "2027-01-19", dateTo: "2027-01-30" },
        ] };
        assert.match(render(), /Практика.*19 января.*30 января/);
        assert.doesNotMatch(render(), /Сессия/);
        view.filter.day = "2027-01-18";
        assert.match(render(), /Сессия.*11 января.*18 января/);
        assert.doesNotMatch(render(), /Практика/);
    });
});

test("students and teachers see a cancelled class only in personal transfers at its original time", async () => {
    const server = await createSchedulaServer([{ name: "personal-cancellation", enforce: "pre", transform(_, id) {
        if (id.endsWith("/user.provider.ts")) return `
            export const user = { roles: [] };
            export const useUserProvider = select => select({ user, hasPermission: () => false });
        `;
        if (id.endsWith("/schedula.fn.ts")) return `
            import { EventStatus } from "@fesmu/contract/schedula/enum/schedule.enum_pb";
            export const usePlanningDesktop = () => false, useSchedulaMobile = () => false, useSchedulaDesktop = () => true;
            export const useCanViewGeneralCalendar = () => false, useCalendarEvent = () => ({});
            const event = { $typeName: "contract.schedula.entity.Event", id: "cancelled", status: EventStatus.CANCELLED,
                roomAllocations: [], details: { date: "2026-12-24", audiences: [{ group: "301" }], startMinute: 540, durationMinutes: 100 } };
            export const view = {};
            export const useSchedula = () => ({ ...view, filter: { layout: "list" }, range: {}, selectedAudiences: [],
                state: { kind: "private", result: { events: view.upcoming ? [] : [event], upcomingMoves: view.upcoming ? [event] : [], dateFrom: "2026-12-24", dateTo: "2026-12-24" } } });
        `;
    } }]);
    const { Schedula } = await server.ssrLoadModule("/src/widgets/schedula/schedula.ui.tsx");
    const { user } = await server.ssrLoadModule("/src/features/provider/user.provider.ts");
    const { view } = await server.ssrLoadModule("/src/widgets/schedula/schedula.fn.ts");
    const { UserRole } = await server.ssrLoadModule("@fesmu/contract/fesmu/enum/v1/user.enum_pb");
    const render = () => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(Schedula)));
    for (const role of [UserRole.STUDENT, UserRole.TEACHER]) {
        user.roles = [role];
        view.upcoming = undefined;
        const day = render();
        assert.doesNotMatch(day, /event=cancelled|Отменено/);
        assert.match(day, /занятий нет/);
        view.upcoming = "transfers";
        assert.match(render(), /event=cancelled.*09:00.*10:40.*text-destructive[^>]*>Отменено/);
    }
});

test("a personal deep link assigns distinct React keys to event details and feedback", async () => {
    const server = await createSchedulaServer([{ name: "student-event", enforce: "pre", transform(_, id) {
        if (id.endsWith("/user.provider.ts")) return `
            export const useUserProvider = select => select({ user: { roles: [3] }, hasPermission: () => false });
        `;
        if (id.endsWith("/schedula.fn.ts")) return `
            export const usePlanningDesktop = () => false, useSchedulaMobile = () => false, useSchedulaDesktop = () => true;
            export const useCanViewGeneralCalendar = () => false;
            export const useCalendarEvent = () => ({});
            const event = { $typeName: "contract.schedula.entity.Event", id: "cycle", revision: 2, status: 2,
                cycleId: "c", roomAllocations: [], details: { date: "2027-01-12", audiences: [], startMinute: 570, durationMinutes: 90 } };
            export const useSchedula = () => ({ filter: { layout: "list" }, range: {}, selectedAudiences: [],
                state: { kind: "private", result: { events: [event], dateFrom: "2027-01-11", dateTo: "2027-01-16" } } });
        `;
        if (id.endsWith("/ui/dialog.tsx")) return `
            export const Dialog = ({ children }) => children;
            export const eventKeys = [];
            export function DialogContent({ children }) {
                eventKeys.push(...children.filter(c => c?.props?.event).map(c => c.key));
                return null;
            }
        `;
    } }]);
    const { Schedula } = await server.ssrLoadModule("/src/widgets/schedula/schedula.ui.tsx");
    const { eventKeys } = await server.ssrLoadModule("/src/shared/ui/dialog.tsx");
    renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: ["/lk/schedula?view=mine#event=cycle"] },
        createElement(Schedula)));
    assert.equal(eventKeys.length, 2);
    assert.notEqual(eventKeys[0], eventKeys[1]);
});

test("allocated rooms with the same number link to their own building and room", async () => {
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

test("remote conversion excludes cycle days, makeups and reserved halls from group choices", async () => {
    const { canGoRemote } = utils;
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

test("department makeup cards show the teacher, room and personal conflict outside the group calendar", async () => {
    const { EventCard } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-calendar-grid.ui.tsx");
    const { SchedulaEventDetails } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-event-details.ui.tsx");
    const { calendarViewParams, isDepartmentMakeup } = utils;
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
    const personalCard = card(true);
    for (const html of [personalCard, details]) {
        assert.match(html, /09:00–09:45/);
        assert.match(html, /Иванова П. В./);
        assert.match(html, /Корпус №2 · ауд\. 201/);
        assert.match(html, /Пересекается с занятием по анатомии/);
    }
    assert.match(personalCard, /view=makeups#event=session/);
    assert.match(personalCard, />Иванова П\. В\.<\/h3>/);
    assert.match(card(false), />Отработка<\/h3>/);
});

test("selected room stays searchable by number outside its week without adding other previous rooms", () => {
    const { calendarRoomOptions } = utils;
    const previous = new Map([["legacy-8", "Корпус · ауд. 107"], ["legacy-12", "Корпус · ауд. 111"]]);
    const current = [{ id: "new", name: "ауд. 504", site: { name: "Корпус" } }];
    const options = calendarRoomOptions(current, ["legacy-8", "unknown"], previous);
    assert.deepEqual([...options], [["new", "Корпус · ауд. 504"], ["legacy-8", "Корпус · ауд. 107"], ["unknown", "unknown"]]);
    assert.equal(calendarRoomOptions(current, [], previous).has("legacy-8"), false);
    assert.equal(calendarRoomOptions([{ ...current[0], id: "legacy-8" }], ["legacy-8"], previous).get("legacy-8"), "Корпус · ауд. 504");
});

test("personal event links open a full group, course or room scope and restore the original query", () => {
    const { calendarRoomFilter, calendarScopeParams, calendarViewParams } = utils;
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

test("returning to a cached calendar week refreshes cancellations without duplicating pending requests", () => {
    const { shouldFetchCalendarWeek } = utils;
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

test("cabinet calendar keeps a selected semester and opens one week of it at a time", () => {
    const { calendarWeekPage, calendarWeekDates, calendarRequestStart } = utils;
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

test("reloading Schedula resets the period and display mode while keeping calendar filters", () => {
    const { schedulaReloadUrl } = utils;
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
});

test("returning from a course restores the complete grid selection, including after reload", () => {
    const { calendarViewParams } = utils;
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
});

test("calendar URLs retain group-specific subgroups across views and omit them from public links", () => {
    const { calendarAudienceFilter, calendarAudiencesCodec, calendarViewParams, publicScheduleParams } = utils;
    const audiences = [{ group: "301, А", subgroup: "1/2" }, { group: "402", subgroup: "1/2" }, { group: "503", subgroup: undefined }];
    const grid = new URLSearchParams({ view: "all", audiences: calendarAudiencesCodec.format(audiences), layout: "list" });
    const groups = calendarViewParams(grid.toString(), "all", "groups", audiences);
    assert.deepEqual(calendarAudiencesCodec.parse(groups.get("audiences")), audiences);
    assert.deepEqual(calendarViewParams(groups.toString(), "groups", "all"), grid);
    assert.equal(publicScheduleParams(groups.toString(), "2026-12-01", "2026-12-01").has("audiences"), false);
    assert.deepEqual(calendarAudienceFilter(audiences.slice(0, 1)), { ...audiences[0], audiences: undefined });
});

test("calendar URLs restore multiple rooms only in the schedule tab", () => {
    const { calendarRoomIdsCodec, calendarViewParams, publicScheduleParams } = utils;
    const roomIds = ["101, А", "202+Б"];
    const grid = new URLSearchParams({ view: "all", room: "office" });
    const groups = calendarViewParams(grid.toString(), "all", "groups", [], roomIds);
    const opened = new URLSearchParams(groups.toString());
    assert.deepEqual(calendarRoomIdsCodec.parse(opened.get("rooms")), roomIds);
    assert.deepEqual(calendarRoomIdsCodec.parse("id=a&id=b&id=a"), ["a", "b"]);
    assert.equal(opened.has("room"), false);
    assert.deepEqual(calendarViewParams(opened.toString(), "groups", "all"), grid);
    assert.equal(calendarViewParams(opened.toString(), "groups", "mine").has("rooms"), false);
    assert.equal(publicScheduleParams(opened.toString(), "2026-12-01", "2026-12-01").has("rooms"), false);
});

test("calendar groups lessons by their exact start, regardless of duration", () => {
    const { calendarEventsByStart } = utils;
    const first = { $typeName: "contract.schedula.entity.Event", id: "a", details: { startMinute: 480, durationMinutes: 45 } };
    const next = { ...first, id: "b", details: { startMinute: 495, durationMinutes: 45 } };
    const same = { $typeName: "contract.schedula.entity.PublicEvent", id: "c", startMinute: 480, durationMinutes: 100, groups: [] };
    const midnight = { ...first, id: "d", details: { startMinute: 0, durationMinutes: 45 } };
    const untimed = { ...first, id: "e", details: {} };

    assert.deepEqual([...calendarEventsByStart([first, next, same, midnight, untimed])], [
        [480, [first, same]], [495, [next]], [0, [midnight]], [undefined, [untimed]],
    ]);
});

test("general calendar assigns each start once to its half-open education band", async () => {
    const { calendarBands } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-calendar-bands.utils.ts");
    const starts = [0, 479, 480, 495, 510, 560, 570, 639, 640, 640, 645, 769, 770, 884, 885, 994, 995, 1439];
    const items = starts.map((startMinute, index) => ({
        id: String(index), details: { startMinute, durationMinutes: index % 2 ? 1 : 300, audiences: [{ group: "301" }, { group: "402" }] },
    })).reverse();
    const groups = utils.calendarEventsByStart([...items, { id: "untimed", details: {} }]);
    const bands = calendarBands(groups);
    assert.deepEqual(bands.map((band: { start: number }[]) => band.map(group => group.start)), [
        [0, 479, 480, 495, 510, 560, 570, 639], [640, 645, 769], [770, 884], [885, 994], [995, 1439],
    ]);
    const ids = bands.flat().flatMap(({ events }: { events: typeof items }) => events.map(event => event.id));
    assert.deepEqual(ids.sort(), items.map(item => item.id).sort());
    assert.deepEqual(groups.get(undefined).map((item: { id: string }) => item.id), ["untimed"]);
});

test("general week shows actual starts, extends only the first range and keeps unscheduled cards", async () => {
    const { WeekGrid } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-calendar-grid.ui.tsx");
    const from = "2026-12-07";
    const lesson = (id: string, startMinute?: number) => ({ id, details: { startMinute, durationMinutes: 45 } });
    const lessons = [lesson("untimed"), lesson("late", 1300), lesson("next", 640), lesson("regular", 510), lesson("early", 480),
        lesson("parallel", 510), lesson("last", 639)];
    const html = renderToStaticMarkup(createElement(WeekGrid, {
        general: true, from, to: "2026-12-12", today: from, days: new Map([[from, lessons], ["", [lesson("undated")]]]),
        desktop: true, eventOpen: false, onDay() {},
        renderEvent: (event: { id: string }) => createElement("span", { key: event.id }, event.id),
    }));
    assert.doesNotMatch(html, /Блок\s*\d/i);
    assert.match(html, /08:00–10:40.*4 пары.*08:00.*08:30.*10:39.*10:40–12:50.*12:50–14:45.*14:45–16:35.*с 16:35.*21:40/);
    assert.match(html, /Без времени.*untimed.*Дата не назначена.*undated/);
    assert.doesNotMatch(html, /08:00–12:50|top:.*rem/);
});

test("weekly calendar starts with early lessons and keeps untimed lessons last", async () => {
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
    const html = render(lessons);
    assert.match(html, /08:00.*09:00.*10:00.*early.*regular.*late.*Без времени.*untimed/);
    assert.match(html, /top:1.5rem;[^"]*"><span>early/);
    assert.doesNotMatch(render([lessons[2]]), /08:00|Без времени/);
});

test("weekly calendar positions public and private lessons by minute and shares space only during overlaps", async () => {
    const { WeekGrid } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-calendar-grid.ui.tsx");
    const from = "2026-12-07";
    const lesson = (id: string, startMinute: number, durationMinutes: number) => ({
        id, $typeName: "contract.schedula.entity.PublicEvent", date: from, startMinute, durationMinutes,
    });
    const lessons = [
        lesson("next", 615, 45),
        { id: "private", $typeName: "contract.schedula.entity.Event", details: { date: from, startMinute: 525, durationMinutes: 90 } },
        lesson("parallel", 530, 60),
    ];
    const html = renderToStaticMarkup(createElement(WeekGrid, {
        from, to: "2026-12-12", today: from, days: new Map([[from, lessons]]), desktop: true, eventOpen: false, onDay() {},
        renderEvent: (event: { id: string }) => createElement("span", { key: event.id }, event.id),
    }));
    assert.equal(html.match(/<tbody>.*<\/tbody>/)?.[0].match(/<tr/g)?.length, 1);
    assert.match(html, /08:30.*09:30.*10:30/);
    assert.match(html, /top:1.5rem;height:9rem;left:0%;width:50%"><span>private/);
    assert.match(html, /top:2rem;height:6rem;left:50%;width:50%"><span>parallel/);
    assert.match(html, /top:10.5rem;height:4.5rem;left:0%;width:100%"><span>next/);
});

test("collapsed lessons keep a count and preview distinct subjects in both calendar layouts", async () => {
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

test("the linear calendar keeps the full event label, time range and a room-change marker", async () => {
    const { EventCard } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-calendar-grid.ui.tsx");
    const { EventStatus, ChangeType, EventType } = await vite.ssrLoadModule("@fesmu/contract/schedula/enum/schedule.enum_pb");
    const subject = "Молекулярно-генетическая диагностика инфекционных заболеваний";
    const render = (status: number, previousRoomLabel?: string) => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(EventCard, {
        timeline: true,
        event: {
            $typeName: "contract.schedula.entity.Event", id: "lesson", status, change: ChangeType.ROOM, previousRoomLabel,
            subject: { name: subject }, details: { type: EventType.CLASS, date: "2026-12-07", startMinute: 540, durationMinutes: 45, audiences: [{ group: "201" }] },
            room: { name: "312", roomNumber: "312", site: { name: "Корпус №2" } }, roomAllocations: [],
        },
        to: { search: "?layout=list", hash: "event=lesson" },
    })));
    const moved = render(EventStatus.PUBLISHED);
    assert.ok(moved.includes(subject));
    assert.match(moved, /09:00.*09:45/);
    assert.match(moved, /layout=list#event=lesson/);
    assert.match(moved, /data-change="true".*201.*Смена аудитории.*ауд\. 312/);
    assert.doesNotMatch(moved, /→/);
    const privateMove = render(EventStatus.PUBLISHED, "Корпус №2 · ауд. 308");
    assert.match(privateMove, /Смена аудитории.*ауд\. 308 → Корпус №2 · ауд\. 312/);
    const cancelled = render(EventStatus.CANCELLED, "Корпус №2 · ауд. 308");
    assert.match(cancelled, /Отменено/);
    assert.doesNotMatch(cancelled, /Смена аудитории|308/);
});

test("room changes only use approved history matching the current venue", async (t) => {
    const { fetchPreviousRoom } = await vite.ssrLoadModule("/src/widgets/schedula/room-change.ts");
    const { schedulaClient } = await vite.ssrLoadModule("/src/widgets/schedula/schedula.api.ts");
    const { EventStatus, ChangeType, ChangeStatus } = await vite.ssrLoadModule("@fesmu/contract/schedula/enum/schedule.enum_pb");
    const event = { id: "lecture", change: ChangeType.ROOM, status: EventStatus.PUBLISHED, room: { id: "312" } };
    const previous = { room: { id: "108" } };
    const change = { type: ChangeType.ROOM, status: ChangeStatus.APPROVED, before: previous, after: event };
    const history = t.mock.method(schedulaClient, "changeHistoryFetch", async () => ({
        changes: [change, { ...change, status: ChangeStatus.PENDING, before: { room: { id: "101" } } }],
    }));
    const { signal } = new AbortController();
    assert.equal(await fetchPreviousRoom({ ...event, status: EventStatus.CANCELLED }, signal), undefined);
    assert.equal(history.mock.callCount(), 0);
    assert.deepEqual(await fetchPreviousRoom(event, signal), previous);
    assert.equal(await fetchPreviousRoom({ ...event, room: { id: "other" } }, signal), undefined);
});
