import { educationStarts } from "./schedula-education-grid.utils";
import { type calendarEventsByStart, timeLabel } from "./schedula.utils";
import type { CalendarEvent } from "./schedula-calendar-grid.ui";

export type StartGroup = { start: number; events: CalendarEvent[] };

export function calendarBands(groups: ReturnType<typeof calendarEventsByStart>) {
    const bands = educationStarts.map(() => [] as StartGroup[]);
    for (const [start, events] of groups) {
        if (start === undefined) continue;
        const index = educationStarts.findLastIndex(boundary => start >= boundary);
        bands[Math.max(0, index)].push({ start, events });
    }
    for (const band of bands) band.sort((a, b) => a.start - b.start);
    return bands;
}

export function bandRange(index: number, earliest: number) {
    const start = index === 0 ? Math.min(educationStarts[0], earliest) : educationStarts[index];
    const next = educationStarts[index + 1];
    return next === undefined ? `с ${timeLabel(start)}` : `${timeLabel(start)}–${timeLabel(next)}`;
}

const lessonCountRules = new Intl.PluralRules("ru");

export function lessonCountLabel(count: number) {
    const form = lessonCountRules.select(count);
    return `${count} ${form === "one" ? "пара" : form === "few" ? "пары" : "пар"}`;
}
