import type { ComponentProps, FC } from "react";
import { BoxIcon, MapPinIcon } from "lucide-react";
import { Card } from "@/shared/ui/card";
import { Badge } from "@/shared/ui/badge";
import type { Inventory } from "@fesmu/contract/fesmu/entity/v1/inventory.entity_pb";
import { CommonControlState } from "@/shared/components/state/control-state";
import { CommonModal } from "@/shared/components/modal";
import { formatDate } from "@/features/utils/date";
import { formatMoney } from "@/features/utils/amount";
import { INVENTORY_STATUS_BADGE_VARIANT, INVENTORY_STATUS_LABEL, INVENTORY_TYPE_LABEL } from "./Inventory.fn";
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
                <section className="portal-kpis">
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
        <Card className="gap-3 p-4 wrap-anywhere">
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
                <p className="text-sm text-muted-foreground">{item.description}</p>
            )}

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
                {item.inventoryNumber && <span>Инв. №{item.inventoryNumber}</span>}
                {item.serialNumber && <span>С/н {item.serialNumber}</span>}
                <span>{INVENTORY_TYPE_LABEL[item.type]}</span>
            </div>

            {locationLabel && (
                <p className="icon-inline gap-1.5 text-sm text-muted-foreground">
                    <MapPinIcon className="size-4 shrink-0" />
                    {locationLabel}
                </p>
            )}

            <div className="mt-auto flex flex-wrap items-center justify-between gap-x-4 gap-y-1 tabular-nums text-muted-foreground">
                <span>{formatMoney(item.purchasePrice)}</span>
                <span>{formatDate("date", item.purchaseDate)}</span>
            </div>
        </Card>
    );
};

export { InventoryList };
