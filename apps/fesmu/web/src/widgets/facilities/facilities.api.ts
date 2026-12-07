import { createClient } from "@connectrpc/connect";
import { RoomService, type RoomFetchRequest, type RoomRecord, type Site } from "@fesmu/contract/facilities/service/room.service_pb";
import { connectTransport } from "@/shared/config/api";

export const roomClient = createClient(RoomService, connectTransport);

export async function fetchRooms(filters: Pick<RoomFetchRequest, "purposes" | "ownerships" | "archived" | "typeCodes" | "siteIds">, signal: AbortSignal) {
    const rooms: RoomRecord[] = [];
    let afterId = "";
    do {
        const page = await roomClient.roomFetch({ ...filters, afterId, limit: 500 }, { signal });
        rooms.push(...page.rooms);
        afterId = page.nextAfterId;
    } while (afterId && !signal.aborted);
    return rooms;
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
