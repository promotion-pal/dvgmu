import { Suspense, lazy, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { ArrowUpRightIcon, BoxIcon, ListIcon, MapPinIcon, XIcon } from "lucide-react";
import { CommonFilter, CommonFilterChips, CommonFilterMultiSelect, CommonFilterSelect, CommonSearchInput } from "@/shared/components/filter";
import { CommonError, CommonServiceError } from "@/shared/components/state";
import { FacilitiesWrapper } from "@/widgets/facilities/facilities-wrapper";
import { Button } from "@/shared/ui/button";
import { Card } from "@/shared/ui/card";
import { ROUTER } from "@/shared/config/path";
import { FacilityPermission } from "@/widgets/facilities/facilities-access";
import { fetchBasicMap, mapSelection, RoomDetails, RoomDirectory, RoomInventory, useMapRooms } from "@/widgets/facilities";
import { filterInfrastructureMap } from "@/widgets/infrastructure/infrastructure-map.model";
import { useRoomFilter } from "@/widgets/facilities/room-filter";

const InfrastructureModel = lazy(() => import("@/widgets/infrastructure/infrastructure.model"));
type View = "list" | "model" | "basic";
const loadingMap = <div role="status" className="grid h-[60dvh] min-h-80 place-items-center rounded-2xl bg-muted text-sm text-muted-foreground">Загрузка макета…</div>;

export default function InfrastructurePage() {
    const [params, setParams] = useSearchParams();
    const rawView = params.get("view");
    const view: View = rawView === "list" || rawView === "model" ? rawView : "basic";
    const facilityId = params.get("facility") || undefined;
    const setView = (next: View, id?: string) => {
        const search = new URLSearchParams(params);
        search.set("view", next);
        if (id) search.set("facility", id); else search.delete("facility");
        search.delete("room");
        setParams(search, { replace: true });
    };
    const toggle = <div role="group" aria-label="Вид инфраструктуры" className="flex max-w-full flex-wrap gap-1 rounded-3xl bg-muted p-1">
        {([ ["list", "Список", ListIcon], ["model", "Макет", BoxIcon], ["basic", "Карта", MapPinIcon] ] as const).map(([key, label, Icon]) =>
            <Button key={key} type="button" variant={view === key ? "default" : "ghost"} aria-pressed={view === key} onClick={() => setView(key)}><Icon />{label}</Button>)}
    </div>;
    return <FacilityPermission capability="rooms-read">
        {view === "list" ? <RoomDirectory viewToggle={toggle} /> : view === "basic" ? <BasicMap toggle={toggle} /> : <BuildingMap facilityId={facilityId} onSelect={id => setView("model", id)} toggle={toggle} />}
    </FacilityPermission>;
}

function BasicMap({ toggle }: { toggle: React.ReactNode }) {
    const [map, setMap] = useState<Awaited<ReturnType<typeof fetchBasicMap>>>();
    const [failed, setFailed] = useState(false);
    const [version, setVersion] = useState(0);
    const [floor, setFloor] = useState<number>();
    const [selected, setSelected] = useState<string>();
    useEffect(() => {
        const controller = new AbortController();
        fetchBasicMap(controller.signal).then(result => { if (!controller.signal.aborted) setMap(result); }, () => { if (!controller.signal.aborted) setFailed(true); });
        return () => controller.abort();
    }, [version]);
    const current = floor ?? map?.floors[0]?.floor;
    const selectRoom = (id?: string) => { const room = id && map?.rooms.get(id); if (room) setFloor(room.floor); setSelected(id); };
    return <FacilitiesWrapper title="Карта помещений" icon={<MapPinIcon aria-hidden="true" />} description={map && `Учебный корпус № ${map.building}`} actions={toggle}>
        {failed ? <CommonError title="Не удалось загрузить карту" onRetry={() => { setFailed(false); setVersion(v => v + 1); }} /> : !map ? loadingMap : current === undefined ? <p role="status">На карте пока нет помещений.</p> :
            <div className="grid min-w-0 grid-cols-1 gap-4">
                <div className="flex flex-wrap items-end gap-4"><div role="group" aria-label="Этаж" className="grid gap-1"><span className="text-xs font-medium text-muted-foreground">Этаж</span><div className="flex flex-wrap gap-1.5">{map.floors.map(item => <Button key={item.floor} type="button" className="min-w-11 px-3" aria-label={`${item.floor} этаж`} aria-pressed={item.floor === current} variant={item.floor === current ? "default" : "outline"} onClick={() => { setFloor(item.floor); setSelected(undefined); }}>{item.floor}</Button>)}</div></div>
                    <CommonFilterSelect searchable wrap className="max-w-sm flex-1 basis-64" label="Номер кабинета" allLabel="Выберите кабинет" options={map.options} value={selected} onChange={selectRoom} /></div>
                <Suspense fallback={loadingMap}><InfrastructureModel plan={map.floors} highlighted={map.highlighted} basic floors={[current]} facilities={map.rooms} selectedFacility={selected} onSelect={selectRoom} /></Suspense>
            </div>}
    </FacilitiesWrapper>;
}

function BuildingMap({ facilityId, onSelect, toggle }: { facilityId?: string; onSelect: (id?: string) => void; toggle: React.ReactNode }) {
    const map = useMapRooms();
    const facilities = map.data?.rooms;
    const selected = mapSelection(facilities, facilityId);
    const filter = useRoomFilter(map.data?.types);
    const { highlighted, floors, floorOptions, options, visibleSelection } = filterInfrastructureMap(map.plan?.floors ?? [], facilities, filter, facilityId);
    const facility = visibleSelection ? selected : undefined;
    const summary = [...(floors.length ? [`Этажи ${floors.join(", ")}`] : []), ...filter.typeFilter.options.filter(o => filter.typeFilter.values.includes(o.value)).map(o => o.label)].join(" · ");
    return <FacilitiesWrapper title="Инфраструктура" icon={<BoxIcon aria-hidden="true" />} description="Макет помещений · корпус № 1" actions={toggle}
        filters={<CommonFilter count={map.data ? highlighted.size : undefined} collapsedSummary={summary} onReset={filter.search || filter.floors.length || filter.typeCodes.length ? filter.reset : undefined}
            search={<CommonSearchInput value={filter.search} onChange={filter.setSearch} placeholder="Номер или название помещения" />}>
            <CommonFilterChips label="Этаж" options={floorOptions} value={floors} onChange={filter.setFloors} />
            <CommonFilterMultiSelect wrap className="flex-1 basis-60" label="Тип помещения" allLabel="Все типы" {...filter.typeFilter} />
        </CommonFilter>}>
        <div className="grid grid-cols-1 gap-4 @container/page @min-[45rem]/page:grid-cols-[minmax(0,1fr)_minmax(18.75rem,34%)]">
            {map.plan && <Suspense fallback={loadingMap}><InfrastructureModel plan={map.plan.floors} highlighted={highlighted} floors={floors} facilities={facilities} selectedFacility={facility?.id} onSelect={onSelect} /></Suspense>}
            <aside aria-label="Помещение на макете" aria-busy={map.loading} className="grid min-w-0 grid-cols-1 content-start gap-3 wrap-anywhere">
                {map.error && <CommonServiceError hint={map.error} onRetry={map.retry} />}
                {map.loading && <p role="status" className="text-sm text-muted-foreground">Загрузка карточек…</p>}
                {map.data && <CommonFilterSelect searchable wrap label="Помещение на макете" allLabel={options.length ? "Выберите помещение" : "Нет совпадений"} disabled={!options.length} options={options} value={facility?.id} onChange={onSelect} />}
                {map.data && facilityId && <Card className="grid grid-cols-1 gap-3 border-divider p-4"><div className="flex items-center justify-between gap-2 border-b pb-2"><Button asChild variant="link" className="px-2"><Link to={`${ROUTER.FACILITIES}?room=${encodeURIComponent(facilityId)}`}>Открыть в реестре<ArrowUpRightIcon /></Link></Button><Button variant="ghost" size="icon" className="shrink-0" aria-label="Закрыть карточку" onClick={() => onSelect()}><XIcon /></Button></div>
                    {facility ? <><RoomDetails room={facility} site={map.data.site} types={map.data.types} /><RoomInventory roomId={facility.id} /></> : <p role="status" className="text-sm">{selected ? "Помещение скрыто фильтрами." : "Помещение не найдено на макете. Проверьте расположение и архив в реестре."}</p>}</Card>}
                {map.data && !facilityId && <p role="status" className="flex items-start gap-2 rounded-xl bg-muted p-4 text-sm text-muted-foreground"><MapPinIcon className="size-5 shrink-0 text-brand" />{options.length ? "Нажмите на кабинет на макете, чтобы увидеть его карточку." : "По выбранным фильтрам помещений нет."}</p>}
            </aside>
        </div>
    </FacilitiesWrapper>;
}
