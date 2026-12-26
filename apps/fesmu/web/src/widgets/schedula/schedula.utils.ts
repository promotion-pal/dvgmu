import { teachingDepartmentLabel } from "../../shared/config/departments";
import { ChangeType, EventStatus, EventType, PeriodType } from "@fesmu/contract/schedula/enum/schedule.enum_pb";
import type { Event, PublicEvent, PublicOption } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import type { ChangeOptionsFetchResponse, WorkloadItem } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { matchPath } from "react-router-dom";
import { ROUTE } from "../../shared/config/path";
import { academicYearStart } from "./schedula-terms.utils";

export const eventTypes = {
    [EventType.UNSPECIFIED]: "Событие",
    [EventType.LECTURE]: "Лекция",
    [EventType.CLASS]: "Практическое занятие",
    [EventType.LAB]: "Лабораторное занятие",
    [EventType.CLINICAL_CYCLE]: "Клинический цикл",
    [EventType.EXAM]: "Экзамен",
    [EventType.CONSULTATION]: "Консультация",
    [EventType.RETAKE]: "Пересдача",
    [EventType.MAKEUP]: "Отработка",
    [EventType.GIA]: "Этап ГИА",
    [EventType.PRACTICE]: "День практики",
    [EventType.COMPUTER_CLASS_TEST]: "Тестирование",
    [EventType.CYCLE]: "Цикл",
};

export const eventTypeOptions = Object.entries(eventTypes).slice(1).map(([value, label]) => ({ value: Number(value) as EventType, label }));

export const periodTypes = {
    [PeriodType.UNSPECIFIED]: "Учебный период",
    [PeriodType.CLASSES]: "Занятия",
    [PeriodType.EXAMS]: "Сессия",
    [PeriodType.PRACTICE]: "Практика",
    [PeriodType.HOLIDAYS]: "Каникулы",
};

const eventStatuses = {
    [EventStatus.UNSPECIFIED]: "",
    [EventStatus.DRAFT]: "Черновик",
    [EventStatus.PUBLISHED]: "",
    [EventStatus.CANCELLED]: "Отменено",
    [EventStatus.TRANSFER]: "К переносу",
};

export function eventStatusLabel(event: Event | PublicEvent, status = event.status) {
    return status === EventStatus.DRAFT && event.$typeName === "contract.schedula.entity.Event" && event.unassignedPreview
        ? "Без назначения" : eventStatuses[status];
}

export const changeTypes = {
    [ChangeType.UNSPECIFIED]: "",
    [ChangeType.MOVE]: "Перенос",
    [ChangeType.INSTRUCTOR]: "Замена преподавателя",
    [ChangeType.ROOM]: "Замена площадки",
    [ChangeType.CANCEL]: "Отмена",
    [ChangeType.REMOTE]: "Перевод на дистант",
    [ChangeType.SLOT]: "Назначение слота",
};

const subjectBorders = [
    "border-red-500 dark:border-red-600",
    "border-teal-600 dark:border-teal-500",
    "border-violet-500",
    "border-green-900 dark:border-green-300",
    "border-sky-600",
    "border-fuchsia-600 dark:border-fuchsia-400",
    "border-yellow-700 dark:border-yellow-500",
    "border-indigo-900 dark:border-indigo-300",
    "border-red-700 dark:border-red-400",
    "border-cyan-800 dark:border-cyan-200",
    "border-yellow-900 dark:border-yellow-200",
    "border-blue-600",
    "border-green-700 dark:border-green-500",
    "border-violet-800 dark:border-violet-400",
    "border-rose-900 dark:border-rose-200",
    "border-fuchsia-900 dark:border-fuchsia-300",
];

export function eventSubjectBorder(event: Event | PublicEvent) {
    const subjectId = event.subject?.id || (event.$typeName === "contract.schedula.entity.Event" ? event.details?.subjectId : undefined);
    if (!subjectId) return;
    let hash = 2166136261;
    for (let index = 0; index < subjectId.length; index++) {
        hash = Math.imul(hash ^ subjectId.charCodeAt(index), 16777619);
    }
    return subjectBorders[(hash >>> 0) % subjectBorders.length];
}

