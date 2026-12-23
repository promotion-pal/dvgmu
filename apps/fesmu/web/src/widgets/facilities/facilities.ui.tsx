import { useEffect, useState } from "react";
import { ConnectError } from "@connectrpc/connect";
import { RoomOwnership, RoomPurpose, type RoomRecord, type RoomType, type Site } from "@fesmu/contract/facilities/service/room.service_pb";
import { useCan } from "@/features/access";
import { Link, useSearchParams } from "react-router-dom";
import { ROUTE } from "@/shared/config/path";
import { PermissionAction, PermissionSection } from "@/shared/config/permissions";
import { CommonFilterMultiSelect } from "@/shared/components/filter";
import { CommonControlState, CommonServiceError } from "@/shared/components/state";
import { Button } from "@/shared/ui/button";
import { Card } from "@/shared/ui/card";
import { cn } from "@/shared/lib/utils";
import { fetchRooms, fetchSites, roomClient } from "./facilities.api";
import { EquipmentForm } from "./equipment-form.ui";
import { RoomForm } from "./room-form.ui";
import { RoomImport } from "./room-import.ui";
import { RoomDetails } from "./room-details.ui";
import { SitesForm } from "./sites-form.ui";
import { Field, selectClass } from "./fields.ui";

const purposeOptions = [
    { value: String(RoomPurpose.TEACHING), label: "Учебные" },
    { value: String(RoomPurpose.NON_TEACHING), label: "Неучебные" },
];
const ownershipOptions = [
    { value: String(RoomOwnership.UNIVERSITY), label: "ДВГМУ" },
    { value: String(RoomOwnership.EXTERNAL), label: "Внешние" },
    { value: String(RoomOwnership.UNSPECIFIED), label: "Не уточнена" },
];

