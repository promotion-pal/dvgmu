import { useState, type FormEvent } from "react";
import { ConnectError } from "@connectrpc/connect";
import type { Event, Issue } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import { EventType } from "@fesmu/contract/schedula/enum/schedule.enum_pb";
import type { CatalogFetchResponse } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { toast } from "sonner";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { Textarea } from "@/shared/ui/textarea";
import { schedulaClient } from "./schedula.api";
import { SchedulaDateField } from "./schedula-date-field.ui";
import { SchedulaIssues } from "./schedula-issues.ui";
import { dateLabel, eventTime, isSunday, readTime, roomLabel, timeLabel } from "./schedula.utils";
import { SchedulaSelect } from "./schedula-select.ui";

interface Props {
    event: Event;
    catalog: CatalogFetchResponse;
    onSaved: () => void;
    onClose: () => void;
}

export function SchedulaMove({ event, catalog, onSaved, onClose }: Props) {
    const detail = event.details;
    const [day, setDay] = useState(() => {
        const date = detail?.date ?? "";
        return isSunday(date) ? "" : date;
    });
    const [start, setStart] = useState(detail?.startMinute === undefined ? "" : timeLabel(detail.startMinute));
    const [roomId, setRoomId] = useState(detail?.roomId ?? "");
    const [reason, setReason] = useState("");
    const [busy, setBusy] = useState(false);
    const [issues, setIssues] = useState<Issue[]>([]);
    const [error, setError] = useState("");
    const term = catalog.catalog?.terms.find((row) => row.id === detail?.termId);
    const rooms = catalog.catalog?.rooms ?? [];
    const targetRoom = rooms.find((room) => room.id === roomId);
    const newBase = detail?.type === EventType.CLINICAL_CYCLE && targetRoom && !targetRoom.remote &&
        targetRoom.site?.clinical && targetRoom.site.id !== event.room?.site?.id ? targetRoom.site : undefined;
    const minute = readTime(start);
    const changed = day !== detail?.date || minute !== detail?.startMinute || roomId !== detail?.roomId;

    const move = async (form: FormEvent<HTMLFormElement>) => {
        form.preventDefault();
        if (busy || !day || !changed || !reason.trim() || !Number.isInteger(minute)) return;
        setBusy(true);
        setIssues([]);
        setError("");
        try {
            const result = await schedulaClient.eventMove({
                eventId: event.id, revision: event.revision, date: day, startMinute: minute, roomId, reason: reason.trim(),
            });
            if (result.event) {
                toast.success("Занятие перенесено", { description: [dateLabel(day), start, result.event.room?.name].filter(Boolean).join(" · ") });
                if (result.issues.length) toast.warning(result.issues[0].message);
                onSaved();
            } else {
                setIssues(result.issues);
            }
        } catch (cause) {
            setError(ConnectError.from(cause).rawMessage);
        } finally {
            setBusy(false);
        }
    };

    return <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
            <DialogHeader>
                <DialogTitle>Перенести занятие · {event.subject?.name}</DialogTitle>
                <DialogDescription>{[dateLabel(detail?.date ?? ""), eventTime(detail?.startMinute, detail?.durationMinutes), event.room?.name].filter(Boolean).join(" · ")}</DialogDescription>
            </DialogHeader>
            <form onSubmit={move} className="grid gap-3">
                <div className="grid gap-3 sm:grid-cols-2">
                    {term && <SchedulaDateField label="Дата занятия" value={day} min={term.dateFrom} max={term.dateTo} disabled={busy} excludeSunday onChange={setDay} />}
                    <label className="grid gap-1 text-sm">Время начала
                        <Input type="time" required value={start} onChange={(e) => setStart(e.target.value)} disabled={busy} />
                    </label>
                </div>
                <SchedulaSelect label="Аудитория" value={roomId} onChange={setRoomId} disabled={busy}
                    options={rooms.map((room) => ({ value: room.id, label: roomLabel(room) }))} />
                {newBase && <p className="text-sm text-muted-foreground">{newBase.meetingPoint.trim() ?
                    `Точка сбора на новой базе · ${newBase.meetingPoint}` :
                    "Добавьте точку сбора новой базы в справочнике площадок."}</p>}
                <label className="grid gap-1 text-sm">Причина переноса
                    <Textarea required value={reason} onChange={(e) => setReason(e.target.value)} disabled={busy} />
                </label>
                {issues.length > 0 && <SchedulaIssues issues={issues} />}
                {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
                <DialogFooter>
                    <Button type="button" variant="outline" disabled={busy} onClick={onClose}>Закрыть</Button>
                    <Button type="submit" disabled={busy || !term || !day || !changed || !start || !roomId || !reason.trim()}>
                        {busy ? "Переносим…" : "Перенести занятие"}
                    </Button>
                </DialogFooter>
            </form>
        </DialogContent>
    </Dialog>;
}
