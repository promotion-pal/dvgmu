import { useState, type FormEvent } from "react";
import { ConnectError } from "@connectrpc/connect";
import type { Event, Issue } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import { ChangeType, EventType } from "@fesmu/contract/schedula/enum/schedule.enum_pb";
import type { CatalogFetchResponse } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { toast } from "sonner";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { CommonControlState, CommonServiceError } from "@/shared/components/state";
import { Textarea } from "@/shared/ui/textarea";
import { schedulaClient } from "./schedula.api";
import { SchedulaDateField } from "./schedula-date-field.ui";
import { SchedulaIssues } from "./schedula-issues.ui";
import { dateLabel, eventRoomsLabel, eventTime, isSunday, timeLabel } from "./schedula.utils";
import { useChangeOptions } from "./schedula.fn";
import { SchedulaAvailableRoom, SchedulaSlotTime } from "./schedula-transfer-request.ui";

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
    const [start, setStart] = useState<number>();
    const [roomId, setRoomId] = useState("");
    const [reason, setReason] = useState("");
    const [busy, setBusy] = useState(false);
    const [issues, setIssues] = useState<Issue[]>([]);
    const [error, setError] = useState("");
    const term = catalog.catalog?.terms.find((row) => row.id === detail?.termId);
    const query = useChangeOptions(day, event.id, ChangeType.MOVE, undefined, true);
    const slot = query.options?.slots.find((item) => item.startMinute === start);
    const rooms = query.options?.rooms.filter(({ id }) => slot?.roomIds.includes(id)) ?? [];
    const targetRoom = rooms.find((room) => room.id === (event.lectureHallAssigned ? event.room?.id : roomId));
    const newBase = detail?.type === EventType.CLINICAL_CYCLE && targetRoom && !targetRoom.remote &&
        targetRoom.site?.clinical && targetRoom.site.id !== event.room?.site?.id ? targetRoom.site : undefined;
    const canSubmit = !busy && !!term && !!day && !!slot && !!targetRoom && !!reason.trim();

    const move = async (form: FormEvent<HTMLFormElement>) => {
        form.preventDefault();
        if (!canSubmit) return;
        setBusy(true);
        setIssues([]);
        setError("");
        try {
            const result = await schedulaClient.eventMove({
                eventId: event.id, revision: event.revision, date: day, startMinute: slot.startMinute, roomId: targetRoom.id, reason: reason.trim(),
            });
            if (result.event) {
                toast.success("Занятие перенесено", { description: [dateLabel(day), timeLabel(slot.startMinute), eventRoomsLabel(result.event)].filter(Boolean).join(" · ") });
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
        <DialogContent data-schedula className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
            <DialogHeader>
                <DialogTitle>Перенести занятие · {event.subject?.name}</DialogTitle>
                <DialogDescription>{[dateLabel(detail?.date ?? ""), eventTime(detail?.startMinute, detail?.durationMinutes), eventRoomsLabel(event)].filter(Boolean).join(" · ")}</DialogDescription>
            </DialogHeader>
            <form onSubmit={move} className="grid gap-3">
                {term && <SchedulaDateField label="Дата занятия" value={day} min={term.dateFrom} max={term.dateTo} disabled={busy} excludeSunday
                    onChange={(value) => { setDay(value); setStart(undefined); setRoomId(""); }} />}
                {query.loading && <CommonControlState isLoading isError={false} isEmpty={false} />}
                {query.error && <CommonServiceError service="расписания" hint={query.error.rawMessage} onRetry={query.refresh} />}
                {query.options && <SchedulaSlotTime slots={query.options.slots} value={slot?.startMinute} disabled={busy}
                    onChange={(value) => { setStart(value); setRoomId(""); }} />}
                {slot && !event.lectureHallAssigned && <SchedulaAvailableRoom rooms={rooms} value={targetRoom?.id} onChange={setRoomId} disabled={busy} />}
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
                    <Button type="submit" disabled={!canSubmit}>
                        {busy ? "Переносим…" : "Перенести занятие"}
                    </Button>
                </DialogFooter>
            </form>
        </DialogContent>
    </Dialog>;
}
