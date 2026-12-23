import { CommonFilterChips, CommonFilterSelect, CommonSearchInput } from "@/shared/components/filter";
import { CommonModal } from "@/shared/components/modal";
import { CommonWrapper } from "@/shared/components/wrapper";
import { urlCodec, useUrlState } from "@/features/lib/url-state";
import type { UrlStateSchema } from "@/features/lib/url-state";
import { Button } from "@/shared/ui/button";
import { Card } from "@/shared/ui/card";
import { InfrastructureList, filterInfrastructureMap, indexInfrastructureRooms, useInfrastructure, useInfrastructureFilter } from "@/widgets/infrastructure";
import { LOCATION_COMMON_TYPE_LABEL } from "@/widgets/infrastructure/infrastructure.fn";
import { RoomDetails, mapSelection, useMapRooms } from "@/widgets/facilities";
import { ROUTE } from "@/shared/config/path";
import { CommonServiceError } from "@/shared/components/state";
import { Link } from "react-router-dom";
import { useInventory } from "@/widgets/inventory";
import { LocationCommonType } from "@fesmu/contract/fesmu/enum/v1/location.enum_pb";
import { BoxIcon, ListIcon, PencilIcon, PlusIcon, XIcon } from "lucide-react";
import type { FC } from "react";
import { Suspense, lazy, useEffect, useEffectEvent, useMemo } from "react";

// three.js is heavy; it is loaded only when someone opens the model.
const InfrastructureModel = lazy(() => import("@/widgets/infrastructure/infrastructure.model"));

type InfrastructureView = "list" | "model";
interface ViewState {
    view: InfrastructureView;
    roomId?: number;
    facilityId?: string;
}
const VIEW_SCHEMA: UrlStateSchema<ViewState> = {
    view: { key: "view", codec: urlCodec.oneOf(["list", "model"] as const) },
    facilityId: { key: "facility", codec: urlCodec.text },
    roomId: { key: "room", codec: urlCodec.integer },
};
const VIEW_FALLBACK: ViewState = { view: "list" };

const LOCATION_OPTIONS = Object.entries(LOCATION_COMMON_TYPE_LABEL).map(([value, label]) => ({ value, label }));

