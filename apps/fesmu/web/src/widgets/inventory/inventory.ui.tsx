import { useState } from "react";
import type { ComponentProps } from "react";
import { BoxIcon, MapPinIcon } from "lucide-react";
import { toast } from "sonner";
import { Card } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { Badge } from "@/shared/ui/badge";
import type { Inventory } from "@fesmu/contract/fesmu/entity/v1/inventory.entity_pb";
import { CommonControlState, CommonError } from "@/shared/components/state";
import { CommonModal } from "@/shared/components/modal";
import { useCan } from "@/features/access";
import { PermissionSection } from "@/shared/config/permissions";
import { formatDate } from "@/features/utils/date";
import { formatMoney } from "@/features/utils/amount";
import { INVENTORY_STATUS_BADGE_VARIANT, INVENTORY_STATUS_LABEL, INVENTORY_TYPE_LABEL, useInventoryItem } from "./Inventory.fn";
import type { useInventory } from "./Inventory.fn";
import { InventoryForm } from "./inventory.form";
import { inventoryClient } from "./inventory.api";
import { roomMappingIssue, unmappedLabel } from "./inventory.utils";

type InventoryState = ReturnType<typeof useInventory>;

function locationLabel(item: Inventory, labels: InventoryState["labels"]) {
    if (!item.roomId) return unmappedLabel;
    return labels.get(item.roomId) ?? `Помещение · ${item.roomId}`;
}

const titles = {
    create: "Добавление объекта инвентаря",
    view: "Объект инвентаря",
    update: "Редактирование объекта инвентаря",
    delete: "Удалить объект инвентаря?",
};

interface InventoryListProps extends ComponentProps<typeof CommonControlState> {
    list: Inventory[];
    state: InventoryState;
    roomId?: string;
}

export function InventoryList({ list, state, roomId, ...status }: InventoryListProps) {
    const { labels, modal, options } = state;
    const canEdit = useCan(PermissionSection.INVENTORY);
    return (
        <>
            <CommonControlState {...status}>
                <section className="portal-kpis">
                    {list.map(item => (
                        <Card key={item.id} className="min-w-0 gap-3 p-4 wrap-anywhere">
                            <InventoryListItem item={item} locationLabel={locationLabel(item, labels)} />
                            <div className="mt-auto flex flex-wrap gap-2">
                                <Button size="sm" variant="outline" onClick={() => modal.openModal("view", item.id)}>
                                    Подробнее
                                </Button>
                                {canEdit && <>
                                    <Button size="sm" variant="secondary" onClick={() => modal.openModal("update", item.id)}>
                                        Изменить
                                    </Button>
                                    <Button size="sm" variant="destructive" onClick={() => modal.openModal("delete", item.id)}>
                                        Удалить
                                    </Button>
                                </>}
                            </div>
                        </Card>
                    ))}
                </section>
            </CommonControlState>

            {modal.open && (modal.type === "view" || canEdit) && (
                <CommonModal open onOpenChange={modal.onOpenChange} title={titles[modal.type]}
                    description={modal.type === "delete" ? "Это действие нельзя отменить." : ""}>
                    {modal.type === "create"
                        ? <InventoryForm options={options} roomId={roomId} onSaved={modal.onSaved} />
                        : modal.id !== undefined && <InventoryDetails state={state} id={modal.id} />}
                </CommonModal>
            )}
        </>
    );
}

function InventoryDetails({ state, id }: { state: InventoryState; id: bigint }) {
    const { data: item, loading, error, refresh } = useInventoryItem(id);
    const { modal, labels, options } = state;
    const [deleting, setDeleting] = useState(false);

    const remove = async () => {
        setDeleting(true);
        try {
            const response = await inventoryClient.inventoryDelete({ id });
            if (!response.success) {
                toast.error(response.message || "Не удалось удалить объект");
                return;
            }
            toast.success("Объект удалён");
            modal.onSaved();
        } catch {
            toast.error("Не удалось удалить объект");
        } finally {
            setDeleting(false);
        }
    };

    return (
        <CommonControlState isLoading={loading} isError={error} isEmpty={false}
            error={<CommonError title="Не удалось загрузить объект" onRetry={refresh} />}>
            {item && (modal.type === "update"
                ? <InventoryForm item={item} options={options} onSaved={modal.onSaved} />
                : <>
                    <InventoryListItem item={item} locationLabel={locationLabel(item, labels)} expanded />
                    {modal.type === "delete" && (
                        <div className="mt-4 flex justify-end gap-2">
                            <Button variant="outline" onClick={modal.closeModal} disabled={deleting}>Отмена</Button>
                            <Button variant="destructive" onClick={remove} disabled={deleting}>Удалить</Button>
                        </div>
                    )}
                </>
            )}
        </CommonControlState>
    );
}

interface InventoryListItemProps {
    item: Inventory;
    locationLabel: string;
    expanded?: boolean;
}

function InventoryListItem({ item, locationLabel, expanded }: InventoryListItemProps) {
    return (
        <div className="flex flex-1 flex-col gap-3 wrap-anywhere">
            <div className="flex flex-wrap items-start justify-between gap-2">
                <p className="icon-inline min-w-0 gap-2 text-base font-semibold tracking-tight">
                    <BoxIcon className="size-4 shrink-0 text-brand" />
                    {item.title || "Без названия"}
                </p>
                <Badge variant={INVENTORY_STATUS_BADGE_VARIANT[item.status]}>
                    {INVENTORY_STATUS_LABEL[item.status]}
                </Badge>
            </div>

            {item.description && (
                <p className="whitespace-pre-wrap text-sm text-muted-foreground">{item.description}</p>
            )}

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
                {item.inventoryNumber && <span>Инв. №{item.inventoryNumber}</span>}
                {item.serialNumber && <span>С/н {item.serialNumber}</span>}
                <span>{INVENTORY_TYPE_LABEL[item.type]}</span>
            </div>

            <p className="icon-inline gap-1.5 text-sm text-muted-foreground">
                <MapPinIcon className="size-4 shrink-0" />
                {locationLabel}
            </p>
            {!item.roomId && <p className="text-sm text-muted-foreground">{roomMappingIssue(item)}</p>}

            <div className="mt-auto flex flex-wrap items-center justify-between gap-x-4 gap-y-1 tabular-nums text-muted-foreground">
                <span>{item.purchasePrice === undefined ? "—" : formatMoney(item.purchasePrice)}</span>
                <span>{formatDate("date", item.purchaseDate)}</span>
            </div>
            {expanded && (
                <div className="text-sm">
                    <p>Ответственный (ID) · {item.responsibleUserId ? String(item.responsibleUserId) : "—"}</p>
                    <p>Создано · {formatDate("datetime", item.createdAt)}</p>
                    <p>Обновлено · {formatDate("datetime", item.updatedAt)}</p>
                </div>
            )}
        </div>
    );
}
