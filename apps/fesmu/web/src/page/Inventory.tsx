import { CommonWrapper } from "@/shared/components/wrapper";
import { CommonServiceError } from "@/shared/components/state";
import { CommonSearchInput } from "@/shared/components/filter";
import { InventoryList, useInventory } from "@/widgets/inventory";
import { InfrastructurePicker, useInfrastructure } from "@/widgets/infrastructure";
import { Button } from "@/shared/ui/button";
import { PlusIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

export default function InventoryPage() {
    const { fetch, list, loading, error, empty, inventoryModal } = useInventory();
    const { infrastructureRes } = useInfrastructure();

    const [selectedLocationId, setSelectedLocationId] = useState<bigint | undefined>();
    const [search, setSearch] = useState("");

    useEffect(() => {
        fetch();
        infrastructureRes.fetch();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const locationLabelById = useMemo(
        () => new Map(infrastructureRes.list.map((item) => [item.id, item.title])),
        [infrastructureRes.list],
    );

    const filteredList = useMemo(() => {
        const query = search.trim().toLowerCase();

        return list.filter((item) => {
            if (selectedLocationId !== undefined && item.infrastructureId !== selectedLocationId) return false;

            if (!query) return true;
            return (
                item.inventoryNumber?.toLowerCase().includes(query) ||
                item.serialNumber?.toLowerCase().includes(query) ||
                item.title?.toLowerCase().includes(query)
            );
        });
    }, [list, selectedLocationId, search]);

    return (
        <CommonWrapper
            title="Инвентарь"
            description="Список объектов инвентаря"
            action={
                <Button onClick={() => inventoryModal.openModal("create")}><PlusIcon />Добавить объект</Button>
            }
            filter={{
                render: {
                    count: loading || error ? undefined : filteredList.length,
                    search: (
                        <CommonSearchInput
                            value={search}
                            onChange={setSearch}
                            placeholder="Поиск по ШК, серийному номеру или названию"
                        />
                    ),
                    collapsedSummary: selectedLocationId !== undefined ? locationLabelById.get(selectedLocationId) : undefined,
                    onReset: search || selectedLocationId !== undefined ? () => {
                        setSearch("");
                        setSelectedLocationId(undefined);
                    } : undefined,
                    children: (
                        <div className="flex flex-col gap-1">
                            <span className="text-sm font-medium text-muted-foreground">Помещение</span>
                            <InfrastructurePicker
                                list={infrastructureRes.list}
                                value={selectedLocationId}
                                onChange={setSelectedLocationId}
                            />
                        </div>
                    ),
                },
            }}
        >
            {infrastructureRes.error && <CommonServiceError hint="Не удалось загрузить помещения" onRetry={infrastructureRes.fetch} />}
            <InventoryList
                list={filteredList}
                locationLabelById={locationLabelById}
                inventoryModal={inventoryModal}
                isLoading={loading}
                isError={!!error}
                isEmpty={filteredList.length === 0}
                filtered={!empty}
            />
        </CommonWrapper>
    )
}
