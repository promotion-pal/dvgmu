import { useCallback, useEffect, useMemo, useReducer, useState } from "react";
import type { Inventory } from "@fesmu/contract/fesmu/entity/v1/inventory.entity_pb";
import { InventoryStatus, InventoryType } from "@fesmu/contract/fesmu/enum/v1/inventory.enum_pb";
import { useCommonModal } from "@/shared/components/modal";
import { zodResolver } from "@hookform/resolvers/zod";
import type { z } from "zod";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { fetchInventory, fetchInventoryRooms, inventoryClient } from "./inventory.api";
import type { InventoryFilter } from "./inventory.api";
import { inventoryCreateSchema, inventoryEditSchema, type inventorySchema } from "./inventory.schema";
import { inventoryDefaults, inventoryPayload, roomOptions } from "./inventory.utils";

const INVENTORY_TYPE_LABEL: Record<InventoryType, string> = {
    [InventoryType.UNSPECIFIED]: "Не указано",
    [InventoryType.EQUIPMENT]: "Оборудование",
    [InventoryType.FURNITURE]: "Мебель",
    [InventoryType.ELECTRONICS]: "Электроника",
    [InventoryType.OTHER]: "Прочее",
};

const INVENTORY_STATUS_LABEL: Record<InventoryStatus, string> = {
    [InventoryStatus.UNSPECIFIED]: "Не указано",
    [InventoryStatus.IN_USE]: "В эксплуатации",
    [InventoryStatus.IN_STORAGE]: "На складе",
    [InventoryStatus.UNDER_REPAIR]: "На ремонте",
    [InventoryStatus.WRITTEN_OFF]: "Списано",
};

const INVENTORY_STATUS_BADGE_VARIANT: Record<InventoryStatus, "default" | "secondary" | "destructive" | "outline"> = {
    [InventoryStatus.UNSPECIFIED]: "outline",
    [InventoryStatus.IN_USE]: "default",
    [InventoryStatus.IN_STORAGE]: "secondary",
    [InventoryStatus.UNDER_REPAIR]: "destructive",
    [InventoryStatus.WRITTEN_OFF]: "outline",
};

function useInventoryRequest<T>(load: (signal: AbortSignal) => Promise<T>) {
    const [revision, refresh] = useReducer(value => value + 1, 0);
    const [result, setResult] = useState<{ load: typeof load; revision: number; data?: T; error: boolean }>();

    useEffect(() => {
        const controller = new AbortController();
        const { signal } = controller;
        load(signal).then(
            data => { if (!signal.aborted) setResult({ load, revision, data, error: false }); },
            () => { if (!signal.aborted) setResult({ load, revision, error: true }); },
        );
        return () => controller.abort();
    }, [load, revision]);

    const current = result?.load === load && result.revision === revision ? result : undefined;
    return { data: current?.data, loading: !current, error: !!current?.error, refresh };
}

export function useInventoryList({ roomId, unmapped }: InventoryFilter) {
    const load = useCallback((signal: AbortSignal) => fetchInventory({ roomId, unmapped }, signal), [roomId, unmapped]);
    const { data, ...state } = useInventoryRequest(load);
    return { list: data ?? [], ...state };
}

export function useInventoryItem(id: bigint) {
    const load = useCallback(async (signal: AbortSignal) => {
        const { entity } = await inventoryClient.inventoryByID({ id }, { signal });
        if (entity?.id !== id) throw new Error("Объект не найден");
        return entity;
    }, [id]);
    return useInventoryRequest(load);
}

export function useInventory(filter: InventoryFilter) {
    const inventory = useInventoryList(filter);
    const rooms = useInventoryRequest(fetchInventoryRooms);
    const options = useMemo(() => roomOptions(rooms.data ?? []), [rooms.data]);
    const labels = useMemo(() => new Map(options.map(room => [room.value, room.label])), [options]);
    const [selection, setSelection] = useState<InventoryFilter & { id?: bigint }>({});
    const modal = useCommonModal<"view" | "create" | "update" | "delete">({
        fnOpen: id => setSelection({ ...filter, id }),
    });
    if (modal.open && (selection.roomId !== filter.roomId || selection.unmapped !== filter.unmapped)) {
        modal.closeModal();
    }

    return {
        ...inventory, rooms, options, labels,
        modal: {
            ...modal, id: selection.id,
            onSaved: () => {
                modal.setModal(current => current === modal.state ? { ...current, isOpen: false } : current);
                inventory.refresh();
            },
        },
    };
}

export function useInventoryForm(onSaved: () => void, item?: Inventory, roomId?: string) {
    const form = useForm<z.input<typeof inventorySchema>, unknown, z.output<typeof inventorySchema>>({
        resolver: zodResolver(item ? inventoryEditSchema(item.responsibleUserId) : inventoryCreateSchema),
        defaultValues: inventoryDefaults(item, roomId),
    });

    const handleSubmit = form.handleSubmit(async values => {
        const payload = inventoryPayload(values, item);
        if ("updateMask" in payload && !payload.updateMask.paths.length) {
            onSaved();
            return;
        }
        try {
            const response = item
                ? await inventoryClient.inventoryUpdate({
                    ...payload, id: item.id,
                    responsibleUserId: payload.responsibleUserId === item.responsibleUserId ? undefined : payload.responsibleUserId,
                })
                : await inventoryClient.inventoryCreate(payload);

            if (!response.success) {
                toast.error(response.message || "Не удалось сохранить объект инвентаря");
                return;
            }
            toast.success(item ? "Изменения сохранены" : "Объект добавлен в инвентарь");
            onSaved();
        } catch (error) {
            toast.error(error instanceof Error ? error.message : "Не удалось сохранить объект инвентаря");
        }
    });
    return { form, handleSubmit };
}

export {
    INVENTORY_TYPE_LABEL,
    INVENTORY_STATUS_LABEL,
    INVENTORY_STATUS_BADGE_VARIANT,
};