export const timeLabel = (minute: number) =>
    `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;

export const readTime = (time: string) => {
    const [h, m] = time.split(":").map(Number);
    return h * 60 + m;
};

export const eventTime = (minute?: number, duration = 0) =>
    minute === undefined ? "Время не назначено" : `${timeLabel(minute)}–${timeLabel(minute + duration)}`;

type TransferOptions = Pick<ChangeOptionsFetchResponse, "rooms" | "slots">;

export function transferSlot(options: TransferOptions | undefined, start?: number) {
    const slot = options?.slots.find(({ startMinute }) => startMinute === start);
    if (!options || !slot) return { slot, rooms: [] };
    const ids = new Set(slot.roomIds);
    return { slot, rooms: options.rooms.filter(({ id }) => ids.has(id)) };
}

export function transferAlternatives(options: TransferOptions, start: number, roomId: string, keepRoom: boolean) {
    const sameTimeRooms = keepRoom ? [] : transferSlot(options, start).rooms;
    const starts: [number, number][] = [];
    for (const slot of options.slots) {
        if (slot.startMinute === start || (!keepRoom && !slot.roomIds.includes(roomId))) continue;
        const last = starts.at(-1);
        if (last && last[1] + 5 === slot.startMinute) {
            last[1] = slot.startMinute;
        } else {
            starts.push([slot.startMinute, slot.startMinute]);
        }
    }
    return {
        rooms: sameTimeRooms.filter(({ id, remote }) => !remote && id !== roomId),
        starts,
    };
}

const localDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Vladivostok" });
export const today = () => localDate.format();

export const addDays = (isoDate: string, days: number) => {
    const date = new Date(`${isoDate}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
};

export const isSunday = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay() === 0;

export const skipSunday = (date: string, direction: -1 | 1 = 1) => isSunday(date) ? addDays(date, direction) : date;

export function scheduleDayInRange(date: string, from: string, to: string) {
    const clamped = date < from ? from : date > to ? to : date;
    const next = skipSunday(clamped);
    if (next <= to) return next;
    const previous = skipSunday(clamped, -1);
    return previous >= from ? previous : "";
}

const dateOptions = { weekday: "short", month: "long", day: "numeric", timeZone: "UTC" } as const;
const shortDate = new Intl.DateTimeFormat("ru-RU", dateOptions);
const fullDate = new Intl.DateTimeFormat("ru-RU", { ...dateOptions, year: "numeric" });

export const dateLabel = (isoDate: string, withYear = false) => isoDate
    ? (withYear ? fullDate : shortDate).format(new Date(`${isoDate}T12:00:00Z`))
    : "Дата не назначена";

export function eventGroupsLabel({ details }: Event) {
    return details?.audiences.map(({ group, subgroup }) => [group, subgroup].filter(Boolean).join("/")).join(", ");
}

export function eventDateTime({ details }: Event) {
    return `${dateLabel(details?.date ?? "")} · ${eventTime(details?.startMinute, details?.durationMinutes)}`;
}

