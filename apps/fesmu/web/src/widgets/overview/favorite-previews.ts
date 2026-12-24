import type { LibraryItem, Manual } from "../../features/library/library.types";
import type { Hall } from "../schedule/schedule_hall/schedule_hall.schema";
import { buildHallOptions, freeIntervals } from "../schedule/schedule_hall/schedule_hall.utils.ts";

type Publication = Pick<LibraryItem, "id" | "title" | "createdAt"> | Pick<Manual, "id" | "title" | "status" | "publishedAt">;

export function latestPublications(entries: Publication[]) {
  return entries
    .filter(entry => !("status" in entry) || entry.status === "published")
    .map(entry => ({
      id: entry.id, title: entry.title,
      date: "status" in entry ? entry.publishedAt : entry.createdAt,
    }))
    .sort((a, b) => (b.date?.getTime() ?? 0) - (a.date?.getTime() ?? 0) ||
      b.id.localeCompare(a.id, "en", { numeric: true }));
}

export function remainingHallSlots(halls: Hall[], day: string, clock: string) {
  return buildHallOptions(halls).flatMap(({ hall, title }) => {
    if (hall.unavailable || hall.calendarHidden) return [];
    const slot = freeIntervals(hall, day).find(interval => interval.end > clock);
    if (!slot) return [];
    return [{ id: hall.id, title, start: slot.start > clock ? slot.start : clock, end: slot.end }];
  }).sort((a, b) => a.start.localeCompare(b.start) || b.end.localeCompare(a.end) ||
    a.title.localeCompare(b.title, "ru", { numeric: true }));
}
