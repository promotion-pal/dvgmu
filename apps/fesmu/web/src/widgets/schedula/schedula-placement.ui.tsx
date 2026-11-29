import { useEffect, useId, useMemo, useState } from "react";
import { Code, ConnectError } from "@connectrpc/connect";
import { EventType, Recurrence } from "@fesmu/contract/schedula/enum/schedule.enum_pb";
import type { CatalogFetchResponse, WorkloadCell, WorkloadGridFetchResponse, WorkloadItem } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { CalendarIcon } from "lucide-react";
import { ru } from "react-day-picker/locale";
import { Calendar } from "@/shared/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { schedulaClient } from "./schedula.api";
import { SchedulaSeriesDates } from "./schedula-series-dates.ui";
import { dateLabel, eventTypes, timeLabel, today } from "./schedula.utils";

interface Props {
    item: WorkloadItem;
    catalog: CatalogFetchResponse;
    initialDate?: string;
    busy: boolean;
    setBusy: (value: boolean) => void;
    onBack: () => void;
    onSaved: (count: number) => void;
}

const recurrenceOptions = [
    { value: Recurrence.UNSPECIFIED, label: "Одно занятие" },
    { value: Recurrence.WEEKLY, label: "Каждую неделю" },
    { value: Recurrence.ODD, label: "По нечётным учебным неделям" },
    { value: Recurrence.EVEN, label: "По чётным учебным неделям" },
];
const weekdayOptions = ["Понедельник", "Вторник", "Среда", "Четверг", "Пятница", "Суббота", "Воскресенье"]
    .map((label, index) => ({ label, value: index + 1 }));

function PlacementSelect<T extends number>({ label, options, value, disabled, onChange }: {
    label: string; options: { value: T; label: string }[]; value: T; disabled: boolean; onChange: (value: T) => void;
}) {
    const id = useId();
    return <div className="grid min-w-0 gap-1 text-sm">
        <label htmlFor={id}>{label}</label>
        <Select value={String(value)} disabled={disabled} onValueChange={(next) => onChange(Number(next) as T)}>
            <SelectTrigger id={id} className="w-full min-w-0 gap-2 px-3"><SelectValue /></SelectTrigger>
            <SelectContent position="popper" align="start">{options.map((option) =>
                <SelectItem key={option.value} value={String(option.value)}>{option.label}</SelectItem>)}</SelectContent>
        </Select>
    </div>;
}

const localDate = (value: string) => new Date(value + "T00:00:00");
const isoDateFormat = new Intl.DateTimeFormat("sv-SE");

function PlacementDate({ label, value, min, max, disabled, onChange }: {
    label: string; value: string; min: string; max: string; disabled: boolean; onChange: (value: string) => void;
}) {
    const id = useId();
    const [open, setOpen] = useState(false);
    const selected = localDate(value);
    return <div className="grid min-w-0 gap-1 text-sm">
        <label htmlFor={id}>{label}</label>
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
                <Button id={id} type="button" variant="outline" disabled={disabled} className="w-full justify-between gap-3 px-3 font-normal tabular-nums">
                    {selected.toLocaleDateString("ru-RU")}<CalendarIcon className="text-muted-foreground" />
                </Button>
            </PopoverTrigger>
            <PopoverContent align="start" collisionPadding={12} className="w-auto rounded-lg p-0" aria-label={label}>
                <Calendar mode="single" required autoFocus locale={ru} today={localDate(today())}
                    selected={selected} defaultMonth={localDate(value < min ? min : value)}
                    startMonth={localDate(min)} endMonth={localDate(max)} disabled={[{ before: localDate(min) }, { after: localDate(max) }]}
                    onSelect={(day) => { onChange(isoDateFormat.format(day)); setOpen(false); }} />
            </PopoverContent>
        </Popover>
    </div>;
}

