import type { Event } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import type { DepartmentLesson } from "@fesmu/contract/schedula/service/schedula.service_pb";

export type ResourceKind = "roomId" | "instructorId";

export function eventResources(e: Event, kind: ResourceKind) {
    const ids = kind === "roomId" ? e.roomAllocations.flatMap(a => a.room ? [a.room.id] : []) : e.assignedInstructors.map(t => t.id);
    const primary = e.details?.[kind];
    return ids.length ? ids : primary ? [primary] : [];
}

export function commonResources(events: Event[], kind: ResourceKind) {
    if (!events.length) return [];
    const first = eventResources(events[0], kind).sort();
    for (const event of events.slice(1)) {
        const ids = eventResources(event, kind).sort();
        if (ids.length !== first.length || ids.some((id, i) => id !== first[i])) return undefined;
    }
    return first;
}

export function assignmentDays(lesson: DepartmentLesson, kind: ResourceKind) {
    const days = new Map<string, Event[]>();
    for (const event of lesson.events) {
        const date = event.details!.date;
        const events = days.get(date) ?? [];
        events.push(event);
        days.set(date, events);
    }
    return [...days.keys()].sort().map(date => {
        const events = days.get(date)!;
        return {
            date, events,
            locked: kind === "roomId" && events.some(e => e.lectureHallAssigned),
            empty: events.every(e => !eventResources(e, kind).length),
        };
    });
}

export function assignmentScope(lesson: DepartmentLesson, kind: ResourceKind, dates: string[]) {
    const selected = new Set(dates);
    const events = lesson.events.filter(e => selected.has(e.details!.date));
    if (!events.length || events.some(e => kind === "roomId" && e.lectureHallAssigned) ||
        new Set(events.map(e => e.details!.date)).size !== selected.size) return;
    return {
        events,
        selectedDates: events.length === lesson.events.length ? [] : [...selected].sort(),
        members: events.map(({ id, revision }) => ({ id, revision })),
    };
}

export function matchesSelection(lesson: DepartmentLesson, expected: Event[]) {
    const revisions = new Map(expected.map(e => [e.id, e.revision]));
    return lesson.events.length === expected.length && lesson.events.every(e => revisions.get(e.id) === e.revision);
}
