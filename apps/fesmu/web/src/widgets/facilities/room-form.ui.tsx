import { useEffect, useState, type FormEvent } from "react";
import { create, equals } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { RoomOwnership, RoomPurpose, RoomSchema, type Room, type RoomRecord, type Site } from "@fesmu/contract/facilities/service/room.service_pb";
import { TEACHING_DEPARTMENT_OPTIONS, teachingDepartmentLabel } from "@/shared/config/departments";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { fetchSites, roomClient } from "./facilities.api";

import { Field, selectClass } from "./fields.ui";

function clock(minute?: number) {
    if (minute === undefined) return "";
    return [Math.floor(minute / 60) % 24, minute % 60].map(n => String(n).padStart(2, "0")).join(":");
}

function minute(value: string) {
    if (!value) return undefined;
    const [hour, min] = value.split(":").map(Number);
    return hour * 60 + min;
}

async function saveRoom(room: Room, expectedRevision: bigint, departmentId?: number) {
    try {
        return await roomClient.roomSave({ room, expectedRevision, departmentId });
    } catch (cause) {
        if (ConnectError.from(cause).code !== Code.Aborted) throw cause;
        const latest = await roomClient.roomByID({ id: room.id });
        const ids = latest.room?.departments?.ids ?? [];
        const sameDepartment = departmentId === undefined || (departmentId === 0 ? ids.length === 0 : ids.length === 1 && ids[0] === departmentId);
        if (latest.room && sameDepartment && equals(RoomSchema, create(RoomSchema, { ...latest.room, departments: undefined }), room)) return latest;
        throw cause;
    }
}

const multipleDepartments = -1;

export function RoomForm({ record, canEditRoom, canAssignDepartment, onClose, onSaved }: {
    record?: RoomRecord; canEditRoom: boolean; canAssignDepartment: boolean; onClose: () => void; onSaved: () => void;
}) {
    const room = record?.room;
    const [id] = useState(() => room?.id ?? crypto.randomUUID());
    const [purpose, setPurpose] = useState(room?.purpose ?? RoomPurpose.TEACHING);
    const [closures, setClosures] = useState(() => (room?.closures ?? []).map(c => ({ dateFrom: c.dateFrom, dateTo: c.dateTo, reason: c.reason, key: crypto.randomUUID() })));
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [departmentChoice, setDepartmentChoice] = useState<number>();
    const [departmentIds, setDepartmentIds] = useState(() => room?.departments?.ids ?? []);
    const [siteId, setSiteId] = useState(room?.siteId ?? "");
    const [sites, setSites] = useState<Site[]>([]);
    const [siteError, setSiteError] = useState("");
    const initialDepartment = departmentIds.length > 1 ? multipleDepartments : departmentIds[0] ?? 0;
    const canAttach = !record?.archived && purpose === RoomPurpose.TEACHING;
    const department = canAttach || departmentChoice === 0 ? departmentChoice ?? initialDepartment : initialDepartment;
    const departmentChanged = canAssignDepartment && department !== initialDepartment;

    useEffect(() => {
        if (!canEditRoom) return;
        const controller = new AbortController();
        fetchSites(controller.signal).then(result => {
            if (!controller.signal.aborted) setSites(result);
        }, cause => {
            if (!controller.signal.aborted) setSiteError(ConnectError.from(cause).rawMessage);
        });
        return () => controller.abort();
    }, [canEditRoom]);

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const text = (key: string) => String(data.get(key) ?? "").trim();
        const closes = minute(text("closes"));
        setBusy(true);
        setError("");
        try {
            if (canEditRoom) {
                const details = create(RoomSchema, {
                    id, name: text("name"), ownership: Number(text("ownership")), purpose,
                    capacity: text("capacity") ? Number(text("capacity")) : undefined,
                    siteId, location: text("location"),
                    equipment: text("equipment").split(",").map(item => item.trim()).filter(Boolean),
                    opensAt: minute(text("opens")), closesAt: closes === 0 ? 1440 : closes,
                    closures: closures.map(c => ({ dateFrom: c.dateFrom, dateTo: c.dateTo, reason: c.reason.trim() })),
                });
                await saveRoom(details, record?.revision ?? 0n, departmentChanged ? department : undefined);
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
    return <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto" {...(!room && { "aria-describedby": undefined })}>
            <DialogHeader><DialogTitle>{room ? "Изменить помещение" : "Новое помещение"}</DialogTitle>
                {room && <DialogDescription>{room.name}</DialogDescription>}
            </DialogHeader>
            <form onSubmit={submit}><fieldset disabled={busy} className="grid min-w-0 gap-4">
                {canEditRoom && <>
                    <Field title="Название"><Input name="name" defaultValue={room?.name} required autoFocus /></Field>
                    <div className="grid gap-3 sm:grid-cols-2">
                        <Field title="Назначение"><select className={selectClass} value={purpose} onChange={event => setPurpose(Number(event.target.value))}>
                            <option value={RoomPurpose.TEACHING}>Учебное</option><option value={RoomPurpose.NON_TEACHING}>Неучебное</option>
                        </select></Field>
                        <Field title="Принадлежность"><select className={selectClass} name="ownership" defaultValue={room?.ownership ?? RoomOwnership.UNIVERSITY}>
                            <option value={RoomOwnership.UNSPECIFIED}>Не уточнена</option><option value={RoomOwnership.UNIVERSITY}>ДВГМУ</option><option value={RoomOwnership.EXTERNAL}>Внешняя площадка</option>
                        </select></Field>
                    </div>
                </>}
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
                    <Field title="Вместимость, мест"><Input name="capacity" type="number" min={1} max={2147483647} defaultValue={room?.capacity} placeholder="Не указана" /></Field>
                    <Field title="Адрес или ориентир"><Input name="location" defaultValue={room?.location} /></Field>
                    <Field title="Корпус или клиническая база"><select className={selectClass} name="site" value={siteId} onChange={event => setSiteId(event.target.value)}>
                        <option value="">Не указан</option>
                        {room?.siteId && !sites.some(site => site.id === room.siteId) && <option value={room.siteId}>{room.siteId}</option>}
                        {sites.map(site => <option key={site.id} value={site.id}>{site.name}</option>)}
                    </select></Field>
                    {siteError && <p role="alert" className="text-sm text-destructive">{siteError}</p>}
                    <Field title="Оборудование через запятую"><Input name="equipment" defaultValue={room?.equipment.join(", ")} /></Field>
                    <div className="grid grid-cols-2 gap-3">
                        <Field title="Открытие"><Input name="opens" type="time" defaultValue={clock(room?.opensAt)} /></Field>
                        <Field title="Закрытие"><Input name="closes" type="time" defaultValue={clock(room?.closesAt)} /></Field>
                    </div>
                    <section className="grid gap-2"><h3 className="font-medium">Временное закрытие</h3>
                        {closures.map(c => <div key={c.key} className="grid gap-2 rounded-md border p-3">
                            {(["dateFrom", "dateTo", "reason"] as const).map((field, i) => <Field key={field} title={["С даты", "По дату включительно", "Причина"][i]}>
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
                <Button type="submit" disabled={!canEditRoom && !departmentChanged}>Сохранить</Button>
            </fieldset></form>
        </DialogContent>
    </Dialog>;
}
