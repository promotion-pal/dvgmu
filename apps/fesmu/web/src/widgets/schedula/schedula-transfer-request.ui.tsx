import { useState, type FormEvent } from "react";
import { Code, ConnectError } from "@connectrpc/connect";
import { toast } from "sonner";
import type { Event, Issue, Room } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import { ChangeType, EventType } from "@fesmu/contract/schedula/enum/schedule.enum_pb";
import type { ChangeOptionsFetchResponse, ChangeSlot } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { CommonControlState, CommonServiceError } from "@/shared/components/state";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { Textarea } from "@/shared/ui/textarea";
import { SchedulaDateField } from "./schedula-date-field.ui";
import { SchedulaIssues } from "./schedula-issues.ui";
import { schedulaClient } from "./schedula.api";
import { useChangeOptions } from "./schedula.fn";
import { changeTypes, dateLabel, eventDateTime, eventGroupsLabel, eventRoomsLabel, eventTime, isDepartmentMakeup, readTime, roomLabel, skipSunday, timeLabel, transferAlternatives, transferSlot } from "./schedula.utils";
import { SchedulaSelect } from "./schedula-select.ui";

type TransferDraft = {
    id: string; revision: number; reason?: string; type?: ChangeType; date?: string; start?: number;
    roomId?: string; meetingPoint?: string; instructorId?: string; whole?: boolean; time?: string;
};
type DraftState = [TransferDraft | undefined, (draft: TransferDraft) => void];

function transferDraft({ id, revision }: Event, [saved, save]: DraftState) {
    const draft: TransferDraft = saved?.id === id && saved.revision === revision ? saved : { id, revision };
    return [draft, (patch: Partial<TransferDraft>) => save({ ...draft, ...patch })] as const;
}

export function SchedulaTransferForm({ initialDate, event, draft, onSubmitted, onCancel }: {
    initialDate: string; event?: Event; draft?: DraftState; onSubmitted: () => void; onCancel: () => void;
}) {
    const localDraft = useState<TransferDraft>();
    const [day, setDay] = useState(event?.details?.date ?? skipSunday(initialDate));
    const [selectedId, setSelectedId] = useState(event?.id ?? "");
    const query = useChangeOptions(day);
    const events = query.options?.events;
    const selected = events?.find(({ id }) => id === selectedId);

    return <div className="space-y-4">
        {!event && <>
            <SchedulaDateField label="Исходная дата занятия" value={day} excludeSunday onChange={(value) => { setDay(value); setSelectedId(""); }} />
            {!!events?.length && <SchedulaSelect label="Занятие" value={selectedId} onChange={setSelectedId}
                options={[{ value: "", label: "Выберите занятие" }, ...events.map((item) => ({ value: item.id,
                    label: [eventTime(item.details?.startMinute, item.details?.durationMinutes), item.subject?.name,
                        eventGroupsLabel(item), eventRoomsLabel(item)].filter(Boolean).join(" · "),
                }))]} />}
        </>}
        {query.loading && <CommonControlState isLoading isError={false} isEmpty={false} />}
        {query.error && <CommonServiceError service="расписания" hint={query.error.rawMessage} onRetry={query.refresh} />}
        {events && (selected ? (selected.cycleId ? <CycleTransferFields key={selected.id + ":" + selected.revision}
            event={selected} draft={draft ?? localDraft} onSubmitted={onSubmitted} onCancel={onCancel} /> : <TransferFields key={selected.id + ":" + selected.revision}
            event={selected} draft={draft ?? localDraft} onSubmitted={onSubmitted} onCancel={onCancel} onRefresh={query.refresh} />) :
            (event || !events.length) && <p className="text-sm text-muted-foreground">
                {event ? "Занятие больше недоступно для переноса. Откройте актуальную дату в расписании." : "На эту дату у вас нет опубликованных занятий."}
            </p>)}
        {!selected && <Button variant="outline" type="button" onClick={onCancel}>Закрыть</Button>}
    </div>;
}

