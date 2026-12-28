import type { Event } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import { EventType, Recurrence } from "@fesmu/contract/schedula/enum/schedule.enum_pb";
import type { DepartmentLesson } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { eventTime, weekdayOf, weekdays, weekName } from "./schedula-planner.utils";
import { dateLabel } from "./schedula.utils";

function slot(event: Event) {
    const d = event.details;
    if (!d?.date || d.startMinute === undefined || !d.subjectId || !d.audiences.length ||
        event.cycleId || d.type === EventType.CYCLE || d.type === EventType.CLINICAL_CYCLE) return;
    const groups = d.audiences.map(a => JSON.stringify([a.course, a.group, a.subgroup])).sort();
    return JSON.stringify([d.termId, event.status, event.departmentId, d.subjectId, d.type,
        weekdayOf(d.date), d.startMinute, d.durationMinutes, groups]);
}

export function departmentBlocks(lessons: DepartmentLesson[]) {
    const blocks: DepartmentLesson[][] = [];
    const slots = new Map<string, { lessons: DepartmentLesson[]; dates: Set<string> }[]>();
    for (const lesson of lessons) {
        const key = slot(lesson.events[0]);
        if (!key || lesson.events.some(e => slot(e) !== key)) {
            blocks.push([lesson]);
            continue;
        }
        const parallel = slots.get(key) ?? [];
        let block = parallel.find(b => lesson.events.every(e => !b.dates.has(e.details!.date)));
        if (!block) {
            block = { lessons: [], dates: new Set() };
            parallel.push(block);
            slots.set(key, parallel);
            blocks.push(block.lessons);
        }
        block.lessons.push(lesson);
        for (const e of lesson.events) block.dates.add(e.details!.date);
    }
    for (const block of blocks) {
        block.sort((a, b) => a.events[0].details!.date.localeCompare(b.events[0].details!.date));
    }
    return blocks;
}

export function blockRecurrence(block: DepartmentLesson[]) {
    const rhythm = block[0].events[0].recurrence;
    return block.every(l => l.events[0].recurrence === rhythm) ? rhythm : Recurrence.WEEKLY;
}

const countRules = new Intl.PluralRules("ru");
const shortDate = (date: string) => date.slice(8) + "." + date.slice(5, 7);

export function departmentTime(events: Event[]) {
    const first = events[0];
    if (events.length === 1) return dateLabel(first.details!.date) + " · " + eventTime(first);
    const dates = events.map(e => e.details!.date).sort();
    const form = countRules.select(events.length);
    const count = events.length + (form === "one" ? " занятие" : form === "few" ? " занятия" : " занятий");
    return [weekdays[weekdayOf(dates[0])], eventTime(first), shortDate(dates[0]) + "–" + shortDate(dates.at(-1)!), count].join(" · ");
}

export function lessonTime(lesson: DepartmentLesson) {
    const rhythm = lesson.events.length > 1 && weekName(lesson.events[0].recurrence);
    return departmentTime(lesson.events) + (rhythm ? " · " + rhythm : "");
}
