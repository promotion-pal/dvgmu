import { EventType } from "@fesmu/contract/schedula/enum/schedule.enum_pb";
import type { Event } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import type { Cycle, CycleSchedule, CycleTiming, WorkloadItem } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { teachingDayEnd, teachingDayStart } from "./schedula-placement.utils";
import { audiencesOverlap, workloadRemaining } from "./schedula-lecture.utils";
import { addDays, isSunday } from "./schedula.utils";

export const maxCycleHours = 16;
const shortDateFormat = new Intl.DateTimeFormat("ru-RU", { day: "2-digit", month: "2-digit", timeZone: "UTC" });
const dayFormat = new Intl.DateTimeFormat("ru-RU", { weekday: "short", day: "2-digit", month: "2-digit", timeZone: "UTC" });
export const cycleDayLabel = (date: string) => dayFormat.format(new Date(date + "T00:00:00Z"));
export const cycleShortDate = (date: string) => shortDateFormat.format(new Date(date + "T00:00:00Z"));
export const isCycleType = (type: EventType) => type === EventType.CYCLE || type === EventType.CLINICAL_CYCLE;

type Timing = Pick<CycleTiming, "date" | "hours" | "startMinute">;
export type CycleTimingPlan = Pick<CycleSchedule, "date" | "startMinute" | "hoursPerDay"> & {
    overrides: Timing[]; dates?: string[]; fixedDuration?: number;
};

export function savedCycleDays(cycle?: Cycle) {
    const duration = cycle?.days[0]?.event?.details?.durationMinutes;
    const fixedDuration = duration && duration % 45 !== 0 ? duration : undefined;
    const overrides = new Map(cycle?.schedule?.overrides.map(o => [o.date, o.hours]));
    const days = cycle?.days.flatMap(({ event }) => {
        const details = event?.details;
        if (!event || !details) return [];
        const hours = fixedDuration ? overrides.get(details.date) ?? 0 : details.durationMinutes / 45;
        return [{ event, details, hours }];
    }) ?? [];
    return { days, fixedDuration, placedHours: days.reduce((sum, day) => sum + day.hours, 0) };
}

export function cycleScheduleInput({ date, startMinute, hoursPerDay, overrides, dates }: CycleTimingPlan) {
    return { date, startMinute, hoursPerDay, overrides, dates };
}

export function cycleHoursLimit(plan: CycleTimingPlan) {
    return plan.fixedDuration ? Math.min(maxCycleHours, Math.floor(plan.fixedDuration / 45)) : maxCycleHours;
}

export function cycleDates(item: Pick<WorkloadItem, "dateFrom" | "dateTo">, remaining: number, plan: CycleTimingPlan, holidays: Set<string>) {
    const days: { date: string; hours: number; start: number }[] = [];
    if (!plan.date || plan.date < item.dateFrom || plan.date > item.dateTo || isSunday(plan.date) || holidays.has(plan.date)) return { days, fits: false };
    const overrides = new Map(plan.overrides.map((override) => [override.date, override]));
    const limit = cycleHoursLimit(plan);
    let valid = remaining > 0 && Number.isInteger(plan.hoursPerDay) && plan.hoursPerDay >= 1 && plan.hoursPerDay <= limit &&
        Number.isInteger(plan.startMinute) && plan.startMinute >= teachingDayStart && plan.startMinute < teachingDayEnd;
    for (let date = plan.date; remaining > 0 && date <= item.dateTo; date = addDays(date, 1)) {
        const saved = plan.dates?.[days.length];
        if (saved !== undefined) {
            if (saved < date || saved > item.dateTo || (!days.length && saved !== plan.date) || isSunday(saved) || holidays.has(saved)) {
                return { days, fits: false, blockedDate: saved };
            }
            date = saved;
        }
        if (isSunday(date) || holidays.has(date)) continue;
        const override = overrides.get(date);
        const hours = override?.hours ?? Math.min(remaining, plan.hoursPerDay);
        const start = override?.startMinute ?? plan.startMinute;
        if (!Number.isInteger(hours) || hours < 1 || hours > limit || hours > remaining ||
            !Number.isInteger(start) || start < teachingDayStart || start + (plan.fixedDuration ?? hours * 45) > teachingDayEnd) valid = false;
        days.push({ date, hours, start });
        remaining -= hours;
    }
    return { days, fits: valid && remaining === 0 };
}

