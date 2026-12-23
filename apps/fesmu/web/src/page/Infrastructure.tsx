import { CommonFilterChips, CommonFilterMultiSelect, CommonFilterSelect, CommonSearchInput } from "@/shared/components/filter";
import { CommonWrapper } from "@/shared/components/wrapper";
import { urlCodec, useUrlState, type UrlStateSchema } from "@/features/lib/url-state";
import { Card } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { filterInfrastructureMap } from "@/widgets/infrastructure/infrastructure-map.model";
import { RoomDetails, RoomDirectory, RoomInventory, mapSelection, useMapRooms } from "@/widgets/facilities";
import { useRoomFilter } from "@/widgets/facilities/room-filter";
import { resolveLegacyRoom } from "@/widgets/facilities/legacy-room";
import { ROUTE } from "@/shared/config/path";
import { CommonServiceError } from "@/shared/components/state";
import { Code, ConnectError } from "@connectrpc/connect";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { ArrowUpRightIcon, BoxIcon, ListIcon, MapPinIcon, XIcon } from "lucide-react";
import { Suspense, lazy, useEffect, useState, type FC } from "react";

// three.js is heavy; it is loaded only when someone opens the model.
const InfrastructureModel = lazy(() => import("@/widgets/infrastructure/infrastructure.model"));

type InfrastructureView = "list" | "model";
interface ViewState {
    view: InfrastructureView;
    roomId?: string;
    facilityId?: string;
}
const VIEW_SCHEMA: UrlStateSchema<ViewState> = {
    view: { key: "view", codec: urlCodec.oneOf(["list", "model"] as const) },
    facilityId: { key: "facility", codec: urlCodec.text },
    roomId: { key: "room", codec: urlCodec.text },
};
const VIEW_FALLBACK: ViewState = { view: "list" };

const directoryLink = (id: string) => `${ROUTE.FACILITIES}?room=${encodeURIComponent(id)}`;

function LegacyLink({ id }: { id: string }) {
    const [params] = useSearchParams();
    const [resolved, setResolved] = useState<string>();
    const [error, setError] = useState<ConnectError>();
    const [version, setVersion] = useState(0);
    useEffect(() => {
        let active = true;
        resolveLegacyRoom(id).then(room => {
            if (active) setResolved(room);
        }, cause => {
            if (active) setError(ConnectError.from(cause));
        });
        return () => { active = false; };
    }, [id, version]);

    if (resolved) {
        if (params.get("view") !== "model") return <Navigate replace to={directoryLink(resolved)} />;
        const next = new URLSearchParams(params);
        next.delete("room");
        next.set("facility", resolved);
        return <Navigate replace to={{ search: next.toString() }} />;
    }
    return <CommonWrapper title="Инфраструктура">
        {!error ? <p role="status">Поиск помещения…</p> : <Card className="items-start gap-3 border-divider p-4">
            {error.code === Code.NotFound || error.code === Code.InvalidArgument
                ? <p role="alert">У этой ссылки нет подтверждённого соответствия в реестре помещений.</p>
                : <CommonServiceError hint={error.rawMessage} onRetry={() => { setError(undefined); setVersion(v => v + 1); }} />}
            <Button asChild variant="outline"><Link to={ROUTE.FACILITIES}><ListIcon />Все помещения</Link></Button>
        </Card>}
    </CommonWrapper>;
}

export default function InfrastructurePage() {
    const [{ view, roomId, facilityId }, setView] = useUrlState(VIEW_SCHEMA, VIEW_FALLBACK);
    if (roomId && !facilityId) return <LegacyLink key={roomId} id={roomId} />;
    if (view === "list" && facilityId) return <Navigate replace to={directoryLink(facilityId)} />;
    const toggle = <ViewToggle view={view} onChange={next => { if (next !== view) setView({ view: next }); }} />;
    if (view === "list") return <RoomDirectory viewToggle={toggle} />;
    return <BuildingMap facilityId={facilityId} onSelect={id => setView({ view, facilityId: id })} toggle={toggle} />;
}

