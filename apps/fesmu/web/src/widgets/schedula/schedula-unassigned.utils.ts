import type { UnassignedVisibilityRow as Row } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { educationGroup } from "./schedula-education-grid.utils";
import { eventTypes } from "./schedula.utils";

export type VisibilityFilter = { faculties: string[]; courses: string[]; groups: string[]; search: string };

export function facultyLabel(row: Row) {
    return row.facultyName || educationGroup(row.group, row.course).faculty || "Без факультета";
}

export function visibilityRows(rows: Row[], { faculties, courses, groups, search }: VisibilityFilter) {
    const query = search.trim().toLowerCase();
    return rows.filter(row =>
        (!faculties.length || faculties.includes(facultyLabel(row))) &&
        (!courses.length || courses.includes(String(row.course))) &&
        (!groups.length || groups.includes(row.group)) &&
        (!query || [row.subjectName, eventTypes[row.type], row.date.split("-").reverse().join(".")]
            .some(value => value?.toLowerCase().includes(query))));
}

export function setVisibility(changed: Set<Row>, rows: Row[], visible: boolean) {
    const next = new Set(changed);
    for (const row of rows) {
        if (row.visible === visible) next.delete(row);
        else next.add(row);
    }
    return next;
}

export function visibilityChanges(changed: Set<Row>) {
    return [...changed].map(({ eventId, group, revision, visible }) => ({ eventId, group, revision, visible: !visible }));
}
