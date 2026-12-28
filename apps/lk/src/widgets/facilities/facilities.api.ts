import { create, equals } from "@bufbuild/protobuf";
import { Code, ConnectError, createClient } from "@connectrpc/connect";
import { RoomService, RoomSchema, RoomProfileSchema, type Room, type RoomPlacement, type RoomFetchRequest, type RoomRecord, type Site } from "@fesmu/contract/facilities/service/room.service_pb";
import { createAuthenticatedTransport } from "@/shared/lib/connect-transport";
import { ENV } from "@/shared/config/env";

export const roomClient = createClient(RoomService, createAuthenticatedTransport(ENV.FACILITIES));

export async function saveRoom(room: Room, placement: Pick<RoomPlacement, "siteId" | "address" | "floor" | "roomNumber">, record?: RoomRecord, departmentIds?: number[]) {
    if (!record?.room?.profile && room.profile && equals(RoomProfileSchema, room.profile, create(RoomProfileSchema))) {
        room = create(RoomSchema, { ...room, profile: undefined });
    }
    try {
        const save = room.profile ? roomClient.roomProfileSave : roomClient.roomSave;
        await save({ room, placement, equipment: { names: room.equipment }, expectedRevision: record?.revision ?? 0n, departmentId: departmentIds?.length === 1 ? departmentIds[0] : undefined });
        return true;
    } catch (cause) {
        const code = ConnectError.from(cause).code;
        if (room.profile && code === Code.Unimplemented) {
            throw new ConnectError("Карточка не сохранена. Для записи профиля требуется обновить сервис помещений.", code);
        }
        if (code !== Code.Aborted) throw cause;
        const latest = await roomClient.roomByID({ id: room.id }).catch(() => undefined);
        if (!latest?.room) return false;
        const ids = latest.room.departments?.ids ?? [];
        const sameDepartment = !departmentIds || (ids.length === departmentIds.length && ids.every(id => departmentIds.includes(id)));
        return latest.archived === (record?.archived ?? false) && sameDepartment &&
            equals(RoomSchema, create(RoomSchema, { ...latest.room, departments: undefined }), room);
    }
}

export async function fetchRooms(filters: Partial<Pick<RoomFetchRequest, "purposes" | "ownerships" | "archived" | "typeCodes" | "siteIds" | "floors" | "roomIds">>, signal: AbortSignal) {
    const rooms: RoomRecord[] = [];
    let afterId = "";
    let availableFloors: number[] = [];
    do {
        const includeAvailableFloors = !afterId;
        const page = await roomClient.roomFetch({ ...filters, afterId, limit: 500, includeAvailableFloors }, { signal });
        if (includeAvailableFloors) availableFloors = page.availableFloors;
        rooms.push(...page.rooms);
        afterId = page.nextAfterId;
    } while (afterId && !signal.aborted);
    return { rooms, availableFloors };
}

export async function fetchSites(signal: AbortSignal) {
    const sites: Site[] = [];
    let afterId = "";
    do {
        const page = await roomClient.siteFetch({ afterId, limit: 500 }, { signal });
        sites.push(...page.sites);
        afterId = page.nextAfterId;
    } while (afterId && !signal.aborted);
    return sites;
}