function BuildingMap({ facilityId, onSelect, toggle }: {
    facilityId?: string;
    onSelect: (id?: string) => void;
    toggle: React.ReactNode;
}) {
    const map = useMapRooms();
    const facilities = map.data?.rooms;
    const selected = mapSelection(facilities, facilityId);
    const filter = useRoomFilter(map.data?.types);
    const { highlighted, floors, floorOptions, options, visibleSelection } =
        filterInfrastructureMap(map.plan?.floors ?? [], facilities, filter, facilityId);
    const facility = visibleSelection ? selected : undefined;
    return (
        <CommonWrapper
            title="Инфраструктура"
            description="Макет помещений · корпус № 1"
            action={toggle}
            filter={{
                render: {
                    count: map.data ? highlighted.size : undefined,
                    collapsedSummary: [
                        floors.length > 0 && "Этажи " + floors.join(", "),
                        ...filter.typeFilter.options.filter(o => filter.typeFilter.values.includes(o.value)).map(o => o.label),
                    ].filter(Boolean).join(" · "),
                    onReset: filter.search || filter.floors.length || filter.typeCodes.length ? filter.reset : undefined,
                    search: <CommonSearchInput value={filter.search} onChange={filter.setSearch} placeholder="Номер или название помещения" />,
                    children: (
                        <div className="flex min-w-0 flex-wrap items-end gap-4">
                            <CommonFilterChips label="Этаж" options={floorOptions} value={floors} onChange={filter.setFloors} />
                            <CommonFilterMultiSelect wrap className="flex-1 basis-60" label="Тип помещения" allLabel="Все типы" {...filter.typeFilter} />
                        </div>
                    ),
                },
            }}
        >
            <div className="grid grid-cols-1 gap-4 @min-[45rem]/page:grid-cols-[minmax(0,1fr)_minmax(18.75rem,34%)]">
                <Suspense fallback={<div role="status" className="grid h-[60dvh] min-h-80 place-items-center rounded-2xl bg-muted text-sm text-muted-foreground">Загрузка макета…</div>}>
                    <InfrastructureModel highlighted={highlighted} floors={floors} facilities={facilities}
                        selectedFacility={facility?.id} onSelect={onSelect} />
                </Suspense>
                <aside aria-label="Помещение на макете" aria-busy={map.loading} className="grid min-w-0 grid-cols-1 content-start gap-3 wrap-anywhere">
                    {map.error && <CommonServiceError hint={map.error} onRetry={map.retry} />}
                    {map.loading && <p role="status" className="text-sm text-muted-foreground">Загрузка карточек…</p>}
                    {map.data && <CommonFilterSelect searchable wrap label="Помещение на макете"
                        allLabel={options.length ? "Выберите помещение" : "Нет совпадений"} disabled={!options.length}
                        options={options} value={facility?.id} onChange={onSelect} />}
                    {map.data && facilityId && <Card className="grid grid-cols-1 gap-3 border-divider p-4">
                        <div className="flex items-center justify-between gap-2 border-b pb-2">
                            <Button asChild variant="link" className="px-2"><Link to={directoryLink(facilityId)}>Открыть в реестре<ArrowUpRightIcon /></Link></Button>
                            <Button variant="ghost" size="icon" className="shrink-0" aria-label="Закрыть карточку" onClick={() => onSelect()}><XIcon /></Button>
                        </div>
                        {facility ? <>
                            <RoomDetails room={facility} site={map.data.site} types={map.data.types} />
                            <RoomInventory roomId={facility.id} />
                        </> : <p role="status" className="text-sm">{selected ? "Помещение скрыто фильтрами." :
                            "Помещение не найдено на макете. Проверьте расположение и архив в реестре."}</p>}
                    </Card>}
                    {map.data && !facilityId && <p role="status" className="flex items-start gap-2 rounded-xl bg-muted p-4 text-sm text-muted-foreground">
                        <MapPinIcon className="size-5 shrink-0 text-brand" />
                        {options.length ? "Нажмите на кабинет на макете, чтобы увидеть его карточку." : "По выбранным фильтрам помещений нет."}
                    </p>}
                </aside>
            </div>
        </CommonWrapper>
    );
}

const ViewToggle: FC<{ view: InfrastructureView; onChange: (view: InfrastructureView) => void }> = ({ view, onChange }) => {
    const options = [
        { key: "list" as const, label: "Список", icon: ListIcon },
        { key: "model" as const, label: "Макет", icon: BoxIcon },
    ];

    return (
        <div role="group" aria-label="Вид помещений" className="flex max-w-full flex-wrap gap-1 rounded-3xl bg-muted p-1">
            {options.map(({ key, label, icon: Icon }) => (
                <Button key={key} type="button" variant={view === key ? "default" : "ghost"}
                    aria-pressed={view === key} onClick={() => onChange(key)}>
                    <Icon />
                    {label}
                </Button>
            ))}
        </div>
    );
};
