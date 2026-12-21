import { mapRoomKey } from "@/widgets/facilities";
import type { Room } from "@fesmu/contract/facilities/service/room.service_pb";
import type { Infrastructure } from "@fesmu/contract/fesmu/entity/v1/infrastructure.entity_pb";
import { matchesSearch, type InfrastructureFilter } from "./infrastructure.filter";

type PlanRoom = { number: string; name: string };
type PlanFloor = { floor: number; rooms: PlanRoom[] };
const roomOrder = new Intl.Collator("ru", { numeric: true });

export function planRoomLabel(room: PlanRoom) {
    const label = room.number || room.name;
    return label === "Биб." ? "Библиотека" : label;
}

export function infrastructureRoomKey(floor: number, label: string) {
    return `${floor}:${label.toLowerCase()}`;
}

export function indexInfrastructureRooms(list: Infrastructure[]) {
    const items = new Map<string, Infrastructure>();
    for (const item of list) {
        items.set(infrastructureRoomKey(item.floor, item.title.replace(/^ауд\.\s*/i, "").trim()), item);
    }
    return items;
}

export function filterInfrastructureMap(
    plan: PlanFloor[],
    items: ReadonlyMap<string, Infrastructure>,
    facilities: ReadonlyMap<string, Room> | undefined,
    filter: InfrastructureFilter,
) {
    const floorOptions = plan.map(({ floor }) => ({ value: floor, label: String(floor) }));
    const floors = filter.floors.filter(floor => floorOptions.some(option => option.value === floor));
    const highlighted = new Set<string>();
    const roomOptions: { value: string; label: string; roomId?: bigint; facilityId?: string }[] = [];
    const query = filter.search.trim().toLowerCase();

    for (const { floor, rooms } of plan) {
        if (floors.length && !floors.includes(floor)) continue;
        for (const room of rooms) {
            const label = planRoomLabel(room);
            if (!label) continue;
            const key = mapRoomKey(floor, label);
            const item = items.get(infrastructureRoomKey(floor, label));
            const facility = facilities?.get(key);
            const itemMatches = item && (filter.location === undefined || item.location === filter.location) && matchesSearch(item, query);
            const facilityMatches = facility && filter.location === undefined &&
                `${facility.roomNumber} ${facility.name} ${facility.description ?? ""}`.toLowerCase().includes(query);
            if ((!itemMatches && !facilityMatches) || highlighted.has(key)) continue;
            highlighted.add(key);
            roomOptions.push({
                value: key,
                label: `${floor} этаж · ${item?.title || [label, facility?.name].filter(Boolean).join(" · ")}`,
                roomId: item?.id,
                facilityId: facility?.id,
            });
        }
    }

    roomOptions.sort((a, b) => roomOrder.compare(a.value, b.value));
    return { floorOptions, floors, highlighted, roomOptions };
}
