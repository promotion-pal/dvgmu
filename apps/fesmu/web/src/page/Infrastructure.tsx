import { CommonFilterChips, CommonFilterMultiSelect, CommonSearchInput } from "@/shared/components/filter";
import { CommonWrapper } from "@/shared/components/wrapper";
import { urlCodec, useUrlState, type UrlStateSchema } from "@/features/lib/url-state";
import { cn } from "@/shared/lib/utils";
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
import { BoxIcon, ListIcon, XIcon } from "lucide-react";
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
    if (!error) return <p role="status" className="p-4">Поиск помещения…</p>;
    return <Card className="m-4 grid gap-3 p-4">
        {error.code === Code.NotFound || error.code === Code.InvalidArgument
            ? <p role="alert">У этой ссылки нет подтверждённого соответствия в реестре помещений.</p>
            : <CommonServiceError hint={error.rawMessage} onRetry={() => { setError(undefined); setVersion(v => v + 1); }} />}
        <Link className="underline" to={ROUTE.FACILITIES}>Все помещения</Link>
    </Card>;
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
    const facility = mapSelection(facilities, facilityId);
    const filter = useRoomFilter(map.data?.types);
    const { highlighted, floors, floorOptions, options } = filterInfrastructureMap(map.plan?.floors ?? [], facilities, filter);
    return (
        <CommonWrapper
            title="Инфраструктура"
            description="Макет помещений · корпус № 1"
            action={toggle}
            filter={{
                render: {
                    count: map.data ? highlighted.size : undefined,
                    className: "max-w-full [&_input]:max-w-full",
                    children: (
                        <div className="flex min-w-0 flex-wrap items-end gap-4">
                            <CommonSearchInput value={filter.search} onChange={filter.setSearch} placeholder="Номер или название помещения" />
                            <CommonFilterChips label="Этаж" options={floorOptions} value={floors} onChange={filter.setFloors} />
                            <CommonFilterMultiSelect label="Тип помещения" allLabel="Все типы" {...filter.typeFilter} />
                        </div>
                    ),
                },
            }}
        >
            <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
                <Suspense fallback={<div className="h-[70vh] min-h-105 animate-pulse rounded-xl bg-muted/40" />}>
                    <InfrastructureModel highlighted={highlighted} floors={floors} facilities={facilities}
                        selectedFacility={facility?.id} onSelect={onSelect} />
                </Suspense>
                <div className="grid min-w-0 content-start gap-3">
                    {map.error && <CommonServiceError hint={map.error} onRetry={map.retry} />}
                    {map.loading && <p role="status" className="text-sm text-muted-foreground">Загрузка карточек…</p>}
                    {map.data && <label className="grid min-w-0 gap-1 text-sm">Помещения на макете
                        <select className="h-10 w-full min-w-0 rounded-md border border-input bg-background px-2"
                            value={options.some(option => option.value === facilityId) ? facilityId : ""}
                            onChange={event => onSelect(event.target.value || undefined)}>
                            <option value="">{options.length ? "Выберите помещение" : "Нет совпадений"}</option>
                            {options.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
                        </select>
                    </label>}
                    {map.data && facilityId && <Card className="grid gap-3 p-4">
                        <div className="flex items-center justify-between gap-2">
                            <Link className="text-sm underline" to={directoryLink(facilityId)}>Открыть в реестре</Link>
                            <Button variant="ghost" size="icon-sm" aria-label="Закрыть карточку" onClick={() => onSelect()}><XIcon /></Button>
                        </div>
                        {facility ? <>
                            <RoomDetails room={facility} site={map.data.site} types={map.data.types} />
                            <RoomInventory roomId={facility.id} />
                        </> : <p role="status" className="text-sm">Помещение не найдено на макете. Проверьте расположение и архив в реестре.</p>}
                    </Card>}
                    {map.data && !facilityId && <Card className="p-4 text-sm text-muted-foreground">
                        Нажмите на кабинет на макете, чтобы увидеть его карточку.
                    </Card>}
                </div>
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
        <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg border border-border bg-muted/40">
            {options.map(({ key, label, icon: Icon }) => (
                <button
                    key={key}
                    type="button"
                    aria-pressed={view === key}
                    onClick={() => onChange(key)}
                    className={cn(
                        "icon-inline gap-1.5 min-h-9 px-2.5 py-1.5 text-sm font-medium rounded-md transition-colors",
                        view === key ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                    )}
                >
                    <Icon className="size-3.5" />
                    {label}
                </button>
            ))}
        </div>
    );
};
