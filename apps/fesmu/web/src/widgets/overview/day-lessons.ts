import type { Event } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import { ChangeType, EventStatus } from "@fesmu/contract/schedula/enum/schedule.enum_pb";

export function dayLessons(events: Event[], day: string, personal: boolean) {
  return events
    .filter((item) => item.details?.date === day && !(personal && item.status === EventStatus.CANCELLED))
    .sort((a, b) => (a.details?.startMinute ?? Infinity) - (b.details?.startMinute ?? Infinity));
}

const campusDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Vladivostok" });
const campusClock = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Vladivostok",
  hourCycle: "h23",
  hour: "2-digit",
  minute: "2-digit",
});

export function lessonTime(now = Date.now()) {
  const [hour, minute] = campusClock.format(now).split(":").map(Number);
  return { date: campusDate.format(now), minute: hour * 60 + minute };
}

export function lessonPreview(events: Event[], { date, minute }: ReturnType<typeof lessonTime>) {
  const current = events.filter(({ status, change, details, unassignedPreview }) => {
    const scheduled = status === EventStatus.PUBLISHED || (status === EventStatus.DRAFT && unassignedPreview);
    if (!scheduled || change === ChangeType.CANCEL || details?.date !== date) return false;
    const { startMinute: start, durationMinutes: duration } = details;
    return start !== undefined && start >= 0 && start <= minute && minute < start + duration && start + duration <= 1440;
  });
  const limit = 3;
  const last = current.at(-1);
  const end = last ? Math.max(limit, events.indexOf(last) + 1) : limit;
  const visible = events.slice(0, end);
  while (visible.length > limit) {
    const inactive = visible.findIndex((event) => !current.includes(event));
    visible.splice(Math.max(0, inactive), 1);
  }
  return { visible, current };
}