export function scheduleDate(value?: string) {
    if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value < "1900-01-01") return undefined;
    const date = new Date(`${value}T12:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : undefined;
}

export function scheduleWeek(date: string) {
    const day = new Date(`${date}T12:00:00Z`).getUTCDay();
    const from = addDays(date, -((day + 6) % 7));
    return { from, to: addDays(from, 5) };
}

export const calendarViews = ["mine", "groups", "transfers", "makeups", "all"] as const;
export type CalendarView = typeof calendarViews[number];

export function schedulaReloadUrl(href: string, navigationType?: PerformanceNavigationTiming["type"]) {
    if (navigationType !== "reload") return;
    const url = new URL(href);
    const cabinetCalendar = matchPath(ROUTE.SCHEDULA, url.pathname) && !url.searchParams.has("workload");
    if (!cabinetCalendar && !matchPath(ROUTE.PUBLIC.SCHEDULA, url.pathname)) return;

    for (const key of ["from", "to", "week", "day", "layout"]) {
        if (url.searchParams.has(key)) url.searchParams.delete(key);
    }
    if (new URLSearchParams(url.hash.slice(1)).has("event")) url.hash = "";
    return url.href === href ? undefined : url.href;
}

export function mobileCalendarRange(today: string, from?: string, to?: string, list = false) {
    const first = from ?? to;
    if (list && first) return { dateFrom: first, dateTo: to ?? first };
    if (from && to && from !== to) return { dateFrom: from, dateTo: to };
    const week = scheduleWeek(skipSunday(first ?? today));
    return { dateFrom: week.from, dateTo: scheduleDate(week.to) ?? "9999-12-31" };
}

export function calendarWeekPage(day: string, from?: string, to?: string, week?: string) {
    const first = from ?? to ?? scheduleWeek(day).from;
    const requestedEnd = to ?? from ?? scheduleWeek(day).to;
    const last = requestedEnd < first ? first : requestedEnd;
    const focus = week ?? (first <= day && day <= last ? day : first);
    const selected = scheduleWeek(focus < first ? first : focus > last ? last : focus);
    const start = scheduleDate(selected.from) ?? "1900-01-01";
    const end = scheduleDate(addDays(start, 6)) ?? "9999-12-31";
    const next = scheduleDate(addDays(start, 7));
    return {
        start,
        dateFrom: first > start ? first : start,
        dateTo: last < end ? last : end,
        previous: first < start ? addDays(start, -7) : undefined,
        next: next && next <= last ? next : undefined,
        paged: first < start || last > end,
    };
}

export function calendarWeekDates(start: string) {
    return { dateFrom: start, dateTo: scheduleDate(scheduleWeek(start).to) ?? "9999-12-31" };
}

export function calendarRequestStart({ start, dateFrom }: ReturnType<typeof calendarWeekPage>) {
    return !isSunday(dateFrom) && academicYearStart(dateFrom) !== academicYearStart(start) ? dateFrom : start;
}

export function shouldFetchCalendarWeek(start: string, cache: {
    visibleWeek?: string; pending: ReadonlySet<string>; pages: ReadonlyMap<string, unknown>;
}) {
    return !cache.pending.has(start) && (start === cache.visibleWeek || !cache.pages.has(start));
}

export type CalendarAudience = { group: string; subgroup?: string };

export const calendarAudiencesCodec = {
    parse: (value: string | null) => {
        const audiences = [...new URLSearchParams(value ?? "")]
            .filter(([group]) => group)
            .map(([group, subgroup]) => ({ group, subgroup: subgroup || undefined }));
        return audiences.length ? audiences : undefined;
    },
    format: (audiences: CalendarAudience[]) => new URLSearchParams(audiences.map(({ group, subgroup }) => [group, subgroup ?? ""]))
        .toString() || undefined,
};

export function calendarAudienceFilter(audiences: CalendarAudience[]) {
    const single = audiences.length === 1 ? audiences[0] : undefined;
    return { group: single?.group, subgroup: single?.subgroup, audiences: audiences.length > 1 ? audiences : undefined };
}

export const calendarRoomIdsCodec = {
    parse: (value: string | null) => {
        const ids = [...new Set(new URLSearchParams(value ?? "").getAll("id").filter(Boolean))];
        return ids.length ? ids : undefined;
    },
    format: (ids: string[]) => new URLSearchParams(ids.map((id) => ["id", id])).toString() || undefined,
};

export function calendarRoomFilter(roomIds: string[]) {
    return { siteId: undefined, roomId: undefined, roomIds };
}

export function calendarViewParams(search: string, current: CalendarView, next: CalendarView,
    lastAudiences: CalendarAudience[] = [], lastRoomIds: string[] = []) {
    let params = new URLSearchParams(search);
    if (current === "all" && next !== "all") {
        params.delete("gridBack");
        params.set("gridBack", params.toString());
    }
    if (next === "all" && params.has("gridBack")) {
        params = new URLSearchParams(params.get("gridBack")!);
        params.delete("gridBack");
    } else {
        if (current === "groups" || next === "groups") {
            for (const key of ["teacher", "subject", "site", "room", "rooms"]) params.delete(key);
        }
        if (current === "groups" || next === "groups" || next === "mine") {
            for (const key of ["group", "subgroup", "audiences", "course"]) params.delete(key);
        }
        if (next === "groups") {
            const { group, subgroup, audiences } = calendarAudienceFilter(lastAudiences);
            if (group) params.set("group", group);
            if (subgroup) params.set("subgroup", subgroup);
            if (audiences) params.set("audiences", calendarAudiencesCodec.format(audiences)!);
            const rooms = calendarRoomIdsCodec.format(lastRoomIds);
            if (rooms) params.set("rooms", rooms);
        }
    }
    params.set("view", next);
    return params;
}

export function calendarScopeParams(search: string, view: "groups" | "all" | undefined, filters: Record<string, string | undefined>,
    from?: string, to?: string) {
    const params = new URLSearchParams(search);
    const back = new URLSearchParams(params.get("back") ?? search);
    back.delete("back");
    for (const key of ["group", "subgroup", "audiences", "course", "teacher", "subject", "site", "room", "rooms", "type"]) params.delete(key);
    for (const [key, value] of Object.entries(filters)) {
        if (value) params.set(key, value);
        else params.delete(key);
    }
    if (from && to) {
        params.set("from", from);
        params.set("to", to);
        params.delete("week");
    }
    if (view) params.set("view", view);
    params.set("back", back.toString());
    return params;
}

const PUBLIC_FILTERS = ["group", "course", "subject", "site", "room", "type", "layout"];

export function publicScheduleParams(search: string, from: string, to: string) {
    const current = new URLSearchParams(search);
    const params = new URLSearchParams({ from, to });
    for (const key of PUBLIC_FILTERS) {
        const value = current.get(key);
        if (value) params.set(key, value);
    }
    return params;
}

type RoomLabelFields = {
    name: string;
    roomNumber?: string;
    remote?: boolean;
    site?: { name?: string; address?: string };
};

export function roomLabel(room?: RoomLabelFields, withAddress = false) {
    if (!room) return "";
    const name = room.name.trim();
    if (room.remote) return name;
    const number = room.roomNumber?.trim();
    if (!name && !number) return "";
    const address = room.site?.address?.trim();
    const site = room.site?.name?.trim() || address || "Корпус не указан";
    const numberedName = name.replace(/^ауд(?:итория|\.)?\s*/iu, "").replace(/^№\s*/u, "");
    const caption = number && numberedName.toLocaleLowerCase("ru") === number.toLocaleLowerCase("ru") ? "" : name;
    return [...new Set([site, number && `ауд. ${number}`, caption, withAddress && address].filter(Boolean))].join(" · ");
}

export function calendarRoomOptions(rooms: (RoomLabelFields & { id: string })[] = [], selected: string[], previous?: ReadonlyMap<string, string>) {
    const options = new Map(rooms.map((room) => [room.id, roomLabel(room)]));
    for (const id of selected) {
        if (!options.has(id)) options.set(id, previous?.get(id) ?? id);
    }
    return options;
}

export function publicRoomLabel(room: PublicOption, siteName?: string) {
    return roomLabel({ name: room.name, roomNumber: room.roomNumber, remote: room.id === "schedula-remote",
        site: { name: siteName, address: room.location } });
}

export function eventRoomsLabel(event: Event, withAddress = false) {
    const allocations = event.roomAllocations?.flatMap(({ room, seats }) => {
        const label = roomLabel(room, withAddress);
        return label ? [`${label} (${seats} чел.)`] : [];
    });
    return allocations?.length ? allocations.join(", ") : roomLabel(event.room, withAddress);
}

export function isDepartmentMakeup(event: Event) {
    return event.details?.type === EventType.MAKEUP && !event.details.subjectId && !event.subject?.id && event.departmentId > 0;
}

export function canGoRemote(event: Event, canPublish: boolean, canEdit: boolean) {
    if (event.cycleId || event.lectureHallAssigned || isDepartmentMakeup(event) || !event.room?.id ||
        event.room.remote || event.details?.startMinute === undefined) return false;
    return event.status === EventStatus.DRAFT ? canEdit && !event.departmentId : canPublish && event.status === EventStatus.PUBLISHED;
}

export function eventInstructors(event: Event) {
    return event.assignedInstructors?.length ? event.assignedInstructors : event.details?.instructorId ? [{ id: event.details.instructorId, name: event.instructorName }] : [];
}

export function eventDepartment(event: Event) {
    return event.departmentId ? teachingDepartmentLabel(event.departmentId) : event.details?.department;
}

export function calendarEventTiming(event: Event | PublicEvent) {
    return event.$typeName === "contract.schedula.entity.PublicEvent" ? event : event.details;
}

export function eventFields(event: Event | PublicEvent, compact = false) {
    if (event.$typeName === "contract.schedula.entity.PublicEvent") {
        const address = event.address?.trim();
        const location = event.roomLabel || (event.remote ? event.room : [event.room, event.site].filter(Boolean).join(" · "));
        return {
            date: event.date,
            start: event.startMinute,
            duration: event.durationMinutes,
            kind: event.type,
            remote: event.remote,
            location: (!compact || !event.roomLabel) && !event.remote && address && !location.includes(address)
                ? [location, address].filter(Boolean).join(" · ") : location,
            groups: event.groups.map((group) => ({ group, subgroup: "", course: 0 })),
            courses: [],
            point: "",
            instructor: "",
        };
    }
    const groups = event.details?.audiences ?? [];
    return {
        date: event.details?.date ?? "",
        start: event.details?.startMinute,
        duration: event.details?.durationMinutes,
        kind: event.details?.type ?? EventType.UNSPECIFIED,
        remote: !!event.room?.remote,
        location: eventRoomsLabel(event, !compact),
        groups,
        courses: [...new Set(groups.flatMap(({ course }) => course ? [course] : []))],
        point: event.room?.remote ? "" : event.details?.meetingPoint || event.room?.site?.meetingPoint,
        instructor: compact ? event.instructorName || eventDepartment(event) : [event.instructorName, eventDepartment(event)].filter(Boolean).join(" · "),
    };
}

export function calendarEventsByStart(events: (Event | PublicEvent)[]) {
    const groups = new Map<number | undefined, (Event | PublicEvent)[]>();
    for (const event of events) {
        const start = calendarEventTiming(event)?.startMinute;
        const group = groups.get(start) ?? [];
        group.push(event);
        groups.set(start, group);
    }
    return groups;
}

export function durationLabel(minutes: number) {
    const hours = Math.floor(minutes / 60);
    return [hours && `${hours} ч`, minutes % 60 && `${minutes % 60} мин`].filter(Boolean).join(" ") || "0 мин";
}

export const workloadDragType = "application/x-schedula-workload";

export function workloadFacultyFilter(items: WorkloadItem[], faculty?: string) {
    const options = [...new Set(items.map(item => item.facultyName).filter(Boolean))]
        .sort((a, b) => a.localeCompare(b, "ru", { numeric: true }))
        .map(value => ({ value, label: value }));
    return { options, rows: faculty ? items.filter(item => item.facultyName === faculty) : items };
}

export function workloadSearch(search: string, termId?: string, itemId?: string, resetSeries = false) {
    const params = new URLSearchParams(search);
    if (resetSeries || (termId && params.get("workload") !== termId)) {
        for (const key of ["stream", "gridGroup", "seriesFrom", "seriesTo"]) params.delete(key);
    }
    if (termId) params.set("workload", termId);
    else params.delete("workload");
    if (itemId) params.set("workloadItem", itemId);
    else params.delete("workloadItem");
    return params.toString();
}
