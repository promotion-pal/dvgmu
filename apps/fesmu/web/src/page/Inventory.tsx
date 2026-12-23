import { CommonWrapper } from "@/shared/components/wrapper";
import { CommonSearchInput, SearchableFilterSelect } from "@/shared/components/filter";
import { CommonServiceError } from "@/shared/components/state";
import { Button } from "@/shared/ui/button";
import { Can } from "@/features/access";
import { PermissionSection } from "@/shared/config/permissions";
import { InventoryList, searchInventory, unmappedLabel, useInventory } from "@/widgets/inventory";
import { PlusIcon } from "lucide-react";
import { useState } from "react";
import { useSearchParams } from "react-router-dom";

export default function InventoryPage() {
    const [params, setParams] = useSearchParams();
    const roomId = params.get("room") ?? undefined;
    const unmapped = params.has("unmapped");
    const state = useInventory({ roomId, unmapped });
    const { list, loading, error, options, labels, rooms, modal } = state;
    const [search, setSearch] = useState("");
    const filteredList = searchInventory(list, search);

    return (
        <CommonWrapper
            title="Инвентарь"
            description="Список объектов инвентаря"
            action={
                <Can section={PermissionSection.INVENTORY}>
                    <Button disabled={!options.length} onClick={() => modal.openModal("create")}>
                        <PlusIcon /> Добавить
                    </Button>
                </Can>
            }
            filter={{
                render: {
                    count: loading || error ? undefined : filteredList.length,
                    children: (
                        <>
                            <CommonSearchInput
                                value={search}
                                onChange={setSearch}
                                placeholder="Номер или название"
                                className="[&_input]:max-w-[calc(100vw-5rem)]"
                            />
                            <SearchableFilterSelect
                                label="Помещение"
                                allLabel="Все помещения"
                                options={[{ value: "", label: unmappedLabel }, ...options]}
                                values={unmapped ? [""] : roomId !== undefined ? [roomId] : []}
                                onChange={([value]) => setParams(value === "" ? { unmapped: "1" } : value ? { room: value } : {})}
                            />
                        </>
                    ),
                },
            }}
        >
            {rooms.error && <CommonServiceError service="помещений" onRetry={rooms.refresh} />}
            {rooms.data?.length === 0 && <p className="mb-4 text-muted-foreground">Нет доступных помещений для назначения.</p>}
            <InventoryList
                list={filteredList}
                state={state}
                roomId={roomId && labels.has(roomId) ? roomId : undefined}
                isLoading={loading}
                isError={error}
                error={<CommonServiceError service="инвентаря" onRetry={state.refresh} />}
                isEmpty={!filteredList.length}
                empty={<p className="text-sm text-muted-foreground">{search.trim() ? "Ничего не найдено" : "Инвентаря нет"}</p>}
            />
        </CommonWrapper>
    );
}
