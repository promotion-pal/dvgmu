import { useState, type FormEvent } from "react";
import { ConnectError } from "@connectrpc/connect";
import { RoomOwnership, RoomPurpose, type RoomRecord } from "@fesmu/contract/facilities/service/room.service_pb";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { roomClient } from "./facilities.api";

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

export function RoomForm({ record, onClose, onSaved }: { record?: RoomRecord; onClose: () => void; onSaved: () => void }) {
    const room = record?.room;
    const [id] = useState(() => room?.id ?? crypto.randomUUID());
    const [closures, setClosures] = useState(() => (room?.closures ?? []).map(c => ({ dateFrom: c.dateFrom, dateTo: c.dateTo, reason: c.reason, key: crypto.randomUUID() })));
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const text = (key: string) => String(data.get(key) ?? "").trim();
        const closes = minute(text("closes"));
        setBusy(true);
        setError("");
        try {
            await roomClient.roomSave({ expectedRevision: record?.revision ?? 0n, room: {
                id, name: text("name"), ownership: Number(text("ownership")), purpose: Number(text("purpose")),
                capacity: text("capacity") ? Number(text("capacity")) : undefined,
                siteId: text("site"), location: text("location"),
                equipment: text("equipment").split(",").map(item => item.trim()).filter(Boolean),
                opensAt: minute(text("opens")), closesAt: closes === 0 ? 1440 : closes,
                closures: closures.map(c => ({ dateFrom: c.dateFrom, dateTo: c.dateTo, reason: c.reason.trim() })),
            } });
            onSaved();
        } catch (cause) {
            setError(ConnectError.from(cause).rawMessage);
        } finally {
            setBusy(false);
        }
    }
    return <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
            <DialogHeader><DialogTitle>{room ? "Изменить помещение" : "Новое помещение"}</DialogTitle></DialogHeader>
            <form onSubmit={submit}><fieldset disabled={busy} className="grid gap-4">
                <Field title="Название"><Input name="name" defaultValue={room?.name} required autoFocus /></Field>
                <div className="grid gap-3 sm:grid-cols-2">
                    <Field title="Назначение"><select className={selectClass} name="purpose" defaultValue={room?.purpose ?? RoomPurpose.TEACHING}>
                        <option value={RoomPurpose.TEACHING}>Учебное</option><option value={RoomPurpose.NON_TEACHING}>Неучебное</option>
                    </select></Field>
                    <Field title="Принадлежность"><select className={selectClass} name="ownership" defaultValue={room?.ownership ?? RoomOwnership.UNIVERSITY}>
                        <option value={RoomOwnership.UNSPECIFIED}>Не уточнена</option><option value={RoomOwnership.UNIVERSITY}>ДВГМУ</option><option value={RoomOwnership.EXTERNAL}>Внешняя площадка</option>
                    </select></Field>
                </div>
                <Field title="Вместимость, мест"><Input name="capacity" type="number" min={1} max={2147483647} defaultValue={room?.capacity} placeholder="Не указана" /></Field>
                <Field title="Адрес или ориентир"><Input name="location" defaultValue={room?.location} /></Field>
                <Field title="Код корпуса в расписании"><Input name="site" defaultValue={room?.siteId} /></Field>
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
                {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
                <Button type="submit">Сохранить</Button>
            </fieldset></form>
        </DialogContent>
    </Dialog>;
}
