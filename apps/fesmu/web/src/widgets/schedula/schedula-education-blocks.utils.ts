import type { Audience, Event } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import { EventStatus, EventType } from "@fesmu/contract/schedula/enum/schedule.enum_pb";
import type { EventWorkload, WorkloadItem } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { isCycleType } from "./schedula-cycles.utils";
import { audiencesOverlap } from "./schedula-lecture.utils";
import { dateLabel, eventTypeOptions } from "./schedula.utils";

export type EducationBlock = { first: Event; series: Event[][]; dates: Set<string>; audiences: Audience[] };
export type AudienceFilter = (audience: Audience, event: Event) => boolean;

export function educationTypeOptions(types: Set<EventType>) {
    return eventTypeOptions.filter(option => types.has(option.value)).map(({ value, label }) => ({ value: String(value), label }));
}

export function workloadTypeFilter(items: WorkloadItem[], type?: string) {
    const options = educationTypeOptions(new Set(items.map(item => item.type)));
    return { options, rows: type ? items.filter(item => item.type === Number(type)) : items };
}

export function lectureHallSelection(events: Event[], ids?: string[]) {
    if (!events.length || events.some(e => e.status !== EventStatus.DRAFT || e.details?.type !== EventType.LECTURE ||
        !e.departmentId || e.cycleId || e.details.startMinute === undefined)) return;
    const assigned = (e: Event) => !!(e.lectureHallAssigned || e.room || e.details?.roomId || e.roomAllocations.length);
    const selected = events.filter(e => ids ? ids.includes(e.id) : !assigned(e));
    return { members: selected.map(({ id, revision }) => ({ id, revision })), replacesRoom: selected.some(assigned) };
}

export function groupBlocks(events: Event[], groups: string[], inPeriod?: AudienceFilter) {
    const byLesson = new Map<string, Map<string, Event[]>>();
    const audiences = (event: Event) => event.details!.audiences.filter(a => groups.includes(a.group) && (!inPeriod || inPeriod(a, event)));
    for (const event of events) {
        const d = event.details!;
        const id = event.seriesId || event.id;
        const visible = audiences(event).map(a => [a.group, a.subgroup, a.course]).sort();
        if (!visible.length) continue;
        const isolated = event.cycleId || isCycleType(d.type) || !d.subjectId;
        const key = JSON.stringify([d.termId, d.startMinute, d.durationMinutes, d.type, d.subjectId, event.departmentId || d.department,
            event.status, visible, isolated ? id : ""]);
        const lesson = byLesson.get(key) ?? new Map<string, Event[]>();
        const series = lesson.get(id) ?? [];
        series.push(event);
        lesson.set(id, series);
        byLesson.set(key, lesson);
    }

    const blocks: EducationBlock[] = [];
    for (const lesson of byLesson.values()) {
        const parallel: EducationBlock[] = [];
        for (const series of lesson.values()) series.sort((a, b) => a.details!.date.localeCompare(b.details!.date));
        for (const series of [...lesson.values()].sort(([a], [b]) => a.details!.date.localeCompare(b.details!.date))) {
            let block = parallel.find(b => series.every(e => !b.dates.has(e.details!.date)));
            if (!block) {
                block = { first: series[0], series: [], dates: new Set(), audiences: audiences(series[0]) };
                parallel.push(block);
            }
            block.series.push(series);
            for (const e of series) block.dates.add(e.details!.date);
        }
        blocks.push(...parallel);
    }

    const lanes: EducationBlock[][] = [];
    blocks.sort((a, b) => a.first.details!.startMinute! - b.first.details!.startMinute! || b.first.details!.durationMinutes - a.first.details!.durationMinutes);
    for (const block of blocks) {
        const lane = lanes.find(l => {
            const last = l.at(-1)!.first.details!;
            return last.startMinute! + last.durationMinutes <= block.first.details!.startMinute!;
        });
        if (lane) lane.push(block); else lanes.push([block]);
    }
    return lanes;
}

export function seriesDates(events: Event[]) {
    const first = dateLabel(events[0].details!.date);
    return events.length === 1 ? first : first + " – " + dateLabel(events.at(-1)!.details!.date) + " · дат " + events.length;
}

export function workloadCandidates(block: EducationBlock, selected: WorkloadItem[]) {
    return block.series.flatMap(([event]) => {
        const info = event.details!;
        return selected.some(row => row.subjectId === info.subjectId && row.type === info.type &&
            (row.draftHours > 0 || row.publishedHours > 0) && row.audiences.some(a => info.audiences.some(b => audiencesOverlap(a, b))))
            ? [event.id] : [];
    });
}

export function matchedWorkload(selected: WorkloadItem[], workloads: (EventWorkload | undefined)[]) {
    return selected.filter(row => workloads.some(w => w?.item?.id === row.id || w?.items.some(item => item.id === row.id)));
}
