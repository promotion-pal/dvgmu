import { useEffect, useState, type ReactNode } from "react";
import { ConnectError } from "@connectrpc/connect";
import { RoomOwnership, RoomPurpose, type RoomRecord, type RoomType, type Site } from "@fesmu/contract/facilities/service/room.service_pb";
import { useCan } from "@/features/access";
import { Link, useSearchParams } from "react-router-dom";
import { ROUTE } from "@/shared/config/path";
import { PermissionAction, PermissionSection } from "@/shared/config/permissions";
import { CommonFilterMultiSelect, CommonSearchInput } from "@/shared/components/filter";
import { CommonControlState, CommonServiceError } from "@/shared/components/state";
import { Button } from "@/shared/ui/button";
import { Card } from "@/shared/ui/card";
import { cn } from "@/shared/lib/utils";
import { fetchRooms, fetchSites, roomClient } from "./facilities.api";
import { siteLabels } from "./site-labels";
import { EquipmentForm } from "./equipment-form.ui";
import { RoomForm } from "./room-form.ui";
import { RoomImport } from "./room-import.ui";
import { RoomDetails } from "./room-details.ui";
import { matchesSearch } from "./room-map.model";
import { useRoomFilter } from "./room-filter";
import { RoomInventory } from "./room-inventory.ui";
import { SitesForm } from "./sites-form.ui";
import { Field, selectClass } from "./fields.ui";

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
    const { search, setSearch, floors, setFloors, typeCodes, typeFilter } = useRoomFilter(roomTypes);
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
    const [importing, setImporting] = useState(false);
    const [editingSites, setEditingSites] = useState(false);
    const [editingEquipment, setEditingEquipment] = useState(false);
    const [busy, setBusy] = useState(false);
    const canViewInventory = useCan(PermissionSection.INVENTORY, PermissionAction.FETCH);
    const canViewMap = useCan(PermissionSection.INFRASTRUCTURE, PermissionAction.FETCH);
    const infra = useCan(PermissionSection.INFRASTRUCTURE);
    const catalog = useCan(PermissionSection.SCHEDULE_CATALOG);
    const scheduleDrafts = useCan(PermissionSection.SCHEDULE_DRAFTS);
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
                roomIds: roomId ? [roomId] : [], purposes: purposes.map(Number), ownerships: ownerships.map(Number), archived, typeCodes, siteIds, floors,
            }, signal);
            if (signal.aborted) return;
            setAvailableFloors(result.availableFloors);
            setRecords(result.rooms.sort((a, b) => (a.room?.name ?? "").localeCompare(b.room?.name ?? "", "ru", { numeric: true })));
        };
        load().catch(e => { if (!controller.signal.aborted) setError(ConnectError.from(e).rawMessage || "Не удалось загрузить помещения."); });
        return () => controller.abort();
    }, [roomId, purposes, ownerships, archived, typeCodes, siteIds, floors, version]);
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
    const rows = records?.filter(record => record.room && matchesSearch(record.room, search));
    const teachingRooms = rows?.filter(record => record.room?.purpose === RoomPurpose.TEACHING) ?? [];
    const known = teachingRooms.filter(record => record.room?.capacity !== undefined);
    return <section className="portal-page grid w-full grid-cols-1 gap-5 px-(--gutter) py-4">
        <header className="flex flex-wrap items-center justify-between gap-3"><h1 className="h1">Реестр помещений</h1>
            {viewToggle}
            {canAssignDepartment && <div className="flex flex-wrap gap-2">
                <Button variant="outline" disabled={catalogUnavailable} onClick={() => setImporting(true)}>Загрузить из Excel</Button>
                {canEditRoom && <>
                    <Button variant="outline" disabled={catalogUnavailable} onClick={() => setEditingSites(true)}>Корпуса и базы</Button>
                    <Button variant="outline" onClick={() => setEditingEquipment(true)}>Справочник оборудования</Button>
                    <Button disabled={catalogUnavailable} onClick={() => setEditing("new")}>Добавить помещение</Button>
                </>}
            </div>}
        </header>
        <div className="portal-filters grid grid-cols-[repeat(auto-fit,minmax(min(100%,16rem),1fr))] items-end gap-3 rounded-2xl bg-muted p-4 [&_button]:w-full [&_button]:max-w-full">
            <CommonSearchInput value={search} onChange={setSearch} placeholder="Номер или название помещения" className="w-full" />
            <CommonFilterMultiSelect label="Назначение" values={purposes} onChange={setPurposes} options={purposeOptions} allLabel="Все назначения" />
            <CommonFilterMultiSelect label="Тип помещения" allLabel="Все типы" {...typeFilter} disabled={catalogUnavailable} />
            <CommonFilterMultiSelect label="Принадлежность" values={ownerships} onChange={setOwnerships} options={ownershipOptions} allLabel="Любая принадлежность" />
            <CommonFilterMultiSelect wrap label="Корпуса и базы" values={siteIds} onChange={setSiteIds} allLabel="Все корпуса и базы" disabled={catalogUnavailable}
                options={[{ value: "", label: "Без корпуса или базы" }, ...sites.map(site => ({ value: site.id, label: labels.get(site.id)! }))]} />
            <CommonFilterMultiSelect label="Этажи" values={floors.map(String)} onChange={values => setFloors(values.map(Number))} allLabel="Все этажи" options={floorOptions} disabled={!floorOptions.length} />
            <Field title="Состояние"><select className={selectClass} value={archived === undefined ? "all" : archived ? "archive" : "active"}
                onChange={e => setArchived(e.target.value === "all" ? undefined : e.target.value === "archive")}>
                <option value="active">Действующие</option><option value="archive">Архив</option><option value="all">Все помещения</option>
            </select></Field>
        </div>
        {((canViewMap && !viewToggle) || roomId) && <div className="flex flex-wrap gap-3 text-sm">
            {canViewMap && <Link className="portal-action-row inline-flex min-h-11 items-center rounded-xl px-2 text-brand underline underline-offset-4" to={`${ROUTE.USER.INFRASTRUCTURE}?view=model${roomId ? `&facility=${encodeURIComponent(roomId)}` : ""}`}>Карта помещений · корпус № 1</Link>}
            {roomId && <Link className="portal-action-row inline-flex min-h-11 items-center rounded-xl px-2 text-brand underline underline-offset-4" to={ROUTE.FACILITIES}>Все помещения</Link>}
        </div>}
        {rows && <p role="status" className="text-sm text-muted-foreground tabular-nums">Помещений {rows.length}
            {teachingRooms.length > 0 && ` · Известных мест ${known.reduce((sum, record) => sum + (record.room?.capacity ?? 0), 0)}`}
            {known.length < teachingRooms.length && ` · Вместимость не указана у ${teachingRooms.length - known.length} учебных помещений`}</p>}
        {actionError && <p role="alert" className="text-destructive">{actionError}</p>}
        {catalogError && <CommonServiceError hint={catalogError} onRetry={refreshCatalog} />}
        <CommonControlState isLoading={!rows} isError={!!error} isEmpty={rows?.length === 0}
            error={<CommonServiceError hint={error} onRetry={refresh} />} empty={<p>{roomId ? "Помещение не найдено с выбранными фильтрами. Проверьте состояние и архив." : "По выбранным фильтрам помещений нет."}</p>}>
            <div className="grid gap-3">{rows?.map(record => {
                const room = record.room!;
                const titleId = `room-${encodeURIComponent(room.id)}`;
                const showInventory = (roomId || inventoryRoomId) === room.id;
                return <Card key={room.id} className={cn("gap-3 p-4 transition-colors", hasActions && !busy && "portal-action-card")}>
                    <div className="flex min-w-0 flex-col gap-3 @min-[45rem]/page:flex-row @min-[45rem]/page:items-start @min-[45rem]/page:justify-between">
                        <RoomDetails room={room} titleId={titleId} site={siteById.get(room.siteId)} siteLabel={labels.get(room.siteId)} types={roomTypes} />
                        {hasActions && <div className="flex shrink-0 flex-wrap gap-2">
                            {canToggleInventory && <Button size="sm" variant="outline" aria-expanded={showInventory} aria-describedby={titleId}
                                onClick={() => setInventoryRoomId(showInventory ? undefined : room.id)}>Инвентарь</Button>}
                            {canAssignDepartment && <Button size="sm" variant="outline" aria-describedby={titleId} disabled={busy || catalogUnavailable} onClick={() => setEditing(record)}>Изменить</Button>}
                            {canEditRoom && <Button size="sm" variant="ghost" aria-describedby={titleId} disabled={busy} onClick={() => archive(record)}>{record.archived ? "Восстановить" : "В архив"}</Button>}
                        </div>}
                    </div>
                    {showInventory && <RoomInventory roomId={room.id} />}
                </Card>;
            })}</div>
        </CommonControlState>
        {editing && roomTypes && <RoomForm key={editing === "new" ? "new" : `${editing.room?.id}:${editing.revision}`}
            record={editing === "new" ? undefined : editing} roomTypes={roomTypes} sites={sites} equipmentNames={equipmentNames} equipmentError={equipmentError}
            canEditRoom={canEditRoom} canAssignDepartment={canAssignDepartment} onConflict={refresh} onReload={setEditing} onRetryEquipment={refreshEquipment}
            onClose={() => setEditing(undefined)} onSaved={() => { setEditing(undefined); refresh(); }} />}
        {importing && roomTypes && <RoomImport canEditRoom={canEditRoom} roomTypes={roomTypes}
            onClose={() => setImporting(false)} onSaved={() => { refreshCatalog(); refresh(); }} />}
        {editingSites && <SitesForm sites={sites} onClose={() => setEditingSites(false)}
            onSaved={() => { setEditingSites(false); refreshCatalog(); refresh(); }} onConflict={refreshCatalog} />}
        {editingEquipment && <EquipmentForm names={equipmentNames} loadError={equipmentError} onRetry={refreshEquipment}
            onClose={() => setEditingEquipment(false)} onSaved={() => { setEditingEquipment(false); refreshEquipment(); }}
            onDeleted={name => { setEquipmentNames(names => names?.filter(item => item !== name)); refreshEquipment(); }} />}
    </section>;
}
