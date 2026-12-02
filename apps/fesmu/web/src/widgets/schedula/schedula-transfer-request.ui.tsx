import { useEffect, useState, type FormEvent } from "react";
import { Code, ConnectError } from "@connectrpc/connect";
import { toast } from "sonner";
import type { Event, Issue, Room } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import { ChangeType, EventType } from "@fesmu/contract/schedula/enum/schedule.enum_pb";
import type { ChangeOptionsFetchResponse } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { CommonControlState, CommonServiceError } from "@/shared/components/state";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { Textarea } from "@/shared/ui/textarea";
import { SchedulaDateField } from "./schedula-date-field.ui";
import { SchedulaIssues } from "./schedula-issues.ui";
import { schedulaClient } from "./schedula.api";
import { dateLabel, eventTime, readTime, roomLabel, skipSunday, timeLabel } from "./schedula.utils";

const selectStyle = "h-9 w-full min-w-0 rounded-md border bg-background px-2 text-sm";

function originalTime(event: Event) {
    return [dateLabel(event.details?.date ?? ""), eventTime(event.details?.startMinute, event.details?.durationMinutes)].filter(Boolean).join(" · ");
}

export function SchedulaTransferForm({ initialDate, event, onSubmitted, onCancel }: {
    initialDate: string; event?: Event; onSubmitted: () => void; onCancel: () => void;
}) {
    const [day, setDay] = useState(event?.details?.date ?? skipSunday(initialDate));
    const [selectedId, setSelectedId] = useState(event?.id ?? "");
    const [version, setVersion] = useState(0);
    const [state, setState] = useState<{ day: string; version: number; result: ChangeOptionsFetchResponse | ConnectError }>();
    useEffect(() => {
        const controller = new AbortController();
        schedulaClient.changeOptionsFetch({ date: day }, { signal: controller.signal }).then(
            (result) => { if (!controller.signal.aborted) setState({ day, version, result }); },
            (cause: unknown) => { if (!controller.signal.aborted) setState({ day, version, result: ConnectError.from(cause) }); },
        );
        return () => controller.abort();
    }, [day, version]);
    const refresh = () => setVersion((value) => value + 1);
    const data = state?.day === day && state.version === version ? state.result : undefined;
    const events = data instanceof ConnectError ? undefined : data?.events;
    const selected = events?.find(({ id }) => id === selectedId);

    return <div className="space-y-4">
        {!event && <>
            <SchedulaDateField label="Исходная дата занятия" value={day} excludeSunday onChange={(value) => { setDay(value); setSelectedId(""); }} />
            {!!events?.length && <label className="grid gap-1 text-sm">Занятие
                <select className={selectStyle} value={selectedId} onChange={(e) => setSelectedId(e.target.value)}>
                    <option value="">Выберите занятие</option>
                    {events.map((item) => <option key={item.id} value={item.id}>
                        {[eventTime(item.details?.startMinute, item.details?.durationMinutes), item.subject?.name,
                            item.details?.audiences.map(({ group, subgroup }) => [group, subgroup].filter(Boolean).join("/")).join(", "),
                            roomLabel(item.room)].filter(Boolean).join(" · ")}
                    </option>)}
                </select>
            </label>}
        </>}
        {!data && <CommonControlState isLoading isError={false} isEmpty={false} />}
        {data instanceof ConnectError && <CommonServiceError service="расписания" hint={data.rawMessage} onRetry={refresh} />}
        {data && !(data instanceof ConnectError) && (selected ? <TransferFields key={selected.id + ":" + selected.revision}
            event={selected} rooms={data.rooms} onSubmitted={onSubmitted} onCancel={onCancel} onRefresh={refresh} /> :
            (event || !data.events.length) && <p className="text-sm text-muted-foreground">
                {event ? "Занятие больше недоступно для переноса. Откройте актуальную дату в расписании." : "На эту дату у вас нет опубликованных занятий."}
            </p>)}
        {!selected && <Button variant="outline" type="button" onClick={onCancel}>Закрыть</Button>}
    </div>;
}