export function cyclePlanAt(plan: CycleTimingPlan, date: string, saved?: CycleTimingPlan): CycleTimingPlan {
    if (date === plan.date) return plan;
    const original = saved?.date === date ? saved : undefined;
    return { ...plan, date, overrides: plan.fixedDuration && original ? original.overrides : [], dates: original?.dates };
}

export function canStartCycle(items: WorkloadItem[], plan: CycleTimingPlan, holidays: Set<string>,
    isBusy: (item: WorkloadItem, date: string) => boolean, placedHours: number) {
    const datesByHours = new Map<number, string[]>();
    return items.length > 0 && items.every(item => {
        if (plan.date < item.dateFrom) return false;
        const hours = placedHours + workloadRemaining(item);
        let dates = datesByHours.get(hours);
        if (!dates) {
            const { days, fits } = cycleDates(item, hours, plan, holidays);
            if (!fits) return false;
            dates = days.map(day => day.date);
            datesByHours.set(hours, dates);
        }
        return dates.at(-1)! <= item.dateTo && !dates.some(date => isBusy(item, date));
    });
}

export function availableCycleStarts(items: WorkloadItem[], plan: CycleTimingPlan, holidays: Set<string>,
    isBusy: (item: WorkloadItem, date: string) => boolean, placedHours: number, saved?: CycleTimingPlan) {
    const [first, ...others] = items;
    if (!first) return [];
    let from = first.dateFrom;
    let to = first.dateTo;
    for (const item of others) {
        if (item.dateFrom > from) from = item.dateFrom;
        if (item.dateTo < to) to = item.dateTo;
    }
    const starts: string[] = [];
    for (let date = from; date <= to; date = addDays(date, 1)) {
        const candidate = cyclePlanAt(plan, date, saved);
        if (canStartCycle(items, candidate, holidays, isBusy, placedHours)) starts.push(date);
    }
    return starts;
}

export function cycleWorkloadKey(item: WorkloadItem) {
    return JSON.stringify([item.termId, item.semester, item.subjectId, item.departmentId, item.type, item.plannedHours, item.hoursPerClass, workloadRemaining(item)]);
}

export function availableCycleWorkload(items: WorkloadItem[], placedIds: ReadonlySet<string>) {
    const groups = new Map<string, WorkloadItem[]>();
    for (const item of items) {
        if (placedIds.has(item.id) || workloadRemaining(item) <= 0) continue;
        const key = cycleWorkloadKey(item);
        const group = groups.get(key);
        if (group) group.push(item);
        else groups.set(key, [item]);
    }
    return groups;
}

export function cycleGroupBlocker(item: WorkloadItem, selected: WorkloadItem[]) {
    const remaining = workloadRemaining(item);
    if (remaining <= 0) return "Распределено";
    if (selected.some(other => workloadRemaining(other) !== remaining)) return "Другой остаток часов";
    const audiences = selected.flatMap(other => other.audiences);
    if (audiences.length + item.audiences.length > 50) return "До 50 групп и подгрупп в цикле";
    if (item.audiences.some(a => audiences.some(b => audiencesOverlap(a, b)))) {
        return "Группа уже выбрана";
    }
    if (selected.some(other => item.dateTo < other.dateFrom || item.dateFrom > other.dateTo)) {
        return "Периоды нагрузки не пересекаются";
    }
    return "";
}

export function cycleDayDates(cycle: Cycle) {
    return [...new Set(cycle.days.flatMap(({ event }) => event?.details?.date ? [event.details.date] : []))].sort();
}

export function cycleDateRange(cycle: Cycle) {
    const dates = cycleDayDates(cycle);
    const first = dates[0];
    if (!first) return;
    const last = dates.at(-1)!;
    return first === last ? cycleShortDate(first) : `${cycleShortDate(first)}-${cycleShortDate(last)}`;
}

