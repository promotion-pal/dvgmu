import { createClient } from "@connectrpc/connect";
import { RoomService, type Site } from "@fesmu/contract/facilities/service/room.service_pb";
import { connectTransport } from "@/shared/config/api";

export const roomClient = createClient(RoomService, connectTransport);

export async function fetchSites(signal: AbortSignal) {
    const sites: Site[] = [];
    let afterId = "";
    do {
        const page = await roomClient.siteFetch({ afterId, limit: 500 }, { signal });
        sites.push(...page.sites);
        afterId = page.nextAfterId;
    } while (afterId);
    return sites;
}