export default function InfrastructurePage() {
    const { infrastructureRes, infrastructureModal, activeMenu } = useInfrastructure();
    const { filter, setFilter, floorOptions, filtered } = useInfrastructureFilter(infrastructureRes.list);
    const [{ view, roomId, facilityId }, setView] = useUrlState(VIEW_SCHEMA, VIEW_FALLBACK);

    const map = useMapRooms(view === "model");
    const facilities = map.data?.rooms;
    const itemsByKey = useMemo(() => indexInfrastructureRooms(infrastructureRes.list), [infrastructureRes.list]);
    const mapFilter = useMemo(() => filterInfrastructureMap(map.plan?.floors ?? [], itemsByKey, facilities, filter),
        [map.plan, itemsByKey, facilities, filter]);
    const selectRoom = (id?: bigint, facilityId?: string) =>
        setView(current => ({ ...current, roomId: id !== undefined ? Number(id) : undefined, facilityId }));
    const closeRoom = () => selectRoom();

    const loadRooms = useEffectEvent(infrastructureRes.fetch);
    useEffect(() => {
        void loadRooms();
    }, []);

    const selectedId = roomId !== undefined ? BigInt(roomId) : undefined;
    const { facility, selected } = mapSelection(facilities, facilityId,
        infrastructureRes.list.find(item => item.id === selectedId));

    return (
        <CommonWrapper
            title="Инфраструктура"
            description="Управление помещениями и инфраструктурой"
            action={
                <div className="flex flex-wrap items-center gap-3">
                    <ViewToggle view={view} onChange={(next) => setView((current) => ({ ...current, view: next }))} />
                    <Button type="button" onClick={() => infrastructureModal.openModal("create")}>
                        <PlusIcon />Добавить помещение
                    </Button>
                </div>
            }
            filter={{
                render: {
                    count: infrastructureRes.loading || (view === "model" && map.loading)
                        ? undefined : view === "model" ? mapFilter.highlighted.size : filtered.length,
                    collapsedSummary: [
                        filter.floors.length > 0 && `Этажи ${filter.floors.join(", ")}`,
                        LOCATION_OPTIONS.find((v) => v.value === String(filter.location))?.label,
                    ].filter(Boolean).join(" · "),
                    onReset: filter.search || filter.floors.length || filter.location !== undefined
                        ? () => setFilter({ search: "", floors: [] }) : undefined,
                    search: (
                        <CommonSearchInput
                            value={filter.search}
                            onChange={(search) => setFilter((current) => ({ ...current, search }))}
                            placeholder="Номер или название помещения"
                        />
                    ),
                    children: (
                        <div className="flex flex-wrap items-end gap-4">
                            <CommonFilterChips
                                label="Этаж"
                                options={view === "model" ? mapFilter.floorOptions : floorOptions}
                                value={view === "model" ? mapFilter.floors : filter.floors}
                                onChange={(floors) => setFilter((current) => ({ ...current, floors }))}
                            />

                            <CommonFilterSelect
                                label="Тип помещения"
                                allLabel="Все типы"
                                options={LOCATION_OPTIONS}
                                value={filter.location !== undefined ? String(filter.location) : undefined}
                                onChange={(location) =>
                                    setFilter((current) => ({ ...current, location: location !== undefined ? Number(location) : undefined }))
                                }
                            />
                        </div>
                    ),
                },
            }}
        >
            {view === "list" ? (
                <InfrastructureList
                    activeMenu={activeMenu}
                    infrastructureModal={infrastructureModal}
                    list={filtered}
                    isEmpty={filtered.length === 0}
                    filtered={!infrastructureRes.empty}
                    isLoading={infrastructureRes.loading}
                    isError={!!infrastructureRes.error}
                />
            ) : (
                <div className="grid grid-cols-1 gap-4 @min-[45rem]/page:grid-cols-[minmax(0,1fr)_18.75rem]">
                    <Suspense fallback={<div className="h-[70vh] min-h-105 animate-pulse rounded-xl bg-muted/40" />}>
                        <InfrastructureModel
                            itemsByKey={itemsByKey}
                            highlighted={mapFilter.highlighted}
                            floors={mapFilter.floors}
                            selectedId={selected?.id}
                            facilities={facilities}
                            selectedFacility={facility?.id}
                            onSelect={selectRoom}
                        />
                    </Suspense>

                    <div className="grid min-w-0 grid-cols-1 content-start gap-3 wrap-anywhere">
                        {mapFilter.roomOptions.length > 0 && (
                            <CommonFilterSelect
                                searchable
                                label="Помещение на макете"
                                allLabel="Выберите помещение"
                                options={mapFilter.roomOptions}
                                value={mapFilter.roomOptions.find(option => facility
                                    ? option.facilityId === facility.id
                                    : selected && option.roomId === selected.id)?.value}
                                onChange={(value) => {
                                    const option = mapFilter.roomOptions.find(room => room.value === value);
                                    selectRoom(option?.roomId, option?.facilityId);
                                }}
                            />
                        )}
                        {map.error && <CommonServiceError hint={map.error} onRetry={map.retry} />}
                        {map.loading && <p role="status" className="text-sm text-muted-foreground">Загрузка карточек…</p>}
                        {facility && <Card className="portal-action-card grid gap-3 p-4 transition-colors">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <Link className="text-sm text-brand underline underline-offset-4" to={`${ROUTE.FACILITIES}?room=${encodeURIComponent(facility.id)}`}>Открыть в реестре</Link>
                                <Button type="button" variant="ghost" size="icon" aria-label="Закрыть карточку" onClick={closeRoom}><XIcon /></Button>
                            </div>
                            <RoomDetails room={facility} site={map.data?.site} types={map.data?.types} />
                        </Card>}
                        {selected && facility && <h3 className="text-sm font-medium">Учёт инвентаря</h3>}
                        {(selected || !facility) && <RoomPanel
                            room={selected}
                            onClose={closeRoom}
                            onEdit={(id) => infrastructureModal.openModal("update", id)}
                        />}
                    </div>

                    <CommonModal
                        {...infrastructureModal}
                        title={infrastructureModal.modalConfig[infrastructureModal.type].title}
                        description={infrastructureModal.modalConfig[infrastructureModal.type].description}
                    >
                        {infrastructureModal.modalConfig[infrastructureModal.type].component}
                    </CommonModal>
                </div>
            )}
        </CommonWrapper>
    );
}