export function commonCycleDates(cycles: Cycle[]) {
    const [first, ...others] = cycles.map(cycle => new Set(cycleDayDates(cycle)));
    return first ? [...first].filter(date => others.every(dates => dates.has(date))) : [];
}

export type CycleResourceInput = {
    instructorId?: string;
    roomIds?: string[];
    overrides?: { eventId: string; instructorId?: string; rooms?: { ids: string[] } }[];
};

export function assignCycleResource(resources: CycleResourceInput, { day, kind }: { day?: string; kind: "teacher" | "rooms" }, ids?: string[]): CycleResourceInput {
    const { instructorId, roomIds, overrides = [] } = resources;
    if (!day) return {
        instructorId: kind === "teacher" ? ids?.[0] ?? "" : instructorId,
        roomIds: kind === "rooms" ? ids ?? [] : roomIds,
        overrides,
    };
    const previous = overrides.find(override => override.eventId === day);
    const next = {
        eventId: day,
        instructorId: kind === "teacher" ? ids && (ids[0] ?? "") : previous?.instructorId,
        rooms: kind === "rooms" ? ids && { ids } : previous?.rooms,
    };
    const remaining = overrides.filter(override => override.eventId !== day);
    if (next.instructorId !== undefined || next.rooms !== undefined) remaining.push(next);
    return { instructorId, roomIds, overrides: remaining };
}

export function peakCycleAttendance(events: Event[], assessed?: Record<string, { expectedAttendance: number }>) {
    const dates = new Map<string, { minute: number; count: number }[]>();
    for (const { id, details } of events) {
        const count = assessed?.[id]?.expectedAttendance ?? details?.expectedAttendance;
        if (!count || details?.startMinute === undefined) return undefined;
        const changes = dates.get(details.date) ?? [];
        changes.push({ minute: details.startMinute, count },
            { minute: details.startMinute + details.durationMinutes, count: -count });
        dates.set(details.date, changes);
    }
    let peak = 0;
    for (const changes of dates.values()) {
        let current = 0;
        for (const change of changes.sort((a, b) => a.minute - b.minute || a.count - b.count)) {
            current += change.count;
            peak = Math.max(peak, current);
        }
    }
    return peak;
}

export function jointCycleResources(item: Cycle, source?: Cycle): CycleResourceInput {
    const current: CycleResourceInput = item.resources ?? {};
    if (!source?.resources || item.confirmed) return current;
    const defaults = source.resources;
    let result: CycleResourceInput = {
        instructorId: defaults.instructorId || current.instructorId,
        roomIds: defaults.roomIds.length ? defaults.roomIds : current.roomIds,
        overrides: current.overrides,
    };
    const byDate = new Map(source.days.map(({ event }) => [event?.details?.date, event?.id]));
    const overrides = new Map(defaults.overrides.map(o => [o.eventId, o]));
    for (const { event } of item.days) {
        if (!event?.details) continue;
        const from = overrides.get(byDate.get(event.details.date) ?? "");
        const own = current.overrides?.find(o => o.eventId === event.id);
        if (from?.instructorId !== undefined && own?.instructorId === undefined && from.instructorId !== result.instructorId)
            result = assignCycleResource(result, { day: event.id, kind: "teacher" }, [from.instructorId]);
        if (from?.rooms && !own?.rooms && !sameRoomIds(from.rooms.ids, result.roomIds))
            result = assignCycleResource(result, { day: event.id, kind: "rooms" }, from.rooms.ids);
    }
    return result;
}

function sameRoomIds(first: string[] = [], second: string[] = []) {
    return first.length === second.length && first.every((id, i) => id === second[i]);
}

export function sameCycleResources(a: CycleResourceInput, b: CycleResourceInput) {
    return (a.instructorId ?? "") === (b.instructorId ?? "") && sameRoomIds(a.roomIds, b.roomIds) &&
        (a.overrides?.length ?? 0) === (b.overrides?.length ?? 0) && (a.overrides ?? []).every(o => {
            const other = b.overrides?.find(v => v.eventId === o.eventId);
            return other && o.instructorId === other.instructorId && !!o.rooms === !!other.rooms && sameRoomIds(o.rooms?.ids, other.rooms?.ids);
        });
}