function TransferFields({ event, rooms, onSubmitted, onCancel, onRefresh }: {
    event: Event; rooms: Room[]; onSubmitted: () => void; onCancel: () => void; onRefresh: () => void;
}) {
    const details = event.details;
    const [date, setDate] = useState(details?.date ?? "");
    const [start, setStart] = useState(details?.startMinute === undefined ? "" : timeLabel(details.startMinute));
    const [roomId, setRoomId] = useState(details?.roomId ?? "");
    const [reason, setReason] = useState("");
    const [busy, setBusy] = useState(false);
    const [issues, setIssues] = useState<Issue[]>([]);
    const [error, setError] = useState<ConnectError>();
    const minute = readTime(start);
    const roomChanged = roomId !== details?.roomId;
    const timeChanged = date !== details?.date || minute !== details?.startMinute;
    const canSubmit = !busy && date && Number.isInteger(minute) && roomId && (timeChanged || roomChanged) && reason.trim();
    const roomOptions = event.room && !rooms.some(({ id }) => id === event.room?.id) ? [event.room, ...rooms] : rooms;
    const submit = async (form: FormEvent<HTMLFormElement>) => {
        form.preventDefault();
        if (!canSubmit) return;
        const meetingPoint = String(new FormData(form.currentTarget).get("meetingPoint") ?? "").trim();
        setBusy(true);
        setError(undefined);
        setIssues([]);
        try {
            const result = await schedulaClient.changeCreate({
                eventId: event.id, revision: event.revision, reason: reason.trim(),
                type: timeChanged ? ChangeType.MOVE : ChangeType.ROOM,
                date, startMinute: minute, roomId, meetingPoint,
            });
            if (result.change) {
                toast.success("Заявка на перенос отправлена");
                onSubmitted();
            } else {
                setIssues(result.issues);
            }
        } catch (cause) {
            setError(ConnectError.from(cause));
        } finally {
            setBusy(false);
        }
    };

    return <form className="space-y-3" onSubmit={(form) => void submit(form)}>
        <p className="text-sm text-muted-foreground">Сейчас · {originalTime(event)} · {roomLabel(event.room)}</p>
        <div className="grid gap-3 sm:grid-cols-2">
            <SchedulaDateField label="Новая дата" value={date} disabled={busy} excludeSunday onChange={setDate} />
            <label className="grid gap-1 text-sm">Новое время начала
                <Input type="time" value={start} onChange={(e) => setStart(e.target.value)} disabled={busy} required />
            </label>
        </div>
        <label className="grid gap-1 text-sm">Аудитория
            <select className={selectStyle} value={roomId} onChange={(e) => setRoomId(e.target.value)} disabled={busy} required>
                {!roomId && <option value="">Выберите аудиторию</option>}
                {roomOptions.map((room) => <option key={room.id} value={room.id}>{roomLabel(room)}</option>)}
            </select>
        </label>
        {roomChanged && details?.type === EventType.CLINICAL_CYCLE && <label className="grid gap-1 text-sm">Точка сбора
            <Input name="meetingPoint" disabled={busy} required />
        </label>}
        <label className="grid gap-1 text-sm">Причина переноса
            <Textarea value={reason} onChange={(e) => setReason(e.target.value)} disabled={busy} required />
        </label>
        {issues.length > 0 && <SchedulaIssues issues={issues} />}
        {error && <p role="alert" className="text-sm text-destructive">{error.rawMessage}</p>}
        {error?.code === Code.FailedPrecondition && <Button type="button" variant="outline" onClick={onRefresh}>Обновить занятие</Button>}
        <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={!canSubmit}>{busy ? "Отправляем…" : "Отправить на согласование"}</Button>
            <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>Закрыть</Button>
        </div>
    </form>;
}

export function SchedulaTransferDialog({ event, onClose, onSubmitted }: { event: Event; onClose: () => void; onSubmitted: () => void }) {
    return <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
            <DialogHeader>
                <DialogTitle>Запросить перенос</DialogTitle>
                <DialogDescription>{event.subject?.name}</DialogDescription>
            </DialogHeader>
            <SchedulaTransferForm event={event} initialDate={event.details?.date ?? ""} onCancel={onClose} onSubmitted={onSubmitted} />
        </DialogContent>
    </Dialog>;
}
