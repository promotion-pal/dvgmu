import { startTransition, useEffect, useState, type ReactNode } from "react";
import { ConnectError } from "@connectrpc/connect";
import { RoomOwnership, RoomPurpose, type RoomRecord, type RoomType, type Site } from "@fesmu/contract/facilities/service/room.service_pb";
import { UserPermission } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { useFacilityCapability, usePortalPermission } from "./facilities-access";
import { Link, useSearchParams } from "react-router";
import { ROUTE } from "@/shared/config/path";
import { Building2Icon, DoorOpenIcon, PackageIcon, PlusIcon, WrenchIcon } from "lucide-react";
import { CommonFilter, CommonFilterMultiSelect, CommonPagination, CommonSearchInput, usePagination } from "@/shared/components/filter";
import { CommonControlState, CommonServiceError } from "@/shared/components/state";
import { Button } from "@/shared/ui/button";
import { FacilitiesWrapper } from "./facilities-wrapper";
import { Card } from "@/shared/ui/card";
import { cn } from "@/shared/lib/utils";
import { fetchRooms, fetchSites, roomClient } from "./facilities.api";
import { siteLabels } from "./site-labels";
import { EquipmentForm } from "./equipment-form.ui";
import { RoomForm } from "./room-form.ui";
import { RoomDetails } from "./room-details.ui";
import { matchesSearch } from "./room-map.model";
import { useRoomFilter } from "./room-filter";
import { RoomInventory } from "./room-inventory.ui";
import { SitesForm } from "./sites-form.ui";
import { Field, selectClass } from "./fields.ui";

const roomOrder = new Intl.Collator("ru", { numeric: true });
const purposeOptions = [
    { value: String(RoomPurpose.TEACHING), label: "Учебные" },
    { value: String(RoomPurpose.NON_TEACHING), label: "Неучебные" },
    { value: String(RoomPurpose.UNSPECIFIED), label: "Не уточнено" },
];
const ownershipOptions = [
    { value: String(RoomOwnership.UNIVERSITY), label: "ДВГМУ" },
    { value: String(RoomOwnership.EXTERNAL), label: "Внешние" },
    { value: String(RoomOwnership.UNSPECIFIED), label: "Не уточнена" },
];