function TransferFields({ event, draft, departmentId, seriesDates = [], onSubmitted, onCancel, onRefresh }: {
    event: Event; draft: DraftState; departmentId?: number; seriesDates?: string[];
    onSubmitted: () => void; onCancel: () => void; onRefresh: () => void;
}) {
    const details = event.details;
    const makeup = isDepartmentMakeup(event);
    const [{ type = ChangeType.MOVE, date = details?.date ?? "", start, roomId = "", meetingPoint = "",
        instructorId = "", reason = "" }, update] = transferDraft(event, draft);
    const [busy, setBusy] = useState(false);
    const [issues, setIssues] = useState<Issue[]>([]);
    const [error, setError] = useState<ConnectError>();
    const moving = type === ChangeType.MOVE;
    const changingRoom = type === ChangeType.ROOM;
    const changingInstructor = type === ChangeType.INSTRUCTOR;
    const targetDate = moving ? date : details?.date ?? "";
    const targetStart = moving ? start : details?.startMinute;
    const failedSlot = issues.length > 0 && (moving || changingRoom);
    const optionsType = failedSlot ? ChangeType.MOVE : type;
    const query = useChangeOptions(moving || changingRoom || changingInstructor ? targetDate : "", event.id, optionsType, departmentId);
    const { slot, rooms } = transferSlot(query.options, targetStart);
    const roomOptions = optionsType === ChangeType.ROOM ? query.options?.rooms ?? [] : rooms;
    const roomSelected = roomOptions.some(({ id }) => id === roomId);
    const timeChanged = date !== details?.date || start !== details?.startMinute;
    const keepRoom = !!departmentId || event.lectureHallAssigned;
    const showRoom = !keepRoom && (moving || changingRoom);
    const showMeetingPoint = showRoom && roomSelected && roomId !== details?.roomId && details?.type === EventType.CLINICAL_CYCLE;
    const validChange = moving ? slot && (keepRoom ? timeChanged : roomSelected) :
        changingRoom ? roomSelected : changingInstructor ? query.options?.instructors.some(({ id }) => id === instructorId) : true;
    const canSubmit = !busy && validChange && reason.trim();
    const clearFailure = () => {
        setIssues([]);
        setError(undefined);
    };
    const selectRoom = (roomId: string, selectedStart = start) => {
        update({ start: selectedStart, roomId, meetingPoint: "" });
        clearFailure();
    };
    const resetOptions = (change: { type: ChangeType } | { date: string }) => {
        update({ ...change, start: undefined, roomId: "", meetingPoint: "", instructorId: "" });
        clearFailure();
    };
    const submit = async (form: FormEvent<HTMLFormElement>) => {
        form.preventDefault();
        if (!canSubmit) return;
        setBusy(true);
        clearFailure();
        try {
            const result = await schedulaClient.changeCreate({
                eventId: event.id, revision: event.revision, reason: reason.trim(),
                type: moving && !timeChanged ? ChangeType.ROOM : type,
                date: moving ? date : undefined, startMinute: moving ? start : undefined,
                requestingDepartmentId: departmentId, roomId: showRoom ? roomId : undefined,
                meetingPoint: showMeetingPoint ? meetingPoint.trim() : "",
                instructorId: type === ChangeType.INSTRUCTOR ? instructorId : undefined,
            });
            if (result.change) {
                toast.success(makeup ? "Заявка отправлена на кафедру" : "Заявка отправлена на согласование");
                onSubmitted();
            } else {
                setIssues(result.issues);
                if (moving || changingRoom) query.refresh();
            }
        } catch (cause) {
            setError(ConnectError.from(cause));
        } finally {
            setBusy(false);
        }
    };

    return <form className="space-y-3" onSubmit={(form) => void submit(form)}>
        {seriesDates.length > 1 && <SchedulaSeriesDates dates={seriesDates} />}
        <p className="text-sm text-muted-foreground">{seriesDates.length > 1 ? "Исходный слот" : "Сейчас"} · {eventDateTime(event)} · {eventRoomsLabel(event)}</p>
        {makeup && <p className="text-sm">Кафедра согласует перенос в пределах того же семестра. Остальные даты отработок сохранятся.</p>}
        {!departmentId && <SchedulaSelect label="Что изменить" value={type} onChange={(type) => resetOptions({ type })} disabled={busy}
            options={(makeup ? [ChangeType.MOVE, ChangeType.ROOM] : [ChangeType.MOVE, ChangeType.ROOM, ChangeType.INSTRUCTOR, ChangeType.CANCEL])
                .filter(value => !event.lectureHallAssigned || value !== ChangeType.ROOM).map((value) => ({ value, label: changeTypes[value] }))} />}
        {moving && <SchedulaDateField label="Новая дата" value={date} disabled={busy} excludeSunday
            onChange={(date) => resetOptions({ date })} />}
        {!failedSlot && query.loading && <CommonControlState isLoading isError={false} isEmpty={false} />}
        {!failedSlot && query.error && (query.error.code === Code.InvalidArgument ?
            <p role="alert" className="text-sm text-destructive">{query.error.rawMessage}</p> :
            <CommonServiceError service="расписания" hint={query.error.rawMessage} onRetry={query.refresh} />)}
        {moving && query.options && <SchedulaSlotTime slots={query.options.slots} value={slot?.startMinute} disabled={busy}
            onChange={(value) => selectRoom("", value)} />}
        {showRoom && (changingRoom && query.options || slot) && <SchedulaAvailableRoom rooms={roomOptions}
            value={roomSelected ? roomId : undefined} onChange={selectRoom} disabled={busy} />}
        {changingInstructor && query.options && (query.options.instructors.length > 0 ?
            <SchedulaSelect label="Новый преподаватель" value={instructorId || undefined} onChange={(instructorId) => update({ instructorId })}
                placeholder="Выберите преподавателя" required disabled={busy} modal
                options={query.options.instructors.map(({ id, name }) => ({ value: id, label: name }))} /> :
            <p className="text-sm text-muted-foreground">На это время нет свободных преподавателей.</p>)}
        {showMeetingPoint && <label className="grid gap-1 text-sm">Точка сбора
            <Input name="meetingPoint" value={meetingPoint} onChange={(e) => update({ meetingPoint: e.target.value })} disabled={busy} required />
        </label>}
        <label className="grid gap-1 text-sm">{departmentId ? "Комментарий к переносу" : "Причина изменения"}
            <Textarea value={reason} onChange={(e) => update({ reason: e.target.value })} disabled={busy} required />
        </label>
        {issues.length > 0 && <SchedulaIssues issues={issues} />}
        {failedSlot && targetStart !== undefined && <div aria-live="polite" className="space-y-1 rounded-lg border border-amber-600/30 bg-amber-500/5 p-2 text-sm wrap-anywhere">
            {query.loading && <p>Проверяем свободные варианты на {dateLabel(targetDate)}…</p>}
            {query.options && <TransferAlternatives date={targetDate} start={targetStart}
                roomId={showRoom ? roomId : details?.roomId ?? ""} fixedRoom={keepRoom ? event.room : undefined}
                keepRoom={keepRoom} options={query.options} />}
            {query.error && <>
                <p>Не удалось проверить свободные варианты на {dateLabel(targetDate)}.</p>
                <Button type="button" variant="outline" size="sm" onClick={query.refresh}>Повторить поиск</Button>
            </>}
        </div>}
        {error && <p role="alert" className="text-sm text-destructive">{error.rawMessage}</p>}
        {error?.code === Code.FailedPrecondition && <Button type="button" variant="outline" onClick={onRefresh}>Обновить занятие</Button>}
        <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={!canSubmit}>{busy ? "Отправляем…" : "Отправить на согласование"}</Button>
            <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>Закрыть</Button>
        </div>
    </form>;
}

