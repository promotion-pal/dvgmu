import { useEffect, useRef, useState } from "react";
import { Code, ConnectError } from "@connectrpc/connect";
import { RoomOwnership, RoomPurpose, type RoomRecord, type RoomType, type Site } from "@fesmu/contract/facilities/service/room.service_pb";
import { CommonFilterSelect } from "@/shared/components/filter";
import { teachingDepartmentLabel } from "@/shared/config/departments";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { fetchRoomImport, fetchRooms, fetchSites, roomClient } from "./facilities.api";
import { siteLabels } from "./site-labels";
import { Field, selectClass } from "./fields.ui";
import { departmentOptions, groupRooms, importSiteLabel, locationKey, newRoomChoice, normalize, numberKey, proposedSite, roomAction, roomTitle, unavailableRoom,
    type RoomImportChoice, type RoomLocation, type RoomSource } from "./room-import.model";

const separateAddress = "__room_import_address__";
const kindLabels: Record<string, string> = { lecture: "Лекционный зал", computer: "Компьютерный класс", shared: "Межкафедральное" };

function message(error: unknown) {
    return ConnectError.from(error).rawMessage;
}

async function stableId(prefix: string, value: string) {
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
    return prefix + Array.from(hash.slice(0, 20), byte => byte.toString(16).padStart(2, "0")).join("");
}

type RoomAction = ReturnType<typeof roomAction>;

async function writeRoom(action: RoomAction, site: RoomLocation) {
    const previous = action.record?.room;
    const departmentId = previous?.departments?.ids.length || !action.department ? undefined : action.department;
    if (action.action === "attach" && previous && departmentId) {
        try {
            const result = await roomClient.roomDepartmentSave({
                roomId: previous.id, departmentId, expectedDepartmentIds: [], expectedRevision: action.record?.revision, requireActiveTeaching: true,
            });
            if (result.record?.room) return result.record;
            return await roomClient.roomByID({ id: previous.id });
        } catch (cause) {
            const latest = await roomClient.roomByID({ id: previous.id }).catch(() => undefined);
            const departments = latest?.room?.departments?.ids;
            if (latest?.room?.siteId === site.id && (site.id || normalize(latest.room.location) === normalize(site.address)) &&
                numberKey(latest.room.roomNumber) === numberKey(previous.roomNumber) && latest.room.name === previous.name &&
                !unavailableRoom(latest) && departments?.length === 1 && departments[0] === departmentId) return latest;
            throw cause;
        }
    }
    const roomNumber = previous?.roomNumber || action.number;
    const address = site.id ? "" : site.address;
    const id = previous?.id ?? await stableId("room-import-", JSON.stringify([site.id || ["address", normalize(address)],
        roomNumber ? ["number", numberKey(roomNumber)] : ["name", normalize(action.name)]]));
    const room = previous ? { ...previous, roomNumber, capacity: previous.capacity ?? action.capacity, typeCode: previous.typeCode || action.typeCode || undefined } :
        { id, siteId: site.id, location: address, name: action.name, roomNumber, capacity: action.capacity, typeCode: action.typeCode || undefined, ownership: action.ownership, purpose: RoomPurpose.TEACHING };
    try {
        return await roomClient.roomSave({ room, placement: { siteId: site.id, address, roomNumber, floor: site.clinical ? undefined : previous?.floor },
            departmentId, expectedRevision: action.record?.revision ?? 0n, requireActiveTeaching: true });
    } catch (cause) {
        const error = ConnectError.from(cause);
        if (error.code === Code.Aborted || error.code === Code.Unavailable || error.code === Code.DeadlineExceeded) {
            const latest = await roomClient.roomByID({ id }).catch(() => undefined);
            if (latest?.room && !unavailableRoom(latest) && latest.room.siteId === site.id && (site.id || normalize(latest.room.location) === normalize(address)) && latest.room.name === room.name &&
                numberKey(latest.room.roomNumber) === numberKey(roomNumber) && latest.room.capacity === room.capacity &&
                latest.room.typeCode === room.typeCode && latest.room.ownership === room.ownership &&
                (departmentId === undefined || latest.room.departments?.ids.length === 1 && latest.room.departments.ids[0] === departmentId)) return latest;
        }
        throw cause;
    }
}

