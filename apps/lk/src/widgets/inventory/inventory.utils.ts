import type { Inventory } from "@fesmu/contract/fesmu/entity/v1/inventory.entity_pb";
import type { InventoryRoom } from "@fesmu/contract/fesmu/service/v1/inventory.service_pb";
import { timestampDate, timestampFromDate } from "@bufbuild/protobuf/wkt";
import type { InventorySchema } from "./inventory.schema";

export const unmappedLabel = "Помещение не сопоставлено";

export function responsibleLabel(id: bigint | string, fullName?: string) {
    if (!id) return "Не назначен";
    return fullName ? `${fullName} · ID ${id}` : `ID ${id}`;
}

export function roomMappingIssue(item: Inventory) {
    return item.roomMappingIssue || "Нет подтверждённой привязки к помещению";
}

export function roomOptions(rooms: InventoryRoom[]) {
    const counts = new Map<string, number>();
    const options = rooms.map(room => {
        const label = [
            room.siteName || room.siteId,
            room.floor !== undefined && `${room.floor} эт.`,
            room.roomNumber,
            room.name !== room.roomNumber && room.name,
        ].filter(Boolean).join(" · ");
        counts.set(label, (counts.get(label) ?? 0) + 1);
        return { value: room.id, label };
    });
    for (const option of options) {
        if (!option.label || (counts.get(option.label) ?? 0) > 1) {
            option.label = [option.label, option.value].filter(Boolean).join(" · ");
        }
    }
    return options.sort((a, b) => a.label.localeCompare(b.label, "ru", { numeric: true }));
}

export type RoomOptions = ReturnType<typeof roomOptions>;

export function searchInventory(list: Inventory[], search: string) {
    const query = search.trim().toLowerCase();
    return query ? list.filter(item => [item.inventoryNumber, item.serialNumber, item.title]
        .some(value => value.toLowerCase().includes(query))) : list;
}

const purchaseDateInput = (item?: Inventory) =>
    item?.purchaseDate ? timestampDate(item.purchaseDate).toLocaleDateString("sv-SE") : "";

export function inventoryDefaults(item?: Inventory, roomId?: string) {
    if (!item) return { roomId };
    return {
        title: item.title,
        description: item.description,
        inventoryNumber: item.inventoryNumber,
        serialNumber: item.serialNumber,
        purchasePrice: item.purchasePrice,
        purchaseDate: purchaseDateInput(item),
        roomId: item.roomId,
        responsibleUserId: item.responsibleUserId ? String(item.responsibleUserId) : "",
        status: item.status,
        type: item.type,
    };
}

export function inventoryPayload(values: InventorySchema, item?: Inventory) {
    const payload = {
        ...values,
        title: values.title === item?.title ? values.title : values.title.trim(),
        inventoryNumber: values.inventoryNumber === item?.inventoryNumber ? values.inventoryNumber : values.inventoryNumber.trim(),
        roomId: values.roomId !== item?.roomId ? values.roomId : undefined,
        responsibleUserId: values.responsibleUserId ? BigInt(values.responsibleUserId) : 0n,
        purchaseDate: values.purchaseDate === purchaseDateInput(item) ? item?.purchaseDate
            : values.purchaseDate ? timestampFromDate(new Date(`${values.purchaseDate}T00:00:00`)) : undefined,
    };
    if (!item) return payload;

    const paths = [
        ["title", "title"], ["inventoryNumber", "inventory_number"], ["description", "description"],
        ["serialNumber", "serial_number"], ["purchasePrice", "purchase_price"], ["purchaseDate", "purchase_date"],
        ["responsibleUserId", "responsible_user_id"], ["status", "status"], ["type", "type"],
    ] as const;
    const changed = paths.filter(([key]) => payload[key] !== item[key]).map(([, path]) => path);
    return { ...payload, updateMask: { paths: payload.roomId ? [...changed, "room_id"] : changed } };
}
