import { createClient } from "@connectrpc/connect";
import { RoomService, type RoomFetchRequest, type RoomRecord, type Site } from "@fesmu/contract/facilities/service/room.service_pb";
import { connectTransport } from "@/shared/config/api";

export const roomClient = createClient(RoomService, connectTransport);

export async function fetchRooms(filters: Pick<RoomFetchRequest, "purposes" | "ownerships" | "archived" | "typeCodes" | "siteIds" | "floors">, signal: AbortSignal) {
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
