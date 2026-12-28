import { createAuthenticatedTransport } from "@/shared/lib/connect-transport";
import { ENV } from "@/shared/config/env";
import { createClient } from "@connectrpc/connect";
import { InventoryService } from "@fesmu/contract/fesmu/service/v1/inventory.service_pb";
import type { InventoryEmployeeSearchResponse } from "@fesmu/contract/fesmu/service/v1/inventory.service_pb";
import type { Inventory } from "@fesmu/contract/fesmu/entity/v1/inventory.entity_pb";

export const inventoryClient = createClient(InventoryService, createAuthenticatedTransport(ENV.FACILITIES));

export type InventoryFilter = { roomId?: string; unmapped?: boolean };

export async function fetchInventory(filter: InventoryFilter, signal: AbortSignal): Promise<Inventory[]> {
    const { list } = await inventoryClient.inventoryFetch(filter, { signal });
    if (list.some(item => filter.unmapped && item.roomId || filter.roomId !== undefined && item.roomId !== filter.roomId)) {
        throw new Error("Список инвентаря не соответствует фильтру");
    }
    return list;
}

export async function fetchInventoryRooms(signal: AbortSignal) {
    const { rooms } = await inventoryClient.inventoryRoomFetch({}, { signal });
    return rooms;
}

export function searchInventoryEmployees(
    { query, offset, debounce }: { query: string; offset: number; debounce: boolean },
    done: (page?: InventoryEmployeeSearchResponse) => void,
) {
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(() => {
        inventoryClient.inventoryEmployeeSearch({ query: query.trim(), offset }, { signal }).then(
            page => { if (!signal.aborted) done(page); },
            () => { if (!signal.aborted) done(); },
        );
    }, debounce ? 300 : 0);
    return () => {
        clearTimeout(timer);
        controller.abort();
    };
}