export function RoomDirectory() {
    const [params] = useSearchParams();
    const roomId = params.get("room");
    const [purposes, setPurposes] = useState<string[]>([]);
    const [typeCodes, setTypeCodes] = useState<string[]>([]);
    const [roomTypes, setRoomTypes] = useState<RoomType[]>();
    const [sites, setSites] = useState<Site[]>([]);
    const [equipmentNames, setEquipmentNames] = useState<string[]>();
    const [equipmentError, setEquipmentError] = useState("");
    const [equipmentVersion, setEquipmentVersion] = useState(0);
    const [siteIds, setSiteIds] = useState<string[]>([]);
    const [floors, setFloors] = useState<string[]>([]);
    const [ownerships, setOwnerships] = useState<string[]>([]);
    const [archived, setArchived] = useState<boolean | undefined>(false);
    const [rows, setRows] = useState<RoomRecord[]>();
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
    const canViewMap = useCan(PermissionSection.INFRASTRUCTURE, PermissionAction.FETCH);
    const infra = useCan(PermissionSection.INFRASTRUCTURE);
    const catalog = useCan(PermissionSection.SCHEDULE_CATALOG);
    const scheduleDrafts = useCan(PermissionSection.SCHEDULE_DRAFTS);
    const canEditRoom = infra || catalog;
    const canAssignDepartment = canEditRoom || scheduleDrafts;
    useEffect(() => {
        const controller = new AbortController();
        const load = async () => {
            setError("");
            setRows(undefined);
            const { signal } = controller;
            const result = await fetchRooms({
                roomIds: roomId ? [roomId] : [], purposes: purposes.map(Number), ownerships: ownerships.map(Number), archived, typeCodes, siteIds, floors: floors.map(Number),
            }, signal);
            if (signal.aborted) return;
            setAvailableFloors(result.availableFloors);
            setRows(result.rooms.sort((a, b) => (a.room?.name ?? "").localeCompare(b.room?.name ?? "", "ru", { numeric: true })));
        };
        load().catch(e => { if (!controller.signal.aborted) setError(ConnectError.from(e).rawMessage); });
        return () => controller.abort();
    }, [roomId, purposes, ownerships, archived, typeCodes, siteIds, floors, version]);
    useEffect(() => {
        const controller = new AbortController();
        const load = async () => {
            setCatalogError("");
            const { signal } = controller;
            const [catalog, siteList] = await Promise.all([
                roomClient.roomTypeFetch({}, { signal }),
                fetchSites(signal),
            ]);
            if (signal.aborted) return;
            setRoomTypes(catalog.types);
            setSites(siteList);
        };
        load().catch(e => { if (!controller.signal.aborted) setCatalogError(ConnectError.from(e).rawMessage); });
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
    const floorOptions = [...new Set([
        ...floors.map(Number),
        ...availableFloors,
    ])].sort((a, b) => a - b).map(floor => ({ value: String(floor), label: String(floor) }));
    const siteById = new Map(sites.map(site => [site.id, site]));
    const teachingRooms = rows?.filter(record => record.room?.purpose === RoomPurpose.TEACHING) ?? [];
    const known = teachingRooms.filter(record => record.room?.capacity !== undefined);
    return <section className="portal-page grid w-full grid-cols-1 gap-5 px-(--gutter) py-4">
        <header className="flex flex-wrap items-center justify-between gap-3"><h1 className="h1">Реестр помещений</h1>
            {canAssignDepartment && <div className="flex flex-wrap gap-2">
                <Button variant="outline" disabled={!roomTypes} onClick={() => setImporting(true)}>Загрузить из Excel</Button>
                {canEditRoom && <>
                    <Button variant="outline" disabled={!roomTypes} onClick={() => setEditingSites(true)}>Корпуса и базы</Button>
                    <Button variant="outline" onClick={() => setEditingEquipment(true)}>Справочник оборудования</Button>
                    <Button disabled={!roomTypes} onClick={() => setEditing("new")}>Добавить помещение</Button>
                </>}
            </div>}
        </header>
        <div className="portal-filters grid grid-cols-[repeat(auto-fit,minmax(min(100%,16rem),1fr))] items-end gap-3 rounded-2xl bg-muted p-4 [&_button]:w-full [&_button]:max-w-full">
            <CommonFilterMultiSelect label="Назначение" values={purposes} onChange={setPurposes} options={purposeOptions} allLabel="Все назначения" />
            <CommonFilterMultiSelect label="Тип помещения" values={typeCodes} onChange={setTypeCodes} allLabel="Все типы" disabled={!roomTypes}
                options={[{ value: "", label: "Без типа" }, ...(roomTypes?.map(type => ({ value: type.code, label: type.name })) ?? [])]} />
            <CommonFilterMultiSelect label="Принадлежность" values={ownerships} onChange={setOwnerships} options={ownershipOptions} allLabel="Любая принадлежность" />
            <CommonFilterMultiSelect label="Корпуса и базы" values={siteIds} onChange={setSiteIds} allLabel="Все корпуса и базы" disabled={!roomTypes}
                options={[{ value: "", label: "Без корпуса или базы" }, ...sites.map(site => ({ value: site.id, label: site.archived ? `${site.name} (архив)` : site.name }))]} />
            <CommonFilterMultiSelect label="Этажи" values={floors} onChange={setFloors} allLabel="Все этажи" options={floorOptions} disabled={!floorOptions.length} />
            <Field title="Состояние"><select className={selectClass} value={archived === undefined ? "all" : archived ? "archive" : "active"}
                onChange={e => setArchived(e.target.value === "all" ? undefined : e.target.value === "archive")}>
                <option value="active">Действующие</option><option value="archive">Архив</option><option value="all">Все помещения</option>
            </select></Field>
        </div>
        {(canViewMap || roomId) && <div className="flex flex-wrap gap-3 text-sm">
            {canViewMap && <Link className="portal-action-row inline-flex min-h-11 items-center rounded-xl px-2 text-brand underline underline-offset-4" to={`${ROUTE.USER.INFRASTRUCTURE}?view=model`}>Карта помещений · корпус № 1</Link>}
            {roomId && <Link className="portal-action-row inline-flex min-h-11 items-center rounded-xl px-2 text-brand underline underline-offset-4" to={ROUTE.FACILITIES}>Все помещения</Link>}
        </div>}
        {rows && <p role="status" className="text-sm text-muted-foreground tabular-nums">Помещений {rows.length}
            {teachingRooms.length > 0 && ` · Известных мест ${known.reduce((sum, record) => sum + (record.room?.capacity ?? 0), 0)}`}
            {known.length < teachingRooms.length && ` · Вместимость не указана у ${teachingRooms.length - known.length} учебных помещений`}</p>}
        {actionError && <p role="alert" className="text-destructive">{actionError}</p>}
        {catalogError && <CommonServiceError hint={catalogError} onRetry={refreshCatalog} />}
        <CommonControlState isLoading={!rows} isError={!!error} isEmpty={rows?.length === 0}
            error={<CommonServiceError hint={error} onRetry={refresh} />} empty={<p>По выбранным фильтрам помещений нет.</p>}>
            <div className="grid gap-3">{rows?.map(record => {
                const room = record.room!;
                return <Card key={room.id} className={cn(
                    "gap-3 p-4 transition-colors @min-[45rem]/page:flex-row @min-[45rem]/page:items-start @min-[45rem]/page:justify-between",
                    (canEditRoom || canAssignDepartment) && !busy && "portal-action-card",
                )}>
                    <RoomDetails room={room} site={siteById.get(room.siteId)} types={roomTypes} />
                    {(canEditRoom || canAssignDepartment) && <div className="flex shrink-0 flex-wrap gap-2">
                        <Button size="sm" variant="outline" disabled={busy} onClick={() => setEditing(record)}>Изменить</Button>
                        {canEditRoom && <Button size="sm" variant="ghost" disabled={busy} onClick={() => archive(record)}>{record.archived ? "Восстановить" : "В архив"}</Button>}
                    </div>}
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
