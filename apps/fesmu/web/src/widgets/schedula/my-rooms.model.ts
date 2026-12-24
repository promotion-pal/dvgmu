import type { TeachingRoom } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { teachingDepartmentLabel } from "@/shared/config/departments";

export type RoomChoice = { assigned: boolean; capacity: string };
export type RoomEdits = Map<string, RoomChoice>;

export function initialChoice(room: TeachingRoom, department: number): RoomChoice {
    return { assigned: room.departmentIds.includes(department), capacity: room.capacity ? String(room.capacity) : "" };
}

export function selectionChanges(rooms: TeachingRoom[], department: number, edits: RoomEdits) {
    const changes = [];
    const invalid = new Set<string>();
    for (const room of rooms) {
        const choice = edits.get(room.id);
        if (!choice) continue;
        const { assigned, capacity } = choice;
        const original = initialChoice(room, department);
        const seats = assigned && capacity !== original.capacity ? Number(capacity) : undefined;
        if (seats !== undefined && (!/^\d+$/u.test(capacity) || seats < 1 || seats > 2147483647)) {
            invalid.add(room.id);
        } else if (original.assigned !== assigned || (seats !== undefined && seats !== room.capacity)) {
            changes.push({ roomId: room.id, assigned, expectedRevision: room.revision, capacity: seats });
        }
    }
    return { changes, invalid };
}

const normalize = (value: string) => value.toLowerCase().replaceAll("ё", "е").replaceAll("№", "").trim();
export const siteLabel = (room: TeachingRoom) => [room.site, room.address].filter(Boolean).join(" · ") || "Без корпуса";

export function roomRows(rooms: TeachingRoom[], department: number, edits: RoomEdits) {
    return rooms.map(room => {
        const choice = edits.get(room.id) ?? initialChoice(room, department);
        const ids = room.departmentIds.filter(id => id !== department);
        if (choice.assigned) ids.unshift(department);
        const labels = ids.map(teachingDepartmentLabel);
        const site = siteLabel(room);
        const search = normalize([room.number, room.name, site, ...labels].join(" "));
        return { room, choice, labels, site, search };
    });
}

export function filterRooms(rows: ReturnType<typeof roomRows>, query: string, site: string, status: string) {
    const terms = normalize(query).split(/\s+/u);
    return rows.filter(row => (!site || row.site === site) &&
        (status === "all" || (status === "mine" && row.choice.assigned) || (status === "free" && !row.room.departmentIds.length) ||
            (status === "shared" && row.labels.length > 1) || (status === "unknown" && !row.room.capacity)) &&
        terms.every(term => row.search.includes(term)));
}
