import { CommonWrapper } from "@/shared/components/wrapper";
import { CommonFilterSelect, CommonSearchInput } from "@/shared/components/filter";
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
    const roomId = params.get("room")?.trim() || undefined;
    const unmapped = !roomId && ["", "1", "true"].includes(params.get("unmapped") ?? "0");
    const state = useInventory({ roomId, unmapped });
    const { list, loading, error, options, labels, rooms, modal } = state;
    const [search, setSearch] = useState("");
    const filteredList = searchInventory(list, search);
    const filtered = !!search.trim() || !!roomId || unmapped;

    return (
        <CommonWrapper
            title="Инвентарь"
            description="Список объектов инвентаря"
            action={
                <Can section={PermissionSection.INVENTORY}>
                    <Button className="dark:border-input" disabled={!options.length} onClick={() => modal.openModal("create")}>
                        <PlusIcon />Добавить объект
                    </Button>
                </Can>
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
                    collapsedSummary: unmapped ? unmappedLabel : roomId ? labels.get(roomId) ?? roomId : undefined,
                    onReset: filtered ? () => {
                        setSearch("");
                        setParams({});
                    } : undefined,
                    children: (
                        <CommonFilterSelect
                            searchable
                            wrap
                            className="w-[min(100%,18rem)]"
                            label="Помещение"
                            allLabel="Все помещения"
                            options={[{ value: "", label: unmappedLabel }, ...options]}
                            value={unmapped ? "" : roomId}
                            onChange={value => setParams(value === "" ? { unmapped: "1" } : value ? { room: value } : {})}
                        />
                    ),
                },
            }}
        >
            {rooms.error && <CommonServiceError service="помещений" onRetry={rooms.refresh} />}
            {rooms.data?.length === 0 && <p role="status" className="mb-4 rounded-xl bg-muted p-3 text-warning">Нет доступных помещений для назначения.</p>}
            <InventoryList
                list={filteredList}
                state={state}
                roomId={roomId && labels.has(roomId) ? roomId : undefined}
                isLoading={loading}
                isError={error}
                error={<CommonServiceError service="инвентаря" onRetry={state.refresh} />}
                isEmpty={!filteredList.length}
                filtered={filtered}
            />
        </CommonWrapper>
    );
}