function TransferAlternatives({ date, start, roomId, fixedRoom, keepRoom, options }: {
    date: string; start: number; roomId: string; fixedRoom?: Room; keepRoom: boolean; options: ChangeOptionsFetchResponse;
}) {
    const { rooms, starts } = transferAlternatives(options, start, roomId, keepRoom);
    const selectedRoom = roomLabel(fixedRoom ?? options.rooms.find(({ id }) => id === roomId));
    return <>
        {rooms.length > 0 && <p><strong>Свободные аудитории на {timeLabel(start)}, {dateLabel(date)}</strong>
            <br />{rooms.map((room) => roomLabel(room)).join(" · ")}</p>}
        {starts.length > 0 && <p><strong>Свободное время начала на {dateLabel(date)}{selectedRoom && ` · ${selectedRoom}`}</strong>
            <br />{starts.map(([from, to]) => from === to ? timeLabel(from) : `с ${timeLabel(from)} до ${timeLabel(to)} (шаг 5 мин)`).join(" · ")}</p>}
        {rooms.length === 0 && starts.length === 0 && <p>На {dateLabel(date)} нет подходящих вариантов для выбранного времени или аудитории.</p>}
    </>;
}

export function SchedulaSeriesDates({ dates, cycle }: { dates: string[]; cycle?: boolean }) {
    return <p className="text-sm text-muted-foreground">{cycle ? "Даты цикла" : "Даты серии"} · {dates.map(date => dateLabel(date)).join(" · ")}</p>;
}

