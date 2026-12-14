import type { Audience } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import type { WorkloadItem } from "@fesmu/contract/schedula/service/schedula.service_pb";

export function eventAcademicHours(placementHours?: number, duration?: number, academicDurations?: number[]) {
    return placementHours ?? ((academicDurations?.indexOf(duration ?? 0) ?? -1) + 1);
}

export const workloadRemaining = (row: WorkloadItem) => row.plannedHours - row.draftHours - row.publishedHours;
export const workloadGroups = (row: WorkloadItem) => row.audiences.map(a => a.subgroup ? `${a.group} / ${a.subgroup}` : a.group).join(", ");

export function selectedLectureRows(choices: WorkloadItem[], primary: WorkloadItem, stream: string | null) {
    const ids = new Set(stream?.split(","));
    return ids.has(primary.id) ? [primary, ...choices.filter(row => row !== primary && ids.has(row.id))] : [];
}

export function lectureAttendanceLabel(counts: number[]) {
    const total = counts.reduce((sum, count) => sum + count, 0);
    if (counts.includes(0)) return total ? `${total} чел. + группы без данных` : "численность неизвестна";
    return `${total} чел.`;
}

export function workloadWithRemainingFirst(items: WorkloadItem[]) {
    return items.toSorted((a, b) => Number(workloadRemaining(b) > 0) - Number(workloadRemaining(a) > 0));
}

export function audiencesOverlap(a: Audience, b: Audience) {
    return a.group === b.group && (!a.subgroup || !b.subgroup || a.subgroup === b.subgroup);
}

export function incompatible(row: WorkloadItem, selected: WorkloadItem[]) {
    if (row.audiences.length + selected.reduce((total, item) => total + item.audiences.length, 0) > 50) {
        return "В одном занятии допускается до 50 групп и подгрупп";
    }
    for (const other of selected) {
        if (other.hoursPerClass !== row.hoursPerClass || other.durationMinutes !== row.durationMinutes) return "Другая длительность";
        if (other.dateTo < row.dateFrom || other.dateFrom > row.dateTo) return "Периоды нагрузки не пересекаются";
        if (other.audiences.some(a => row.audiences.some(b => audiencesOverlap(a, b)))) {
            return "Группа уже выбрана";
        }
    }
    return "";
}
