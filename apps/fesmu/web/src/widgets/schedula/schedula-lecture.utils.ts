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

function overlaps(a: WorkloadItem["audiences"][number], b: WorkloadItem["audiences"][number]) {
    return a.group === b.group && (!a.subgroup || !b.subgroup || a.subgroup === b.subgroup);
}

export function incompatible(row: WorkloadItem, selected: WorkloadItem[]) {
    if (row.audiences.length + selected.reduce((total, item) => total + item.audiences.length, 0) > 50) {
        return "В одном занятии допускается до 50 групп и подгрупп";
    }
    for (const other of selected) {
        if (other.hoursPerClass !== row.hoursPerClass || other.durationMinutes !== row.durationMinutes) return "Другая длительность";
        if (other.dateTo < row.dateFrom || other.dateFrom > row.dateTo) return "Периоды нагрузки не пересекаются";
        if (other.audiences.some(a => row.audiences.some(b => overlaps(a, b)))) {
            return "Группа уже выбрана";
        }
    }
    return "";
}

export type SavedRow = { id: string; revision: number; groups: string };
export function restoreLectureRows(choices: WorkloadItem[], saved: SavedRow[]) {
    const selected: WorkloadItem[] = [];
    const notices: string[] = [];
    const byId = new Map(choices.map(row => [row.id, row]));
    // Keep unchanged rows first when a registry edit makes two positions incompatible.
    const ordered = saved.slice().sort((a, b) => Number(byId.get(a.id)?.revision !== a.revision)
        - Number(byId.get(b.id)?.revision !== b.revision));
    for (const prev of ordered) {
        const row = byId.get(prev.id);
        if (!row) {
            notices.push(prev.groups + " — позиция недоступна для этой лекции.");
            continue;
        }
        const reason = row.revision !== prev.revision && workloadRemaining(row) < row.hoursPerClass
            ? "Недостаточно часов" : incompatible(row, selected);
        if (reason) notices.push(workloadGroups(row) + " — " + reason + ".");
        else selected.push(row);
    }
    return { selected, notices };
}