export function RoomDirectory({ viewToggle }: { viewToggle?: ReactNode }) {
    const [params] = useSearchParams();
    const roomId = params.get("room");
    const [inventoryRoomId, setInventoryRoomId] = useState<string>();
    const [purposes, setPurposes] = useState<string[]>([]);
    const [roomTypes, setRoomTypes] = useState<RoomType[]>();
    const [sites, setSites] = useState<Site[]>([]);
    const [equipmentNames, setEquipmentNames] = useState<string[]>();
    const [equipmentError, setEquipmentError] = useState("");
    const [equipmentVersion, setEquipmentVersion] = useState(0);
    const [siteIds, setSiteIds] = useState<string[]>([]);
    const { search, setSearch, floors, setFloors, typeCodes, typeFilter, reset } = useRoomFilter(roomTypes);
    const [ownerships, setOwnerships] = useState<string[]>([]);
    const [archived, setArchived] = useState<boolean | undefined>(false);
    const [records, setRecords] = useState<RoomRecord[]>();
    const [availableFloors, setAvailableFloors] = useState<number[]>([]);
    const [error, setError] = useState("");
    const [catalogError, setCatalogError] = useState("");
    const [actionError, setActionError] = useState("");
    const [version, setVersion] = useState(0);
    const [catalogVersion, setCatalogVersion] = useState(0);
    const [editing, setEditing] = useState<RoomRecord | "new">();
    const [editingSites, setEditingSites] = useState(false);
    const [editingEquipment, setEditingEquipment] = useState(false);
    const [busy, setBusy] = useState(false);
    const canViewInventory = useFacilityCapability("inventory-read");
    const infra = useFacilityCapability("rooms-manage");
    const catalog = usePortalPermission(UserPermission.SCHEDULE_CATALOG);
    const scheduleDrafts = usePortalPermission(UserPermission.SCHEDULE_DRAFTS);
    const canEditRoom = infra || catalog;
    const canAssignDepartment = canEditRoom || scheduleDrafts;
    const canToggleInventory = canViewInventory && !roomId;
    const hasActions = canAssignDepartment || canToggleInventory;
    useEffect(() => {
        const controller = new AbortController();
        const load = async () => {
            setError("");
            setRecords(undefined);
            const { signal } = controller;
            const result = await fetchRooms({
                roomIds: roomId ? [roomId] : [], purposes: purposes.map(Number), ownerships: ownerships.map(Number), archived, siteIds, floors,
            }, signal);
            if (signal.aborted) return;
            setAvailableFloors(result.availableFloors);
            setRecords(result.rooms.sort((a, b) => roomOrder.compare(a.room?.name ?? "", b.room?.name ?? "")));
        };
        load().catch(e => { if (!controller.signal.aborted) setError(ConnectError.from(e).rawMessage || "Не удалось загрузить помещения."); });
        return () => controller.abort();
    }, [roomId, purposes, ownerships, archived, siteIds, floors, version]);
    useEffect(() => {
        const controller = new AbortController();
        const load = async () => {
            const { signal } = controller;
            const [catalog, siteList] = await Promise.allSettled([
                roomClient.roomTypeFetch({}, { signal }),
                fetchSites(signal),
            ]);
            if (signal.aborted) return;
            if (catalog.status === "fulfilled") setRoomTypes(catalog.value.types);
            if (siteList.status === "fulfilled") setSites(siteList.value);
            if (catalog.status === "rejected") throw catalog.reason;
            if (siteList.status === "rejected") throw siteList.reason;
            setCatalogError("");
        };
        load().catch(e => { if (!controller.signal.aborted) setCatalogError(ConnectError.from(e).rawMessage || "Не удалось загрузить типы помещений и площадки."); });
        return () => controller.abort();
    }, [catalogVersion]);
    useEffect(() => {
        if (!canEditRoom) return;
        const controller = new AbortController();
        const { signal } = controller;
        roomClient.roomEquipmentFetch({}, { signal }).then(result => {
            if (signal.aborted) return;
            setEquipmentNames(result.names);
            setEquipmentError("");
        }, cause => {
            if (signal.aborted) return;
            setEquipmentNames(undefined);
            setEquipmentError(ConnectError.from(cause).rawMessage);
        });
        return () => controller.abort();
    }, [canEditRoom, equipmentVersion]);
    const refreshEquipment = () => {
        setEquipmentError("");
        setEquipmentVersion(v => v + 1);
    };
    const refresh = () => setVersion(v => v + 1);
    const refreshCatalog = () => setCatalogVersion(v => v + 1);
    async function archive(record: RoomRecord) {
        setActionError("");
        setBusy(true);
        try {
            await roomClient.roomArchive({ id: record.room!.id, expectedRevision: record.revision, archived: !record.archived });
            refresh();
        } catch (cause) {
            setActionError(ConnectError.from(cause).rawMessage);
            refresh();
        } finally {
            setBusy(false);
        }
    }
    const catalogUnavailable = !roomTypes || !!catalogError;
    const floorOptions = [...new Set([
        ...floors,
        ...availableFloors,
    ])].sort((a, b) => a - b).map(floor => ({ value: String(floor), label: String(floor) }));
    const labels = siteLabels(sites);
    const siteById = new Map(sites.map(site => [site.id, site]));
    const matches = records?.filter(record => record.room && matchesSearch(record.room, search));
    const counts = new Map<string, number>();
    for (const record of matches ?? []) {
        const code = record.room?.typeCode || "-";
        counts.set(code, (counts.get(code) ?? 0) + 1);
    }
    const typeOptions = matches ? typeFilter.options.map(option => ({
        ...option, label: `${option.label} (${counts.get(option.value) ?? 0})`,
    })) : typeFilter.options;
    const rows = typeCodes.length ? matches?.filter(record => typeCodes.includes(record.room?.typeCode ?? "")) : matches;
    const { pageItems, paginationProps } = usePagination(rows ?? [], {
        resetKey: JSON.stringify([roomId, search, purposes, ownerships, archived, typeCodes, siteIds, floors]),
    });
    const teachingRooms = rows?.filter(record => record.room?.purpose === RoomPurpose.TEACHING) ?? [];
    const known = teachingRooms.filter(record => record.room?.capacity !== undefined);
    const siteOptions = [{ value: "", label: "Без корпуса или базы" }, ...sites.map(site => ({ value: site.id, label: labels.get(site.id)! }))];
    const summary = [
        ...purposeOptions.filter(o => purposes.includes(o.value)).map(o => o.label),
        ...typeFilter.options.filter(o => typeFilter.values.includes(o.value)).map(o => o.label),
        ...ownershipOptions.filter(o => ownerships.includes(o.value)).map(o => o.label),
        ...siteOptions.filter(o => siteIds.includes(o.value)).map(o => o.label),
        floors.length > 0 && "Этажи " + floors.join(", "),
        archived === undefined ? "Все помещения" : archived && "Архив",
    ].filter(Boolean).join(" · ");
    const filtered = !!(search || purposes.length || typeCodes.length || ownerships.length || siteIds.length || floors.length || archived !== false);
    return <FacilitiesWrapper title="Реестр помещений" icon={<DoorOpenIcon aria-hidden="true" />}
        actions={<>
            {canEditRoom && <>
                <Button size="sm" variant="secondary" disabled={catalogUnavailable} onClick={() => setEditingSites(true)}><Building2Icon />Корпуса и базы</Button>
                <Button size="sm" variant="secondary" onClick={() => setEditingEquipment(true)}><WrenchIcon />Справочник оборудования</Button>
                <Button size="sm" disabled={catalogUnavailable} onClick={() => setEditing("new")}><PlusIcon />Добавить помещение</Button>
            </>}
            {viewToggle}
        </>}
        filters={<CommonFilter
            search={<CommonSearchInput value={search} onChange={setSearch} placeholder="Номер или название помещения" />}
            defaultExpanded={false}
            collapsedSummary={summary}
            onReset={filtered ? () => startTransition(() => {
                reset();
                if (purposes.length) setPurposes([]);
                if (ownerships.length) setOwnerships([]);
                if (siteIds.length) setSiteIds([]);
                setArchived(false);
            }) : undefined}
            className="[&>div[id]]:w-full"
        >
            <div className="grid w-full grid-cols-1 items-end gap-3 @min-[34rem]/page:grid-cols-2 @min-[51rem]/page:grid-cols-3">
                <CommonFilterMultiSelect wrap label="Назначение" values={purposes} onChange={setPurposes} options={purposeOptions} allLabel="Все назначения" />
                <CommonFilterMultiSelect wrap label="Тип помещения" allLabel="Все типы" {...typeFilter} options={typeOptions} disabled={catalogUnavailable} />
                <CommonFilterMultiSelect wrap label="Принадлежность" values={ownerships} onChange={setOwnerships} options={ownershipOptions} allLabel="Любая принадлежность" />
                <CommonFilterMultiSelect wrap label="Корпуса и базы" values={siteIds} onChange={setSiteIds} allLabel="Все корпуса и базы" disabled={catalogUnavailable} options={siteOptions} />
                <CommonFilterMultiSelect wrap label="Этажи" values={floors.map(String)} onChange={values => setFloors(values.map(Number))} allLabel="Все этажи" options={floorOptions} disabled={!floorOptions.length} />
                <Field title="Состояние"><select className={selectClass} value={archived === undefined ? "all" : archived ? "archive" : "active"}
                    onChange={e => setArchived(e.target.value === "all" ? undefined : e.target.value === "archive")}>
                    <option value="active">Действующие</option><option value="archive">Архив</option><option value="all">Все помещения</option>
                </select></Field>
            </div>
        </CommonFilter>}>
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            {rows && <p role="status" className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground tabular-nums">
                <span>Помещений <strong className="text-foreground">{rows.length}</strong></span>
                {teachingRooms.length > 0 && <span>Известных мест <strong className="text-foreground">{known.reduce((sum, record) => sum + (record.room?.capacity ?? 0), 0)}</strong></span>}
                {known.length < teachingRooms.length && <span>Вместимость не указана у {teachingRooms.length - known.length} учебных помещений</span>}
            </p>}
            {roomId && <div className="flex flex-wrap gap-2">
                <Button asChild variant="link"><Link to={ROUTE.FACILITIES}>Все помещения</Link></Button>
            </div>}
        </div>
        {actionError && <p role="alert" className="text-destructive">{actionError}</p>}
        {catalogError && <CommonServiceError hint={catalogError} onRetry={refreshCatalog} />}
        <CommonControlState isLoading={!rows && !error} isError={!!error} isEmpty={rows?.length === 0}
            error={<CommonServiceError hint={error} onRetry={refresh} />} filtered={filtered}
            empty={roomId ? <p>Помещение не найдено с выбранными фильтрами. Проверьте состояние и архив.</p> : <div className="rounded-2xl border border-dashed border-border bg-muted/30 px-5 py-10 text-center"><p className="m-0 text-base font-semibold text-foreground">{filtered ? "Помещения не найдены" : "Список помещений пуст"}</p><p className="mt-1 text-sm text-muted-foreground">{filtered ? "Измените условия поиска или сбросьте фильтры." : "Добавьте помещение, чтобы начать вести реестр."}</p>{canEditRoom && !filtered && <Button className="mt-4" size="sm" onClick={() => setEditing("new")} disabled={catalogUnavailable}><PlusIcon />Добавить помещение</Button>}</div>}>
            <div className="grid grid-cols-1 gap-4">{pageItems.map(record => {
                const room = record.room!;
                const titleId = `room-${encodeURIComponent(room.id)}`;
                const showInventory = (roomId || inventoryRoomId) === room.id;
                return <Card key={room.id} className={cn("gap-3 border-divider p-4 transition-colors", hasActions && !busy && "portal-action-card")}>
                    <div className="flex min-w-0 flex-col gap-3 @min-[45rem]/page:flex-row @min-[45rem]/page:items-start @min-[45rem]/page:justify-between">
                        <RoomDetails room={room} titleId={titleId} site={siteById.get(room.siteId)} siteLabel={labels.get(room.siteId)} types={roomTypes} />
                        {hasActions && <div className="flex max-w-full flex-wrap gap-2 @min-[45rem]/page:max-w-[50%] @min-[45rem]/page:shrink-0 @min-[45rem]/page:justify-end">
                            {canToggleInventory && <Button size="sm" variant={showInventory ? "default" : "outline"} aria-expanded={showInventory} aria-describedby={titleId}
                                onClick={() => setInventoryRoomId(showInventory ? undefined : room.id)}><PackageIcon />Инвентарь</Button>}
                            {canAssignDepartment && <Button size="sm" variant="outline" aria-describedby={titleId} disabled={busy || catalogUnavailable} onClick={() => setEditing(record)}>Изменить</Button>}
                            {canEditRoom && <Button size="sm" variant="ghost" aria-describedby={titleId} disabled={busy} onClick={() => archive(record)}>{record.archived ? "Восстановить" : "В архив"}</Button>}
                        </div>}
                    </div>
                    {showInventory && <RoomInventory roomId={room.id} />}
                </Card>;
            })}</div>
            <CommonPagination {...paginationProps} />
        </CommonControlState>
        {editing && roomTypes && <RoomForm key={editing === "new" ? "new" : `${editing.room?.id}:${editing.revision}`}
            record={editing === "new" ? undefined : editing} roomTypes={roomTypes} sites={sites} equipmentNames={equipmentNames} equipmentError={equipmentError}
            canEditRoom={canEditRoom} canAssignDepartment={canAssignDepartment} onConflict={refresh} onReload={setEditing} onRetryEquipment={refreshEquipment}
            onClose={() => setEditing(undefined)} onSaved={() => { setEditing(undefined); refresh(); }} />}
        {editingSites && <SitesForm sites={sites} onClose={() => setEditingSites(false)}
            onSaved={() => { setEditingSites(false); refreshCatalog(); refresh(); }} onConflict={refreshCatalog} />}
        {editingEquipment && <EquipmentForm names={equipmentNames} loadError={equipmentError} onRetry={refreshEquipment}
            onClose={() => setEditingEquipment(false)} onSaved={() => { setEditingEquipment(false); refreshEquipment(); }}
            onDeleted={name => { setEquipmentNames(names => names?.filter(item => item !== name)); refreshEquipment(); }} />}
    </FacilitiesWrapper>;
}
