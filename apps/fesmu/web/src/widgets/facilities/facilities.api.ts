import { create, equals } from "@bufbuild/protobuf";
import { Code, ConnectError, createClient } from "@connectrpc/connect";
import { RoomService, RoomSchema, RoomProfileSchema, type Room, type RoomPlacement, type RoomFetchRequest, type RoomRecord, type Site } from "@fesmu/contract/facilities/service/room.service_pb";
import { SchedulaService } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { connectTransport } from "@/shared/config/api";

export const roomClient = createClient(RoomService, connectTransport);
const schedulaClient = createClient(SchedulaService, connectTransport);

export async function saveRoom(room: Room, placement: Pick<RoomPlacement, "siteId" | "address" | "floor" | "roomNumber">, record?: RoomRecord, departmentId?: number) {
    if (!record?.room?.profile && room.profile && equals(RoomProfileSchema, room.profile, create(RoomProfileSchema))) {
        room = create(RoomSchema, { ...room, profile: undefined });
    }
    try {
        const save = room.profile ? roomClient.roomProfileSave : roomClient.roomSave;
        await save({ room, placement, equipment: { names: room.equipment }, expectedRevision: record?.revision ?? 0n, departmentId });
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
        const sameDepartment = departmentId === undefined || (departmentId === 0 ? ids.length === 0 : ids.length === 1 && ids[0] === departmentId);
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

export async function fetchRoomImport(file: File, signal: AbortSignal) {
    if (!/\.xlsx$/iu.test(file.name) || file.name.startsWith("~$")) throw new Error("Выберите книгу «ЭКРАН» в формате .xlsx.");
    if (file.size === 0 || file.size > 700 * 1024) throw new Error("Размер книги должен быть от 1 байта до 700 КиБ.");
    const content = new Uint8Array(await file.arrayBuffer());
    signal.throwIfAborted();
    return schedulaClient.roomImportPreview({ fileName: file.name, content }, { signal });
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
