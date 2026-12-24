import type { Room, RoomRecord, Site } from "@fesmu/contract/facilities/service/room.service_pb";
import { normalize, numberKey, siteName } from "@/shared/lib/room-labels";

export function firstBuilding(sites: Site[]) {
    const matches = sites.filter(site => !site.archived && !site.clinical && siteName(site.name) === "корпус 1");
    return matches.length === 1 ? matches[0] : undefined;
}

export function mapRoomKey(floor: number, label: string) {
    return `${floor}:${numberKey(label)}`;
}

type PlanRoom = { number: string; name: string; kind: string };
type PlanFloor = { floor: number; rooms: PlanRoom[] };

export function planRoomLabel({ number, name, kind }: PlanRoom) {
    if (number) return number;
    if (kind !== "room" || name.startsWith("Неподписан")) return "";
    return name === "Биб." ? "Библиотека" : name;
}

export function matchesSearch(room: Room, query: string) {
    return !query || normalize(`${room.roomNumber} ${room.name} ${room.description ?? ""}`).includes(normalize(query));
}

export function mapRooms(records: RoomRecord[], site: Site, floors: PlanFloor[]) {
    const numbered = new Map<string, Set<number>>();
    const named = new Set<string>();
    for (const { floor, rooms } of floors) {
        for (const shape of rooms) {
            const label = planRoomLabel(shape);
            if (!label) continue;
            if (shape.number) {
                const key = numberKey(label);
                const levels = numbered.get(key) ?? new Set<number>();
                numbered.set(key, levels.add(floor));
            } else {
                named.add(mapRoomKey(floor, label));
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
        if (floor === undefined || (site.floors && !site.floors.numbers.includes(floor))) continue;
        const key = mapRoomKey(floor, number || normalize(room.name));
        if (number ? !levels?.has(floor) : !named.has(key)) continue;
        if (rooms.has(key)) ambiguous.add(key);
        rooms.set(key, room);
    }
    for (const key of ambiguous) rooms.delete(key);
    return rooms;
}

export function mapSelection(rooms: ReadonlyMap<string, Room> | undefined, facilityId?: string) {
    return facilityId ? rooms && Array.from(rooms.values()).find(room => room.id === facilityId) : undefined;
}