export function SchedulaPlacement({ item, catalog, initialDate, busy, setBusy, onBack, onSaved }: Props) {
    const [date, setDate] = useState(() => {
        const day = initialDate || today();
        return day < item.dateFrom ? item.dateFrom : day > item.dateTo ? item.dateTo : day;
    });
    const [recurrence, setRecurrence] = useState(Recurrence.UNSPECIFIED);
    const [dateTo, setDateTo] = useState(item.dateTo);
    const [weekday, setWeekday] = useState(() => new Date(date + "T12:00:00Z").getUTCDay() || 7);
    const series = recurrence !== Recurrence.UNSPECIFIED;
    const [attendance, setAttendance] = useState("");
    const [department, setDepartment] = useState("");
    const [meetingPoint, setMeetingPoint] = useState("");
    const [version, setVersion] = useState(0);
    const day = useMemo(() => ({ workloadId: item.id, revision: item.revision, date,
        expectedAttendance: Number(attendance), department, meetingPoint, repeat: series ? { dateTo, weekday, recurrence } : undefined }),
        [item.id, item.revision, date, attendance, department, meetingPoint, series, dateTo, weekday, recurrence]);
    const [result, setResult] = useState<{ day: typeof day; version: number; grid?: WorkloadGridFetchResponse; error?: string }>();
    const [choice, setChoice] = useState<{ day: typeof day; cell: WorkloadCell; requestId: string }>();
    const [error, setError] = useState("");
    const valid = (!series || (date <= dateTo && dateTo <= item.dateTo)) && date >= item.dateFrom && date <= item.dateTo && Number.isSafeInteger(day.expectedAttendance)
        && day.expectedAttendance >= 0 && day.expectedAttendance <= 2147483647;
    useEffect(() => {
        if (!valid) return;
        const controller = new AbortController();
        schedulaClient.workloadGridFetch({ day }, { signal: controller.signal }).then(
            (grid) => { if (!controller.signal.aborted) setResult({ day, version, grid }); },
            (cause: unknown) => { if (!controller.signal.aborted) setResult({ day, version, error: ConnectError.from(cause).rawMessage }); },
        );
        return () => controller.abort();
    }, [day, valid, version]);
    const current = result?.day === day && result.version === version ? result : undefined;
    const grid = current?.grid;
    const rows = useMemo(() => {
        const times = new Map<number, Map<string, WorkloadCell>>();
        for (const cell of grid?.cells ?? []) {
            const rooms = times.get(cell.startMinute) ?? new Map<string, WorkloadCell>();
            rooms.set(cell.roomId, cell);
            times.set(cell.startMinute, rooms);
        }
        return times;
    }, [grid]);
    const rooms = catalog.catalog?.rooms ?? [];
    const selection = choice?.day === day ? choice : undefined;
    const selected = selection && rows.get(selection.cell.startMinute)?.get(selection.cell.roomId);
    const balance = grid?.item ?? item;
    const remaining = balance.plannedHours - balance.draftHours - balance.publishedHours;
    const confirm = async () => {
        if (series || !choice || !selected || selected.blockers.length || busy) return;
        setBusy(true);
        setError("");
        try {
            await schedulaClient.workloadPlace({ day, roomId: selected.roomId, startMinute: selected.startMinute, requestId: choice.requestId });
            onSaved(1);
        } catch (cause) {
            const failure = ConnectError.from(cause);
            setError(failure.rawMessage);
            // Keep the selection and request ID for retry after a lost response.
            if (failure.code === Code.FailedPrecondition) setVersion((v) => v + 1);
        } finally {
            setBusy(false);
        }
    };
    return <section className="min-w-0 space-y-3">
        <div className="text-sm">
            <h3 className="font-semibold">{catalog.catalog?.subjects.find((s) => s.id === item.subjectId)?.name} · {eventTypes[item.type]}</h3>
            <p>{catalog.instructors.find((t) => t.id === item.instructorId)?.name ?? item.instructorId} · {item.audiences.map((a) => a.subgroup ? `${a.group} (подгр. ${a.subgroup})` : a.group).join(", ")}</p>
            <p>{item.durationMinutes} мин · {item.hoursPerClass} ак. ч. за пару · Остаток {remaining} ак. ч.</p>
        </div>
        <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2" onChange={() => setError("")}>
            <PlacementSelect label="Повторение" options={recurrenceOptions} value={recurrence} disabled={busy}
                onChange={(value) => { setRecurrence(value); setError(""); }} />
            <PlacementDate label={series ? "Начало периода" : "Дата занятия"} min={item.dateFrom} max={item.dateTo} value={date} disabled={busy}
                onChange={(value) => { setDate(value); setError(""); }} />
            {series && <>
                <PlacementDate label="Конец периода" min={date} max={item.dateTo} value={dateTo} disabled={busy}
                    onChange={(value) => { setDateTo(value); setError(""); }} />
                <PlacementSelect label="День недели" options={weekdayOptions} value={weekday} disabled={busy}
                    onChange={(value) => { setWeekday(value); setError(""); }} />
            </>}
            <label className="grid gap-1 text-sm">Число участников<Input type="number" min={1} placeholder="По составу группы" value={attendance} onChange={(e) => setAttendance(e.target.value)} /></label>
            {item.type === EventType.CLINICAL_CYCLE && <>
                <label className="grid gap-1 text-sm">Кафедра<Input value={department} onChange={(e) => setDepartment(e.target.value)} /></label>
                <label className="grid gap-1 text-sm">Точка сбора<Input value={meetingPoint} placeholder="По выбранной площадке" onChange={(e) => setMeetingPoint(e.target.value)} /></label>
            </>}
        </fieldset>
        {!valid ? <p role="alert">Проверьте дату в пределах нагрузки и число участников.</p> :
            !current ? <p role="status">Проверяем занятость…</p> :
                current.error ? <div role="alert">{current.error} <Button variant="outline" onClick={() => setVersion((v) => v + 1)}>Обновить</Button></div> :
                    !rows.size ? <p>В этот день нет аудиторий с рабочим интервалом нужной длительности.</p> :
                        <div className="max-h-[38dvh] overflow-auto rounded-md border">
                            <table className="w-full border-collapse text-left text-xs">
                                <caption className="sr-only">Время начала и доступность аудиторий</caption>
                                <thead className="sticky top-0 z-10 bg-background"><tr><th className="p-2">Начало</th>{rooms.map((room) =>
                                    <th key={room.id} className="min-w-32 border-l p-2">{room.name}<span className="block font-normal">{room.site?.name}</span></th>)}</tr></thead>
                                <tbody>{Array.from(rows, ([start, cells]) => <tr key={start} className="border-t">
                                    <th className="sticky left-0 bg-background p-2">{timeLabel(start)}</th>
                                    {rooms.map((room) => {
                                        const cell = cells.get(room.id);
                                        return <td key={room.id} className="border-l p-1">{!cell ? <span>Закрыто</span> :
                                            !series && cell.blockers.length ? <span className="text-muted-foreground">{cell.blockers.join(". ")}</span> :
                                                <button type="button" disabled={busy} aria-pressed={selected === cell}
                                                    aria-label={`${timeLabel(start)}, ${room.name}`}
                                                    className="w-full rounded border p-2 text-left hover:bg-accent aria-pressed:bg-primary aria-pressed:text-primary-foreground"
                                                    onClick={() => { setError(""); setChoice({ day, cell, requestId: crypto.randomUUID() }); }}>
                                                    {series ? `Свободно дат: ${cell.availableCount} из ${grid?.dateCount}` : selected === cell ? "Выбрано" : "Свободно"}
                                                </button>}</td>;
                                    })}
                                </tr>)}</tbody>
                            </table>
                        </div>}
        {series && selection && <SchedulaSeriesDates key={selection.requestId} day={day} cell={selection.cell}
            room={rooms.find((r) => r.id === selection.cell.roomId)?.name ?? selection.cell.roomId} busy={busy} setBusy={setBusy}
            onSaved={onSaved} onConflict={() => setVersion((v) => v + 1)} />}
        {!series && selected && !selected.blockers.length && <div className="rounded-md border p-3 text-sm" role="status">
            <p>{dateLabel(date)} · {timeLabel(selected.startMinute)}–{timeLabel(selected.startMinute + item.durationMinutes)} · {rooms.find((room) => room.id === selected.roomId)?.name}</p>
            <p>В черновик перейдёт {item.hoursPerClass} ак. ч. Остаток после размещения — {remaining - item.hoursPerClass} ак. ч.</p>
            {selected.warnings.map((w) => <p key={w}>{w}</p>)}
        </div>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="flex flex-wrap gap-2">{!series && <Button disabled={busy || !selected || !!selected.blockers.length} onClick={confirm}>Подтвердить размещение</Button>}
            <Button variant="outline" disabled={busy} onClick={onBack}>К реестру</Button></div>
    </section>;
}
