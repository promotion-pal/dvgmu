import { useEffect, useState, type ComponentProps, type FC } from "react";
import { BoxIcon, MapPinIcon } from "lucide-react";
import { Card } from "@/shared/ui/card";
import { Badge } from "@/shared/ui/badge";
import type { Inventory } from "@fesmu/contract/fesmu/entity/v1/inventory.entity_pb";
import { CommonControlState } from "@/shared/components/state/control-state";
import { CommonServiceError } from "@/shared/components/state";
import { CommonModal } from "@/shared/components/modal";
import { formatDate } from "@/features/utils/date";
import { formatMoney } from "@/features/utils/amount";
import { fetchRoomInventory, INVENTORY_STATUS_BADGE_VARIANT, INVENTORY_STATUS_LABEL, INVENTORY_TYPE_LABEL } from "./Inventory.fn";
import type { useInventory } from "./Inventory.fn";
import { InventoryForm } from "./inventory.form";

interface InventoryCreateModalProps {
    formProps: ComponentProps<typeof InventoryForm>;
}
const InventoryCreateModal: FC<InventoryCreateModalProps> = ({ formProps }) => {
    return <InventoryForm {...formProps} />;
};

export { InventoryCreateModal };

interface InventoryListProps extends ComponentProps<typeof CommonControlState> {
    list: Inventory[];
    locationLabelById?: Map<bigint, string>;
    inventoryModal: ReturnType<typeof useInventory>["inventoryModal"];
}
const InventoryList: FC<InventoryListProps> = ({ list, locationLabelById, inventoryModal, ...state }) => {
    return (
        <>
            <CommonControlState {...state}>
                <section className="grid md:grid-cols-3 gap-4">
                    {list.map((item) => (
                        <InventoryListItem
                            item={item}
                            key={item.id.toString()}
                            locationLabel={locationLabelById?.get(item.infrastructureId)}
                        />
                    ))}
                </section>
            </CommonControlState>

            <CommonModal
                {...inventoryModal}
                title={inventoryModal.modalConfig[inventoryModal.type].title}
                description={inventoryModal.modalConfig[inventoryModal.type].description}
            >
                {inventoryModal.modalConfig[inventoryModal.type].component}
            </CommonModal>
        </>
    );
};

interface InventoryListItemProps {
    item: Inventory;
    locationLabel?: string;
}
const InventoryListItem: FC<InventoryListItemProps> = ({ item, locationLabel }) => {
    return (
        <Card className="p-4 border border-slate-100 rounded-xl shadow-sm bg-white hover:border-slate-200 transition-colors">
            <div className="flex flex-col gap-3">
                <div className="flex justify-between items-start gap-4">
                    <p className="icon-inline gap-2 font-semibold text-base text-slate-800 tracking-tight">
                        <BoxIcon className="size-4 text-muted-foreground shrink-0" />
                        {item.title || "Без названия"}
                    </p>

                    <Badge variant={INVENTORY_STATUS_BADGE_VARIANT[item.status]}>
                        {INVENTORY_STATUS_LABEL[item.status]}
                    </Badge>
                </div>

                {item.description && (
                    <p className="text-sm text-slate-600 line-clamp-3">{item.description}</p>
                )}

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400">
                    {item.inventoryNumber && <span>Инв. №{item.inventoryNumber}</span>}
                    {item.serialNumber && <span>С/н {item.serialNumber}</span>}
                    <span>{INVENTORY_TYPE_LABEL[item.type]}</span>
                </div>

                {locationLabel && (
                    <p className="icon-inline gap-1.5 text-xs text-slate-400">
                        <MapPinIcon className="size-3 shrink-0" />
                        {locationLabel}
                    </p>
                )}

                <div className="flex items-center justify-between gap-4 text-xs text-slate-400">
                    <span>{formatMoney(item.purchasePrice)}</span>
                    <span>{formatDate("date", item.purchaseDate)}</span>
                </div>
            </div>
        </Card>
    );
};

export { InventoryList };

export function RoomInventory({ infrastructureId }: { infrastructureId: bigint }) {
    const [items, setItems] = useState<Inventory[]>();
    const [error, setError] = useState(false);
    const [version, setVersion] = useState(0);
    useEffect(() => {
        const controller = new AbortController();
        fetchRoomInventory(infrastructureId, controller.signal).then(result => {
            if (!controller.signal.aborted) setItems(result);
        }, () => {
            if (!controller.signal.aborted) setError(true);
        });
        return () => controller.abort();
    }, [infrastructureId, version]);

    return <div className="flex flex-col gap-1.5">
        <p className="text-xs font-medium text-muted-foreground">Инвентарь{items && ` · ${items.length}`}</p>
        <CommonControlState isLoading={!items} isError={error} isEmpty={items?.length === 0}
            error={<CommonServiceError onRetry={() => { setError(false); setVersion(v => v + 1); }} />}
            empty={<p className="text-sm text-muted-foreground">Инвентаря нет</p>}>
            {items?.map(item => (
                <div key={item.id.toString()} className="flex justify-between gap-2 text-sm">
                    <span className="truncate">{item.title}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">{item.inventoryNumber}</span>
                </div>
            ))}
        </CommonControlState>
    </div>;
}
