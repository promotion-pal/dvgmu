import type { Room, RoomRecord, Site } from "@fesmu/contract/facilities/service/room.service_pb";
import { normalize, numberKey, siteName } from "./room-import.model";

export function firstBuilding(sites: Site[]) {
    const matches = sites.filter(site => !site.archived && !site.clinical && siteName(site.name) === "корпус 1");
    return matches.length === 1 ? matches[0] : undefined;
}

export function mapRoomKey(floor: number, label: string) {
    return `${floor}:${numberKey(label)}`;
}

type PlanFloor = { floor: number; rooms: { number: string; name: string; kind: string }[] };

export function mapRooms(records: RoomRecord[], site: Site, floors: PlanFloor[]) {
    const numbered = new Map<string, Set<number>>();
    const named = new Set<string>();
    for (const { floor, rooms } of floors) {
        for (const { number, name, kind } of rooms) {
            if (number) {
                const key = numberKey(number);
                const levels = numbered.get(key) ?? new Set<number>();
                numbered.set(key, levels.add(floor));
            } else if (kind === "room" && name && !name.startsWith("Неподписан")) {
                named.add(mapRoomKey(floor, name === "Биб." ? "Библиотека" : name));
            }
        }
    }

    const rooms = new Map<string, Room>();
    const ambiguous = new Set<string>();
    for (const { room, archived } of records) {
        if (archived || !room || room.siteId !== site.id) continue;
        const number = numberKey(room.roomNumber);
        const levels = numbered.get(number);
        const floor = room.floor ?? (levels?.size === 1 ? [...levels][0] : undefined);
        if (floor === undefined) continue;
        const key = mapRoomKey(floor, number || normalize(room.name));
        if (number ? !levels?.has(floor) : !named.has(key)) continue;
        if (rooms.has(key)) ambiguous.add(key);
        rooms.set(key, room);
    }
    for (const key of ambiguous) rooms.delete(key);
    return rooms;
}

export function mapSelection<T extends { floor: number; title: string }>(
    rooms: ReadonlyMap<string, Room> | undefined, facilityId: string | undefined, item: T | undefined,
) {
    const linked = item && rooms?.get(mapRoomKey(item.floor, item.title.replace(/^ауд\.\s*/iu, "")));
    if (!facilityId) return { facility: linked, selected: item };
    const facility = rooms && Array.from(rooms.values()).find(room => room.id === facilityId);
    return { facility, selected: linked?.id === facilityId ? item : undefined };
}
