import { useState } from "react";
import type { ComponentProps } from "react";
import { BoxIcon, MapPinIcon, MapPinOffIcon } from "lucide-react";
import { toast } from "sonner";
import { Card } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { Badge } from "@/shared/ui/badge";
import type { Inventory } from "@fesmu/contract/fesmu/entity/v1/inventory.entity_pb";
import { CommonControlState, CommonError } from "@/shared/components/state";
import { CommonModal } from "@/shared/components/modal";
import { useFacilityCapability } from "@/widgets/facilities/facilities-access";
import { formatDate } from "@/features/utils/date";
import { formatMoney } from "@/features/utils/amount";
import { INVENTORY_STATUS_BADGE_VARIANT, INVENTORY_STATUS_LABEL, INVENTORY_TYPE_LABEL, useInventoryItem } from "./Inventory.fn";
import type { useInventory } from "./Inventory.fn";
import { InventoryForm } from "./inventory.form";
import { inventoryClient } from "./inventory.api";
import { responsibleLabel, roomMappingIssue, unmappedLabel } from "./inventory.utils";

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
    const canEdit = useFacilityCapability("inventory-manage");
    return (
        <>
            <CommonControlState {...status}>
                <section className="grid grid-cols-1 gap-4 @min-[45rem]/page:grid-cols-2 *:min-w-0" aria-label="Объекты инвентаря">
                    {list.map(item => (
                        <Card key={item.id} className="portal-action-card gap-4 border-divider p-4 wrap-anywhere">
                            <InventoryListItem item={item} locationLabel={locationLabel(item, labels)} />
                            <div className="mt-auto flex flex-wrap gap-2 border-t border-divider pt-3">
                                <Button aria-describedby={`inventory-${item.id}`} variant="outline" onClick={() => modal.openModal("view", item.id)}>
                                    Подробнее
                                </Button>
                                {canEdit && <>
                                    <Button aria-describedby={`inventory-${item.id}`} variant="secondary" onClick={() => modal.openModal("update", item.id)}>
                                        Изменить
                                    </Button>
                                    <Button aria-describedby={`inventory-${item.id}`} variant="destructive" onClick={() => modal.openModal("delete", item.id)}>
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
                    className={modal.type === "create" || modal.type === "update" ? "@container sm:max-w-[50rem]" : "sm:max-w-lg"}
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
                        <div aria-busy={deleting} className="mt-4 flex flex-wrap justify-end gap-2 border-t border-divider pt-4">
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
    const Heading = expanded ? "h3" : "h2";
    const LocationIcon = item.roomId ? MapPinIcon : MapPinOffIcon;
    return (
        <div className="flex min-w-0 flex-1 flex-col gap-3 wrap-anywhere">
            <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex min-w-0 items-start gap-3">
                    <BoxIcon aria-hidden="true" className="size-11 shrink-0 rounded-full bg-muted p-3 text-brand" />
                    <div className="min-w-0">
                        <Heading id={expanded ? undefined : `inventory-${item.id}`} className="text-lg leading-snug font-semibold tracking-tight">
                            {item.title || "Без названия"}
                        </Heading>
                        <p className="text-sm text-muted-foreground">{INVENTORY_TYPE_LABEL[item.type]}</p>
                    </div>
                </div>
                <Badge className="rounded-full px-3 py-1" variant={INVENTORY_STATUS_BADGE_VARIANT[item.status]}>
                    {INVENTORY_STATUS_LABEL[item.status]}
                </Badge>
            </div>

            {item.description && (
                <p className="whitespace-pre-wrap text-sm text-muted-foreground">{item.description}</p>
            )}

            {(item.inventoryNumber || item.serialNumber) && (
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm tabular-nums">
                    {item.inventoryNumber && <span>Инв. №{item.inventoryNumber}</span>}
                    {item.serialNumber && <span>С/н {item.serialNumber}</span>}
                </div>
            )}

            <div className="flex items-start gap-2 rounded-xl bg-muted p-3 text-sm">
                <LocationIcon aria-hidden="true" className={item.roomId ? "size-5 shrink-0 text-brand" : "size-5 shrink-0 text-warning"} />
                <div className="min-w-0">
                    <p className="font-medium">{locationLabel}</p>
                    {!item.roomId && <p className="mt-1 text-warning">{roomMappingIssue(item)}</p>}
                </div>
            </div>

            <dl className="mt-auto flex flex-wrap justify-between gap-x-4 gap-y-2 text-sm tabular-nums">
                <div className="w-full">
                    <dt className="text-muted-foreground">Ответственный</dt>
                    <dd>{responsibleLabel(item.responsibleUserId, item.responsibleFullName)}</dd>
                </div>
                <div>
                    <dt className="text-muted-foreground">Цена покупки</dt>
                    <dd className="text-base font-medium">{item.purchasePrice === undefined ? "—" : formatMoney(item.purchasePrice)}</dd>
                </div>
                <div>
                    <dt className="text-muted-foreground">Дата покупки</dt>
                    <dd className="text-base">{formatDate("date", item.purchaseDate)}</dd>
                </div>
            </dl>
            {expanded && (
                <dl className="grid gap-2 border-t border-divider pt-3 text-sm tabular-nums">
                    {[
                        ["Создано", formatDate("datetime", item.createdAt)],
                        ["Обновлено", formatDate("datetime", item.updatedAt)],
                    ].map(([label, value]) => (
                        <div key={label} className="flex flex-wrap justify-between gap-x-4">
                            <dt className="text-muted-foreground">{label}</dt>
                            <dd>{value}</dd>
                        </div>
                    ))}
                </dl>
            )}
        </div>
    );
}