const ViewToggle: FC<{ view: InfrastructureView; onChange: (view: InfrastructureView) => void }> = ({ view, onChange }) => {
    const options = [
        { key: "list" as const, label: "Список", icon: ListIcon },
        { key: "model" as const, label: "Макет", icon: BoxIcon },
    ];

    return (
        <div role="group" aria-label="Вид помещений" className="flex flex-wrap gap-2">
            {options.map(({ key, label, icon: Icon }) => (
                <Button key={key} type="button" variant={view === key ? "default" : "outline"}
                    aria-pressed={view === key} onClick={() => onChange(key)}>
                    <Icon />
                    {label}
                </Button>
            ))}
        </div>
    );
};

interface RoomPanelProps {
    room?: ReturnType<typeof useInfrastructure>["infrastructureRes"]["list"][number];
    onClose: () => void;
    onEdit: (id: bigint) => void;
}
const RoomPanel: FC<RoomPanelProps> = ({ room, onClose, onEdit }) => {
    const inventory = useInventory();

    useEffect(() => {
        inventory.fetch();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    if (!room) {
        return (
            <Card className="h-fit p-4 text-sm text-muted-foreground">
                Выберите кабинет на макете или в списке, чтобы увидеть его карточку и инвентарь.
            </Card>
        );
    }

    const items = inventory.list.filter((item) => item.infrastructureId === room.id);

    return (
        <Card className="portal-action-card flex h-fit flex-col gap-3 p-4 transition-colors">
            <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-[1_1_10rem]">
                    <p className="font-semibold text-base">{room.title}</p>
                    <p className="text-xs text-muted-foreground">
                        {[room.floor ? `${room.floor} этаж` : "", room.location !== LocationCommonType.UNSPECIFIED ? LOCATION_COMMON_TYPE_LABEL[room.location] : ""]
                            .filter(Boolean)
                            .join(" · ")}
                    </p>
                </div>
                <div className="flex shrink-0 items-center gap-1 text-muted-foreground">
                    <Button type="button" variant="ghost" size="icon" aria-label="Изменить помещение" onClick={() => onEdit(room.id)}><PencilIcon /></Button>
                    <Button type="button" variant="ghost" size="icon" aria-label="Закрыть карточку" onClick={onClose}><XIcon /></Button>
                </div>
            </div>

            {room.description && <p className="text-sm text-muted-foreground">{room.description}</p>}

            <div className="flex flex-col gap-1.5">
                <p className="text-xs font-medium text-muted-foreground">Инвентарь · {items.length}</p>
                {inventory.error && <CommonServiceError hint="Не удалось загрузить инвентарь" onRetry={inventory.fetch} />}
                {inventory.loading && <p role="status" className="text-xs text-muted-foreground">Загрузка…</p>}
                {!inventory.error && !inventory.loading && items.length === 0 && <p className="text-sm text-muted-foreground">Инвентаря нет</p>}
                {items.map((item) => (
                    <div key={item.id.toString()} className="flex flex-wrap justify-between gap-x-2 gap-y-1 text-sm">
                        <span>{item.title}</span>
                        <span className="text-sm text-muted-foreground tabular-nums">{item.inventoryNumber}</span>
                    </div>
                ))}
            </div>
        </Card>
    );
};
