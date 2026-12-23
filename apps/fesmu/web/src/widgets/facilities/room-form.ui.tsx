import { useId, useState, type FormEvent } from "react";
import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { RoomOwnership, RoomPurpose, RoomSchema, type RoomRecord, type RoomType, type Site } from "@fesmu/contract/facilities/service/room.service_pb";
import { SearchableFilterSelect } from "@/shared/components/filter";
import { DEPARTMENT_OPTIONS, TEACHING_DEPARTMENT_OPTIONS, teachingDepartmentLabel } from "@/shared/config/departments";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { Textarea } from "@/shared/ui/textarea";
import { roomClient, saveRoom } from "./facilities.api";
import { siteLabels } from "./site-labels";
import { roomTitle } from "./room-import.model";

import { Field, SiteField, selectClass } from "./fields.ui";

function clock(minute?: number) {
    if (minute === undefined) return "";
    return [Math.floor(minute / 60) % 24, minute % 60].map(n => String(n).padStart(2, "0")).join(":");
}

function minute(value: string) {
    if (!value) return undefined;
    const [hour, min] = value.split(":").map(Number);
    return hour * 60 + min;
}

const multipleDepartments = -1;

export function RoomForm({ record, roomTypes, sites, equipmentNames, equipmentError, canEditRoom, canAssignDepartment, onClose, onSaved, onConflict, onReload, onRetryEquipment }: {
    record?: RoomRecord; roomTypes: RoomType[]; sites: Site[]; equipmentNames?: string[]; equipmentError: string;
    canEditRoom: boolean; canAssignDepartment: boolean; onClose: () => void; onSaved: () => void;
    onConflict: () => void; onReload: (record: RoomRecord) => void; onRetryEquipment: () => void;
}) {
    const room = record?.room;
    const profile = room?.profile;
    const equipmentId = useId();
    const [id] = useState(() => room?.id ?? crypto.randomUUID());
    const [purpose, setPurpose] = useState(room?.purpose ?? RoomPurpose.TEACHING);
    const [ownership, setOwnership] = useState(room?.ownership ?? RoomOwnership.UNIVERSITY);
    const [equipment, setEquipment] = useState(() => room?.equipment ?? []);
    const [hasWorkingHours, setHasWorkingHours] = useState(room?.opensAt !== undefined && room.closesAt !== undefined);
    const [closures, setClosures] = useState(() => (room?.closures ?? []).map(c => ({ dateFrom: c.dateFrom, dateTo: c.dateTo, reason: c.reason, key: crypto.randomUUID() })));
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [conflict, setConflict] = useState(false);
    const [departmentChoice, setDepartmentChoice] = useState<number>();
    const [departmentIds, setDepartmentIds] = useState(() => room?.departments?.ids ?? []);
    const [siteId, setSiteId] = useState(room?.siteId ?? "");
    const [address, setAddress] = useState(room?.siteId ? "" : room?.location ?? "");
    const [floor, setFloor] = useState(room?.floor?.toString() ?? "");
    const labels = siteLabels(sites);
    for (const item of sites) {
        if (item.archived && item.id !== room?.siteId) labels.delete(item.id);
    }
    if (room?.siteId && !labels.has(room.siteId)) labels.set(room.siteId, room.siteId);
    const site = sites.find(item => item.id === siteId);
    const addressRequired = !room || !!room.siteId || !!room.location;
    const siteFloors = ownership !== RoomOwnership.EXTERNAL ? site?.floors?.numbers : undefined;
    const isTeaching = purpose === RoomPurpose.TEACHING;
    const initialDepartment = departmentIds.length > 1 ? multipleDepartments : departmentIds[0] ?? 0;
    const canAttach = !record?.archived;
    const department = canAttach || departmentChoice === 0 ? departmentChoice ?? initialDepartment : initialDepartment;
    const departmentChanged = canAssignDepartment && department !== initialDepartment;

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (conflict) return;
        const data = new FormData(event.currentTarget);
        const text = (key: string) => String(data.get(key) ?? "").trim();
        const closes = minute(text("closes"));
        setBusy(true);
        setError("");
        try {
            if (canEditRoom) {
                const placement = {
                    siteId, address: siteId ? "" : address.trim(),
                    floor: text("floor") === "" ? undefined : Number(text("floor")), roomNumber: text("roomNumber"),
                };
                const details = create(RoomSchema, {
                    id, name: text("name"), ownership, purpose,
                    description: text("description") || (room?.description === undefined ? undefined : ""),
                    typeCode: text("typeCode") || (room?.typeCode === undefined ? undefined : ""),
                    capacity: purpose === RoomPurpose.UNSPECIFIED ? room?.capacity : isTeaching && text("capacity") ? Number(text("capacity")) : undefined,
                    profile: {
                        areaM2: text("area") ? Number(text("area")) : undefined,
                        responsibleDepartmentId: text("responsibleDepartment") ? Number(text("responsibleDepartment")) : undefined,
                        responsibleContact: text("responsibleContact"),
                        bookable: text("bookable") ? text("bookable") === "true" : undefined,
                    },
                    siteId, location: siteId && !site && siteId === room?.siteId ? room.location : placement.address,
                    floor: placement.floor, roomNumber: placement.roomNumber,
                    equipment,
                    opensAt: minute(text("opens")), closesAt: closes === 0 ? 1440 : closes,
                    closures: closures.map(c => ({ dateFrom: c.dateFrom, dateTo: c.dateTo, reason: c.reason.trim() })),
                });
                const saved = await saveRoom(details, placement, record, departmentChanged ? department : undefined);
                if (!saved) {
                    setConflict(true);
                    onConflict();
                    return;
                }
            } else if (departmentChanged) {
                await roomClient.roomDepartmentSave({ roomId: id, departmentId: department, expectedDepartmentIds: departmentIds });
            }
            onSaved();
        } catch (cause) {
            const failure = ConnectError.from(cause);
            if (!canEditRoom && failure.code === Code.Aborted) {
                try {
                    const latest = await roomClient.roomByID({ id });
                    setDepartmentChoice(undefined);
                    setDepartmentIds(latest.room?.departments?.ids ?? []);
                    onConflict();
                } catch (loadError) {
                    setError(ConnectError.from(loadError).rawMessage);
                    return;
                }
            }
            setError(failure.rawMessage);
        } finally {
            setBusy(false);
        }
    }

    async function reload() {
        setBusy(true);
        setError("");
        try {
            onReload(await roomClient.roomByID({ id }));
        } catch (cause) {
            setError(ConnectError.from(cause).rawMessage);
        } finally {
            setBusy(false);
        }
    }

    return <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
        <DialogContent className={canEditRoom ? "grid-cols-1 sm:max-w-4xl" : "grid-cols-1"} {...(!room && { "aria-describedby": undefined })}>
            <DialogHeader><DialogTitle>{room ? "Изменить помещение" : "Новое помещение"}</DialogTitle>
                {room && <DialogDescription className="wrap-anywhere">{roomTitle(room.name, room.roomNumber, labels.get(room.siteId) || room.siteId || room.location)}</DialogDescription>}
            </DialogHeader>
            <form className="@container" onSubmit={submit} aria-busy={busy}><fieldset disabled={busy} className="grid min-w-0 grid-cols-1 gap-4">
                {canEditRoom && <>
                    <Field title="Название *"><Input name="name" defaultValue={room?.name} required autoFocus /></Field>
                    <Field title="Описание"><Textarea name="description" defaultValue={room?.description} /></Field>
                    <Field title="Тип помещения"><select className={selectClass} name="typeCode" defaultValue={room?.typeCode ?? ""}>
                        <option value="">Не указан</option>
                        {roomTypes.map(type => <option key={type.code} value={type.code}>{type.name}</option>)}
                    </select></Field>
                    <div className="grid grid-cols-1 gap-3 @min-[45rem]:grid-cols-2">
                        <Field title="Назначение"><select className={selectClass} value={purpose} onChange={event => setPurpose(Number(event.target.value))}>
                            {room?.purpose === RoomPurpose.UNSPECIFIED && <option value={RoomPurpose.UNSPECIFIED}>Не уточнено</option>}
                            <option value={RoomPurpose.TEACHING}>Учебное</option><option value={RoomPurpose.NON_TEACHING}>Неучебное</option>
                        </select></Field>
                        <Field title="Принадлежность"><select className={selectClass} value={ownership} onChange={event => {
                            const value = Number(event.target.value);
                            setOwnership(value);
                            if (value !== RoomOwnership.EXTERNAL && site?.floors && !site.floors.numbers.includes(Number(floor))) setFloor("");
                        }}>
                            <option value={RoomOwnership.UNSPECIFIED}>Не уточнена</option><option value={RoomOwnership.UNIVERSITY}>ДВГМУ</option><option value={RoomOwnership.EXTERNAL}>Внешняя площадка</option>
                        </select></Field>
                    </div>
                </>}
                {canEditRoom && <h3 className="h4 border-t pt-4">Ответственные</h3>}
                {canAssignDepartment && <div className="grid min-w-0 gap-1">
                    <Field title="Кафедра"><select className={`${selectClass} w-full min-w-0`} value={department}
                        disabled={!canAttach && !initialDepartment} onChange={event => setDepartmentChoice(Number(event.target.value))}>
                        <option value={0}>Не закреплено</option>
                        {initialDepartment === multipleDepartments && <option value={multipleDepartments} disabled>Закреплено за несколькими кафедрами</option>}
                        {initialDepartment > 0 && !TEACHING_DEPARTMENT_OPTIONS.some(d => d.value === initialDepartment) &&
                            <option value={initialDepartment} disabled>{teachingDepartmentLabel(initialDepartment)}</option>}
                        {TEACHING_DEPARTMENT_OPTIONS.map(d => <option key={d.value} value={d.value} disabled={!canAttach}>{d.label}</option>)}
                    </select></Field>
                    {department === multipleDepartments && <p className="text-sm text-muted-foreground">{departmentIds.map(teachingDepartmentLabel).join(", ")}</p>}
                </div>}
                {canEditRoom && <>
                    <Field title="Ответственное подразделение">
                        <select className={`${selectClass} w-full min-w-0`} name="responsibleDepartment" defaultValue={profile?.responsibleDepartmentId ?? ""}>
                            <option value="">Не указано</option>
                            {profile?.responsibleDepartmentId !== undefined && !DEPARTMENT_OPTIONS.some(d => d.value === profile.responsibleDepartmentId) &&
                                <option value={profile.responsibleDepartmentId}>Подразделение (код MDM {profile.responsibleDepartmentId})</option>}
                            {DEPARTMENT_OPTIONS.map(d => <option key={d.value} value={d.value}>{d.label}</option>)}
                        </select>
                    </Field>
                    <Field title="Рабочий контакт ответственного">
                        <Input name="responsibleContact" maxLength={256} defaultValue={profile?.responsibleContact} placeholder="Телефон или электронная почта" />
                    </Field>
                    <h3 className="h4 border-t pt-4">Характеристики и расположение</h3>
                    <div className="grid grid-cols-1 gap-3 @min-[45rem]:grid-cols-2">
                        <Field title="Площадь, м²"><Input name="area" type="number" min={Number.MIN_VALUE} step="any" defaultValue={profile?.areaM2} placeholder="Не указана" /></Field>
                        {isTeaching && <Field title="Вместимость, мест"><Input name="capacity" type="number" min={1} max={2147483647} defaultValue={room?.capacity} placeholder="Не указана" /></Field>}
                    </div>
                    <Field title="Можно бронировать">
                        <select className={selectClass} name="bookable" defaultValue={profile?.bookable?.toString() ?? ""}>
                            <option value="">Не указано</option><option value="true">Да</option><option value="false">Нет</option>
                        </select>
                    </Field>
                    <p className="rounded-xl bg-muted p-3 text-sm text-muted-foreground">Для бронирования через календарь зала выберите «Да» и свяжите помещение с календарём.</p>
                    <div className="grid min-w-0 gap-3">
                        <SiteField label="Корпус или клиническая база" allLabel="Отдельный адрес" labels={labels} value={siteId} disabled={busy}
                            onChange={value => {
                                setSiteId(value);
                                setFloor("");
                            }} />
                        {siteId ? <p className="text-sm text-muted-foreground">{site?.address ?? room?.location}</p> :
                            <Field title={addressRequired ? "Полный адрес *" : "Полный адрес"}><Input value={address} onChange={event => setAddress(event.target.value)} autoComplete="street-address" placeholder="Город, улица, дом"
                                required={addressRequired} /></Field>}
                        <div className="grid grid-cols-1 gap-3 @min-[45rem]:grid-cols-2">
                            {!site?.clinical && <Field title="Этаж">{siteFloors ?
                                <select className={selectClass} name="floor" value={floor} onChange={event => setFloor(event.target.value)}>
                                    <option value="">Не указан</option>
                                    {siteFloors.map(number => <option key={number} value={number}>{number}</option>)}
                                </select> :
                                <Input name="floor" type="number" min={-2147483648} max={2147483647} value={floor} onChange={event => setFloor(event.target.value)} />}
                            </Field>}
                            <Field title="Номер помещения"><Input name="roomNumber" defaultValue={room?.roomNumber} /></Field>
                        </div>
                    </div>
                    <div className="grid min-w-0 gap-1 text-sm font-medium">
                        <label htmlFor={equipmentId}>Оборудование</label>
                        <SearchableFilterSelect id={equipmentId} label="Оборудование" multiple values={equipment} onChange={setEquipment}
                            options={equipmentNames?.map(name => ({ label: name, value: name })) ?? []} emptyLabel="Выбрать оборудование"
                            allLabel="Очистить выбор" disabled={busy || !equipmentNames} wrap modal />
                        {equipmentError && <div className="flex flex-wrap items-center gap-2">
                            <p role="status" className="text-muted-foreground">Справочник оборудования недоступен.</p>
                            <Button type="button" variant="outline" size="sm" onClick={onRetryEquipment}>Повторить</Button>
                        </div>}
                    </div>
                    <fieldset className="grid grid-cols-1 gap-3">
                        <legend className="h4 mb-2 w-full border-t pt-4">Время работы</legend>
                        <label aria-disabled={busy} className="portal-action-row flex min-h-11 items-center gap-2 rounded-xl px-2 text-sm font-medium">
                            <input className="size-4 shrink-0 accent-primary" type="checkbox" checked={hasWorkingHours} onChange={event => setHasWorkingHours(event.target.checked)} />Есть время работы
                        </label>
                        <fieldset hidden={!hasWorkingHours} disabled={!hasWorkingHours}>
                            <div className="grid grid-cols-1 gap-3 @min-[45rem]:grid-cols-2">
                                <Field title="С *"><Input name="opens" type="time" required defaultValue={clock(room?.opensAt)} /></Field>
                                <Field title="До *"><Input name="closes" type="time" required defaultValue={clock(room?.closesAt)} /></Field>
                            </div>
                        </fieldset>
                    </fieldset>
                    <section className="grid grid-cols-1 gap-2"><h3 className="h4">Временное закрытие</h3>
                        {closures.map(c => <div key={c.key} className="grid grid-cols-1 gap-2 rounded-xl bg-muted p-3">
                            {(["dateFrom", "dateTo", "reason"] as const).map((field, i) => <Field key={field} title={["С даты *", "По дату включительно *", "Причина"][i]}>
                                <Input type={field === "reason" ? "text" : "date"} required={field !== "reason"} value={c[field]} min={field === "dateTo" ? c.dateFrom : undefined}
                                    onChange={event => setClosures(rows => rows.map(row => row.key === c.key ? { ...row, [field]: event.target.value } : row))} />
                            </Field>)}
                            <Button type="button" variant="ghost" onClick={() => setClosures(rows => rows.filter(row => row.key !== c.key))}>Убрать период</Button>
                        </div>)}
                        <Button type="button" variant="outline" onClick={() => setClosures(rows => [...rows, {
                            key: crypto.randomUUID(), dateFrom: "", dateTo: "", reason: "",
                        }])}>Добавить период</Button>
                    </section>
                </>}
                {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
                {conflict && <div className="grid gap-2">
                    <p role="alert" className="text-sm text-destructive">Карточку изменили. При открытии актуальной версии ваши несохранённые правки будут сброшены.</p>
                    <Button type="button" variant="outline" onClick={() => void reload()}>Открыть актуальную карточку</Button>
                </div>}
                <div className="flex flex-wrap justify-end gap-2 border-t pt-4">
                    <Button type="button" variant="outline" onClick={onClose}>Отмена</Button>
                    <Button type="submit" disabled={!!conflict || (!canEditRoom && !departmentChanged)}>Сохранить</Button>
                </div>
            </fieldset></form>
        </DialogContent>
    </Dialog>;
}