export function SchedulaTransferDialog({ event, visible = true, departmentId, seriesDates, wholeCycle, onClose, onSubmitted, onRefresh }: {
    event: Event; visible?: boolean; departmentId?: number; seriesDates?: string[]; wholeCycle?: boolean; onRefresh?: () => void; onClose: () => void; onSubmitted: () => void;
}) {
    const draft = useState<TransferDraft>();
    if (!visible) return null;
    return <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
        <DialogContent data-schedula className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
            <DialogHeader>
                <DialogTitle>{event.cycleId && wholeCycle !== undefined ? (wholeCycle ? "Перенос цикла" : "Перенос дня") :
                    departmentId ? "Запросить перенос" : isDepartmentMakeup(event) ? "Перенос отработки" : "Заявка на изменение"}</DialogTitle>
                <DialogDescription>{event.subject?.name}</DialogDescription>
            </DialogHeader>
            {event.cycleId ? <CycleTransferFields event={event} draft={draft} departmentId={departmentId} dates={seriesDates} wholeCycle={wholeCycle} onCancel={onClose} onSubmitted={onSubmitted} /> :
                departmentId ? <TransferFields event={event} draft={draft} departmentId={departmentId} seriesDates={seriesDates} onCancel={onClose} onSubmitted={onSubmitted}
                onRefresh={() => { onClose(); onRefresh?.(); }} /> :
                <SchedulaTransferForm event={event} draft={draft} initialDate={event.details?.date ?? ""} onCancel={onClose} onSubmitted={onSubmitted} />}
        </DialogContent>
    </Dialog>;
}

function CycleTransferFields({ event, draft, departmentId, dates = [], wholeCycle, onCancel, onSubmitted }: {
    event: Event; draft: DraftState; departmentId?: number; dates?: string[]; wholeCycle?: boolean; onCancel: () => void; onSubmitted: () => void;
}) {
    const [{ whole = wholeCycle ?? false, date: day = (wholeCycle && dates[0]) || event.details?.date || "",
        time = timeLabel(event.details?.startMinute ?? 540), reason = "" }, update] = transferDraft(event, draft);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState("");
    const [issues, setIssues] = useState<Issue[]>([]);
    const submit = async (e: FormEvent) => {
        e.preventDefault();
        const startMinute = readTime(time);
        if (saving || !day || !Number.isFinite(startMinute) || !reason.trim()) return;
        setSaving(true); setError(""); setIssues([]);
        try {
            const result = await schedulaClient.changeCreate({ eventId: event.id, revision: event.revision, type: ChangeType.MOVE,
                reason, date: day, startMinute, requestingDepartmentId: departmentId, wholeCycle: whole });
            if (result.change) {
                toast.success("Заявка на перенос отправлена");
                onSubmitted();
            } else setIssues(result.issues);
        } catch (cause) {
            setError(ConnectError.from(cause).rawMessage);
        } finally {
            setSaving(false);
        }
    };
    return <form className="grid gap-3" onSubmit={submit}>
        <p className="text-sm text-muted-foreground">{eventDateTime(event)}</p>
        {wholeCycle === undefined && <SchedulaSelect label="Что перенести" value={whole ? "cycle" : "day"}
            options={[{ value: "day", label: "Отдельный день" }, { value: "cycle", label: "Весь цикл" }]} onChange={value => {
                update({ whole: value === "cycle", date: value === "cycle" && dates[0] || day });
            }} />}
        {whole && dates.length > 0 && <SchedulaSeriesDates dates={dates} cycle />}
        <SchedulaDateField label={whole ? "Новая дата первого дня" : "Новая дата"} value={day} excludeSunday disabled={saving} onChange={date => update({ date })} />
        <label className="grid gap-1 text-sm">{whole ? "Новое время первого дня" : "Новое время начала"}
            <Input required type="time" value={time} onChange={e => update({ time: e.target.value })} disabled={saving} />
        </label>
        <label className="grid gap-1 text-sm">Причина переноса<Textarea required value={reason} onChange={e => update({ reason: e.target.value })} disabled={saving} /></label>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {issues.length > 0 && <SchedulaIssues issues={issues} />}
        <div className="flex flex-wrap justify-end gap-2"><Button variant="outline" type="button" onClick={onCancel}>Отмена</Button>
            <Button type="submit" disabled={saving || !reason.trim()}>Отправить заявку</Button></div>
    </form>;
}

export function SchedulaSlotTime({ slots, value, onChange, disabled }: {
    slots: ChangeSlot[]; value?: number; onChange: (value: number) => void; disabled: boolean;
}) {
    return slots.length ? <SchedulaSelect label="Новое время начала" value={value} onChange={onChange} required disabled={disabled}
        placeholder="Выберите свободное время" options={slots.map(({ startMinute }) => ({ value: startMinute, label: timeLabel(startMinute) }))} /> :
        <p className="text-sm text-muted-foreground">На эту дату нет свободных слотов.</p>;
}

export function SchedulaAvailableRoom({ rooms, value, onChange, disabled }: {
    rooms: Room[]; value?: string; onChange: (value: string) => void; disabled: boolean;
}) {
    return rooms.length ? <SchedulaSelect label="Аудитория" value={value} onChange={onChange} required disabled={disabled} modal
        placeholder="Выберите аудиторию" options={rooms.map((room) => ({ value: room.id, label: roomLabel(room) }))} /> :
        <p className="text-sm text-muted-foreground">На это время нет свободных аудиторий.</p>;
}