export function RoomImport({ canEditRoom, roomTypes, onClose, onSaved }: {
    canEditRoom: boolean; roomTypes: RoomType[]; onClose: () => void; onSaved: () => void;
}) {
    const [columns, setColumns] = useState<RoomSource[]>([]);
    const [sites, setSites] = useState<Site[]>([]);
    const [rooms, setRooms] = useState<RoomRecord[]>([]);
    const [siteIds, setSiteIds] = useState<Record<string, string>>({});
    const [addresses, setAddresses] = useState<Record<string, string>>({});
    const [choices, setChoices] = useState<Record<string, RoomImportChoice>>({});
    const [selected, setSelected] = useState<string[]>([]);
    const [results, setResults] = useState<Record<string, string>>({});
    const [filter, setFilter] = useState("");
    const [editing, setEditing] = useState("");
    const [locationEditor, setLocationEditor] = useState<RoomSource>();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const reading = useRef<AbortController | null>(null);
    useEffect(() => () => reading.current?.abort(), []);

    const labels = siteLabels(sites);
    const fullLabels = siteLabels(sites, true);
    const siteById = new Map(sites.map(site => [site.id, site]));
    const locations = [...new Map(columns.map(column => [locationKey(column), column])).entries()];
    const resolved = new Map<string, RoomLocation | undefined>(locations.map(([key, column]) => {
        const address = (addresses[key] ?? column.address).trim();
        return [key, siteIds[key] === separateAddress ? address && !column.clinical
            ? { id: "", name: "", address, clinical: false, archived: false } : undefined : siteById.get(siteIds[key])];
    }));
    const boundLocations = Object.fromEntries([...resolved.entries()].map(([key, place]) =>
        [key, place?.id || (place?.address ? `address:${normalize(place.address)}` : "")]));
    const records = groupRooms(columns, boundLocations).map(row => {
        const choice = choices[row.id] ?? {};
        const site = resolved.get(row.location);
        return { row, choice, site, preview: roomAction(row, choice, site, rooms, roomTypes, canEditRoom) };
    });
    const visible = records.filter(({ row }) => !filter || row.columns.some(column => locationKey(column) === filter));
    const ready = records.filter(({ row, preview }) => preview.action && results[row.id] !== "Сохранено");
    const pending = ready.filter(({ row }) => selected.includes(row.id));

    function changeChoice(id: string, changes: RoomImportChoice) {
        setChoices(previous => ({ ...previous, [id]: { ...previous[id], ...changes } }));
        setResults(previous => ({ ...previous, [id]: "" }));
        setSelected(previous => previous.filter(key => key !== id));
    }

    function mapSite(location: string, siteId: string) {
        setSiteIds(previous => ({ ...previous, [location]: siteId }));
        setSelected([]);
        setEditing("");
    }

    async function read(file: File) {
        reading.current?.abort();
        const controller = new AbortController();
        reading.current = controller;
        const { signal } = controller;
        setBusy(true);
        setError("");
        setColumns([]);
        setChoices({});
        setAddresses({});
        setSelected([]);
        setResults({});
        setEditing("");
        setFilter("");
        setLocationEditor(undefined);
        try {
            const parsed = await fetchRoomImport(file, signal);
            const [nextSites, directory] = await Promise.all([fetchSites(signal), fetchRooms({}, signal)]);
            if (signal.aborted) return;
            setSites(nextSites);
            setRooms(directory.rooms);
            setSiteIds(Object.fromEntries(parsed.rooms.map(column => [locationKey(column), proposedSite(column, nextSites)])));
            setColumns(parsed.rooms);
        } catch (cause) {
            if (!signal.aborted) setError(message(cause));
        } finally {
            if (!signal.aborted) setBusy(false);
        }
    }

    async function saveLocation(form: HTMLFormElement, source: RoomSource) {
        const data = new FormData(form);
        const name = String(data.get("name") ?? "").trim();
        const address = String(data.get("address") ?? "").trim();
        if (!name || !address) { setError("Укажите название и полный адрес."); return; }
        setBusy(true);
        setError("");
        try {
            const current = await fetchSites(new AbortController().signal);
            const identity = locationKey({ ...source, site: name, address });
            const matching = current.filter(site => site.clinical === source.clinical &&
                locationKey({ ...source, site: site.name, address: site.address }) === identity);
            const id = await stableId("site-import-", JSON.stringify([source.clinical, identity]));
            if (matching.length > 1 || matching.some(site => site.archived)) {
                setSites(current);
                throw new Error("Сверьте совпадения площадки в реестре, включая архивные записи.");
            }
            const site = matching[0] ?? (await roomClient.siteSave({ site: { id, name, address, clinical: source.clinical, revision: 0n } })).site;
            if (!site || site.archived) throw new Error("Площадка недоступна.");
            setSites([...current.filter(item => item.id !== site.id), site]);
            mapSite(locationKey(source), site.id);
            setLocationEditor(undefined);
            onSaved();
        } catch (cause) {
            setError(message(cause));
        } finally {
            setBusy(false);
        }
    }

    async function saveRows() {
        setBusy(true);
        setError("");
        try {
            const signal = new AbortController().signal;
            const [currentSites, directory] = await Promise.all([fetchSites(signal), fetchRooms({}, signal)]);
            const byId = new Map(currentSites.map(site => [site.id, site]));
            const currentRooms = new Map(directory.rooms.map(record => [record.room!.id, record]));
            const feedback: Record<string, string> = {};
            for (const { row, choice, site, preview } of pending) {
                const currentSite = site?.id ? byId.get(site.id) : site;
                const current = roomAction(row, choice, currentSite, [...currentRooms.values()], roomTypes, canEditRoom, site);
                if (!currentSite || !current.action || preview.action !== current.action ||
                    current.roomId !== preview.roomId || current.record?.revision !== preview.record?.revision) {
                    feedback[row.id] = `Реестр изменился. ${current.status}. Проверьте строку повторно.`;
                    continue;
                }
                try {
                    const saved = await writeRoom(current, currentSite);
                    if (!saved.room) throw new Error("Помещение не найдено в ответе сервиса.");
                    currentRooms.set(saved.room.id, saved);
                    feedback[row.id] = "Сохранено";
                } catch (cause) {
                    feedback[row.id] = message(cause);
                }
            }
            setSites(currentSites);
            setRooms([...currentRooms.values()]);
            setResults(previous => ({ ...previous, ...feedback }));
            setSelected([]);
            if (Object.values(feedback).includes("Сохранено")) onSaved();
        } catch (cause) {
            setError(message(cause));
        } finally {
            setBusy(false);
        }
    }

    return <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
        <DialogContent className="@container grid-cols-1 wrap-anywhere sm:max-w-5xl">
            <DialogHeader>
                <DialogTitle>Загрузить аудитории из Excel</DialogTitle>
                <DialogDescription>Выберите книгу «ЭКРАН», сопоставьте корпуса и отметьте проверенные помещения.</DialogDescription>
            </DialogHeader>
            <div className="grid min-w-0 grid-cols-1 gap-2 rounded-xl bg-muted p-4">
                <Field title="Книга Excel">
                    <Input type="file" className="bg-background py-2 file:mr-3 file:rounded-full file:bg-muted file:px-3 file:text-brand" accept=".xlsx" disabled={busy} onChange={event => {
                        const file = event.target.files?.[0];
                        if (file) void read(file);
                    }} />
                </Field>
                <p className="text-sm text-muted-foreground">Формат .xlsx, до 700 КиБ</p>
            </div>
            {error && <p role="alert" className="text-destructive">{error}</p>}
            {busy && <p role="status">Обрабатываем запрос…</p>}
            {columns.length > 0 && <fieldset className="grid min-w-0 grid-cols-1 gap-4" disabled={busy} aria-busy={busy}>
                <details open className="grid grid-cols-1 rounded-xl border border-divider">
                    <summary className="portal-action-row min-h-11 rounded-xl px-3 py-3 text-lg font-semibold text-brand">Корпуса и базы</summary>
                    <ul className="grid gap-2 p-1">{locations.map(([key, source]) => <li key={key} aria-disabled={busy} className="portal-action-row grid gap-1 rounded-xl p-2">
                        <div className="flex flex-wrap items-end gap-2">
                            <CommonFilterSelect searchable wrap className="min-w-0 flex-1 basis-72" label={[source.site, source.address].filter(Boolean).join(" · ") || `Площадка · ${source.source}`}
                                value={siteIds[key] || undefined} allLabel="Выберите площадку"
                                disabled={busy}
                                options={[...sites.filter(site => !site.archived && site.clinical === source.clinical).map(site =>
                                    ({ value: site.id, label: fullLabels.get(site.id)!, selectedLabel: labels.get(site.id) })),
                                    ...(!source.clinical ? [{ value: separateAddress, label: "Отдельный адрес" }] : [])]}
                                onChange={id => mapSite(key, id ?? "")} />
                            {canEditRoom && !siteIds[key] && <Button variant="outline" type="button" onClick={() => setLocationEditor(source)}>Создать площадку</Button>}
                        </div>
                        {siteIds[key] === separateAddress && <Field title="Полный адрес">
                            <Input value={addresses[key] ?? source.address} onChange={event => {
                                const value = event.target.value;
                                setAddresses(previous => ({ ...previous, [key]: value }));
                                setSelected([]);
                                setEditing("");
                            }} />
                        </Field>}
                        {locationEditor && locationKey(locationEditor) === key && <form className="grid gap-2 rounded-md border p-3 @min-[45rem]:grid-cols-2"
                            onSubmit={event => { event.preventDefault(); void saveLocation(event.currentTarget, source); }}>
                            <Field title={source.clinical ? "Название клинической базы" : "Название корпуса"}><Input name="name" required defaultValue={source.site} /></Field>
                            <Field title="Полный адрес"><Input name="address" required defaultValue={source.address} /></Field>
                            <Button type="submit">Сохранить площадку</Button>
                            <Button variant="outline" type="button" onClick={() => setLocationEditor(undefined)}>Отмена</Button>
                        </form>}
                    </li>)}</ul>
                </details>
                <div className="flex flex-wrap items-end gap-2">
                    <CommonFilterSelect searchable wrap className="min-w-0 flex-1 basis-72" label="Показать площадку" allLabel="Все площадки" value={filter || undefined} disabled={busy}
                        options={locations.map(([value, column]) => ({ value, label: [column.site, column.address].filter(Boolean).join(" · ") || column.source }))}
                        onChange={value => setFilter(value ?? "")} />
                    <Button type="button" variant="outline" onClick={() => setSelected([...new Set([...selected, ...visible
                        .filter(({ row, preview }) => preview.action && results[row.id] !== "Сохранено").map(({ row }) => row.id)])])}>
                        Выбрать готовые строки
                    </Button>
                </div>
                <ul className="divide-y rounded-xl border border-divider">{visible.map(({ row, preview, site, choice }) => {
                    const record = preview.record?.room;
                    const siteLabel = importSiteLabel(site, labels, row.columns[0]);
                    const title = roomTitle(record?.name || preview.name, record?.roomNumber || preview.number, siteLabel);
                    const kind = row.kinds.map(value => kindLabels[value]).filter(Boolean).join(", ");
                    const summary = [kind, row.departments.join(", ") || "Общее помещение", row.capacities.length ? `${row.capacities.join(" / ")} мест` :
                        row.columns.map(column => column.capacityText).filter(Boolean).join(", ")].filter(Boolean).join(" · ");
                    return <li key={row.id} aria-disabled={busy} className="portal-action-row grid grid-cols-1 gap-2 px-3 py-3 first:rounded-t-xl last:rounded-b-xl">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                            <label className="flex min-h-11 min-w-0 flex-1 basis-72 items-start gap-2">
                                <input className="mt-1" type="checkbox" checked={selected.includes(row.id)} disabled={!preview.action || results[row.id] === "Сохранено"}
                                    onChange={event => setSelected(event.target.checked ? [...selected, row.id] : selected.filter(id => id !== row.id))} />
                                <span className="grid min-w-0 gap-1 wrap-anywhere"><span className="text-base font-semibold">{title}</span>
                                    <span className="text-xs text-muted-foreground">{row.columns.map(column => column.source).join(", ")} · {summary}</span>
                                    <span className={results[row.id] === "Сохранено" ? "font-medium text-success" : preview.action ? "font-medium" : "text-muted-foreground"}>
                                        {results[row.id] || preview.status}
                                    </span>
                                    {!!record?.departments?.ids.length && <span className="text-xs text-muted-foreground">{record.departments.ids.map(teachingDepartmentLabel).join(", ")}</span>}
                                    {record?.capacity !== undefined && preview.capacity !== undefined && record.capacity !== preview.capacity &&
                                        <span className="text-xs text-muted-foreground">В реестре {record.capacity} мест, в файле {preview.capacity}</span>}
                                </span>
                            </label>
                            <Button type="button" variant="outline" aria-expanded={editing === row.id} onClick={() => setEditing(editing === row.id ? "" : row.id)}>
                                {editing === row.id ? "Свернуть" : "Настроить"}
                            </Button>
                        </div>
                        {editing === row.id && <div className="grid min-w-0 grid-cols-1 gap-3 rounded-xl bg-muted p-3 @min-[45rem]:grid-cols-2">
                            <CommonFilterSelect searchable wrap className="min-w-0" disabled={busy} label="Карточка помещения" value={preview.roomId || undefined}
                                options={[{ value: newRoomChoice, label: "Новая карточка" }, ...preview.onSite.map(({ room, archived }) =>
                                    ({ value: room!.id, label: roomTitle(room!.name, room!.roomNumber, siteLabel) + (archived ? " (архив)" : "") }))]}
                                onChange={value => changeChoice(row.id, { roomId: value })} />
                            <CommonFilterSelect searchable wrap className="min-w-0" disabled={busy || Boolean(record?.departments?.ids.length)} label="Кафедра"
                                value={record?.departments?.ids.length ? String(record.departments.ids[0]) : preview.department?.toString()}
                                options={departmentOptions} onChange={value => changeChoice(row.id, { department: value === undefined ? undefined : Number(value) })} />
                            {canEditRoom && <>
                                {!record && <Field title="Название"><Input value={choice.name ?? row.name} onChange={event => changeChoice(row.id, { name: event.target.value })} /></Field>}
                                <Field title="Номер"><Input value={record?.roomNumber || (choice.number ?? row.number)} disabled={Boolean(record?.roomNumber)} onChange={event => changeChoice(row.id, { number: event.target.value })} /></Field>
                                <Field title="Вместимость, мест"><Input type="number" min={1} max={2147483647} placeholder="Не указана"
                                    disabled={record?.capacity !== undefined}
                                    value={record?.capacity ?? preview.capacityText} onChange={event => changeChoice(row.id, { capacity: event.target.value })} /></Field>
                                {preview.capacityConflict && choice.capacity === undefined && record?.capacity === undefined &&
                                    <Button type="button" variant="outline" className="self-end" onClick={() => changeChoice(row.id, { capacity: "" })}>Оставить без вместимости</Button>}
                                <Field title="Тип помещения"><select className={`${selectClass} min-w-0`} value={record?.typeCode || preview.typeCode}
                                    disabled={Boolean(record?.typeCode)} onChange={event => changeChoice(row.id, { typeCode: event.target.value })}>
                                    <option value="">Не указан</option>{roomTypes.map(type => <option key={type.code} value={type.code}>{type.name}</option>)}
                                </select></Field>
                                {!record && <Field title="Принадлежность"><select className={`${selectClass} min-w-0`} value={preview.ownership}
                                    onChange={event => changeChoice(row.id, { ownership: Number(event.target.value) })}>
                                    <option value={RoomOwnership.UNSPECIFIED}>Не уточнена</option><option value={RoomOwnership.UNIVERSITY}>ДВГМУ</option>
                                    <option value={RoomOwnership.EXTERNAL}>Внешняя площадка</option>
                                </select></Field>}
                            </>}
                        </div>}
                    </li>;
                })}</ul>
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <p role="status" className="text-sm text-muted-foreground tabular-nums">Готово к записи {ready.length} из {records.length}</p>
                    <Button type="button" disabled={!pending.length} onClick={() => void saveRows()}>Сохранить выбранные ({pending.length})</Button>
                </div>
            </fieldset>}
            <Button className="justify-self-end" type="button" disabled={busy} variant="outline" onClick={onClose}>Закрыть</Button>
        </DialogContent>
    </Dialog>;
}
