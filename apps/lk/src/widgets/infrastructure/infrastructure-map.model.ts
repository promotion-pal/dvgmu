import type { Room } from "@fesmu/contract/facilities/service/room.service_pb";
import type { Mesh, Raycaster } from "three";
import { mapRoomKey, matchesSearch, planRoomLabel } from "../facilities/room-map.model";

type PlanFloor = { floor: number; rooms: { number: string; name: string; kind: string }[] };

const roomOrder = new Intl.Collator("ru", { numeric: true });

type LabelBounds = Pick<DOMRect, "left" | "right" | "top" | "bottom">;

export function visibleLabels(labels: { bounds: LabelBounds; priority: number }[]) {
    const visible = new Set<LabelBounds>();
    for (const { bounds } of labels.sort((a, b) => b.priority - a.priority)) {
        if (bounds.right <= bounds.left || bounds.bottom <= bounds.top) continue;
        if ([...visible].some(other => bounds.left < other.right && bounds.right > other.left &&
            bounds.top < other.bottom && bounds.bottom > other.top)) continue;
        visible.add(bounds);
    }
    return visible;
}

export function pickMapRoom<T extends { mesh: Mesh; facility?: Pick<Room, "id"> }>(raycaster: Raycaster, rooms: T[]) {
    const visible = rooms.filter(room => room.mesh.parent?.visible);
    const hit = raycaster.intersectObjects(visible.map(room => room.mesh), false)[0];
    return hit && visible.find(room => room.mesh === hit.object && room.facility);
}

export function filterInfrastructureMap(
    plan: PlanFloor[],
    facilities: ReadonlyMap<string, Room> | undefined,
    filter: { search: string; floors: number[]; typeCodes: string[] },
    selectedId?: string,
) {
    const floorOptions = plan.map(({ floor }) => ({ value: floor, label: String(floor) }));
    const floors = filter.floors.filter(floor => floorOptions.some(option => option.value === floor));
    const highlighted = new Set<string>();
    const options: { value: string; label: string }[] = [];
    for (const { floor, rooms } of plan) {
        if (floors.length && !floors.includes(floor)) continue;
        for (const shape of rooms) {
            const label = planRoomLabel(shape);
            if (!label) continue;
            const key = mapRoomKey(floor, label);
            const room = facilities?.get(key);
            if (!room || highlighted.has(key) || !matchesSearch(room, filter.search)) continue;
            if (filter.typeCodes.length && !filter.typeCodes.includes(room.typeCode ?? "")) continue;
            highlighted.add(key);
            options.push({ value: room.id, label: [`${floor} этаж`, room.roomNumber, room.name].filter(Boolean).join(" · ") });
        }
    }

    options.sort((a, b) => roomOrder.compare(a.label, b.label));
    const visibleSelection = options.some(option => option.value === selectedId);
    return { floorOptions, floors, highlighted, options, visibleSelection };
}
