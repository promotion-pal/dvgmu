import { useEffect, useId, useMemo, useState } from "react";
import { Code, ConnectError } from "@connectrpc/connect";
import { EventType, Recurrence } from "@fesmu/contract/schedula/enum/schedule.enum_pb";
import type { CatalogFetchResponse, WorkloadCell, WorkloadGridFetchResponse, WorkloadItem } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Switch } from "@/shared/ui/switch";
import { useUserProvider } from "@/features/provider/user.provider";
import { schedulaClient } from "./schedula.api";
import { SchedulaDateField } from "./schedula-date-field.ui";
import { SchedulaSeriesDates } from "./schedula-series-dates.ui";
import { dateLabel, eventTypes, scheduleDate, timeLabel, today } from "./schedula.utils";

interface Props {
    item: WorkloadItem;
    catalog: CatalogFetchResponse;
    initialDate?: string;
    busy: boolean;
    setBusy: (value: boolean) => void;
    onBack: () => void;
    onSaved: () => void;
}

const recurrenceOptions = [
    { value: Recurrence.UNSPECIFIED, label: "Одно занятие" },
    { value: Recurrence.WEEKLY, label: "Каждую неделю" },
    { value: Recurrence.ODD, label: "По нечётным учебным неделям" },
    { value: Recurrence.EVEN, label: "По чётным учебным неделям" },
];
const weekdayOptions = ["Понедельник", "Вторник", "Среда", "Четверг", "Пятница", "Суббота", "Воскресенье"]
    .map((label, index) => ({ label, value: index + 1 }));

function PlacementSelect<T extends number | string>({ label, options, value, disabled, onChange }: {
    label: string; options: { value: T; label: string }[]; value: T; disabled: boolean; onChange: (value: T) => void;
}) {
    const id = useId();
    return <div className="grid min-w-0 gap-1 text-sm">
        <label htmlFor={id}>{label}</label>
        <Select value={`value-${value}`} disabled={disabled} onValueChange={(next) => {
            const option = options.find((entry) => `value-${entry.value}` === next);
            if (option) onChange(option.value);
        }}>
            <SelectTrigger id={id} className="w-full min-w-0 gap-2 px-3"><SelectValue /></SelectTrigger>
            <SelectContent position="popper" align="start">{options.map((option) =>
                <SelectItem key={option.value} value={`value-${option.value}`}>{option.label}</SelectItem>)}</SelectContent>
        </Select>
    </div>;
}

export function SchedulaPlacement({ item, catalog, initialDate, busy, setBusy, onBack, onSaved }: Props) {
    const userId = useUserProvider((state) => state.user?.uuid);
    const storageKey = userId ? JSON.stringify(["schedula-placement", userId, item.termId, item.id]) : undefined;
    const [savedView] = useState(() => {
        try {
            return new URLSearchParams(storageKey ? sessionStorage.getItem(storageKey) ?? "" : "");
        } catch {
            return new URLSearchParams();
        }
    });
    const clampDate = (value: string) => value < item.dateFrom ? item.dateFrom : value > item.dateTo ? item.dateTo : value;
    const [date, setDate] = useState(() => clampDate(scheduleDate(savedView.get("date") ?? undefined) ?? initialDate ?? today()));
    const [recurrence, setRecurrence] = useState(() => recurrenceOptions.find(
        (option) => option.value === Number(savedView.get("recurrence")))?.value ?? Recurrence.UNSPECIFIED);
    const [dateTo, setDateTo] = useState(() => clampDate(scheduleDate(savedView.get("dateTo") ?? undefined) ?? item.dateTo));
    const [weekday, setWeekday] = useState(() => weekdayOptions.find((option) => option.value === Number(savedView.get("weekday")))?.value
        ?? (new Date(date + "T12:00:00Z").getUTCDay() || 7));
    const series = recurrence !== Recurrence.UNSPECIFIED;
    const [attendance, setAttendance] = useState(savedView.get("attendance") ?? "");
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
    const current = result?.day === day ? result : undefined;
    const refreshing = current?.version !== version;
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
    const [siteId, setSiteId] = useState(() => catalog.catalog?.sites.find((site) => site.id === savedView.get("site"))?.id ?? "");
    const [roomId, setRoomId] = useState(savedView.get("room") ?? "");
    const [onlySuitable, setOnlySuitable] = useState(savedView.get("suitable") === "1");
    useEffect(() => {
        if (!storageKey) return;
        const view = new URLSearchParams({ date, dateTo, recurrence: String(recurrence), weekday: String(weekday),
            site: siteId, room: roomId, suitable: onlySuitable ? "1" : "0", attendance });
        try {
            sessionStorage.setItem(storageKey, view.toString());
        } catch {
            // Placement still works when the browser cannot save the view.
        }
    }, [storageKey, date, dateTo, recurrence, weekday, siteId, roomId, onlySuitable, attendance]);
    const suitabilityId = useId();
    const balance = grid?.item ?? item;
    const participants = grid?.expectedAttendance ?? 0;
    const siteRooms = (catalog.catalog?.rooms ?? []).filter((room) => !siteId || room.site?.id === siteId);
    const candidateRooms = onlySuitable ? siteRooms.filter((room) =>
        participants > 0 && room.capacity >= participants && balance.equipment.every((name) => room.equipment.includes(name))) : siteRooms;
    const activeRoomId = candidateRooms.some((room) => room.id === roomId) ? roomId : "";
    const rooms = activeRoomId ? candidateRooms.filter((room) => room.id === activeRoomId) : candidateRooms;
    const visibleRows = Array.from(rows).filter(([, cells]) => rooms.some((room) => cells.has(room.id)));
    const selection = choice?.day === day && rooms.some((room) => room.id === choice.cell.roomId) ? choice : undefined;
    const selected = selection && !refreshing ? rows.get(selection.cell.startMinute)?.get(selection.cell.roomId) : undefined;
    const toggleSuitability = (enabled: boolean) => {
        setOnlySuitable(enabled);
        setChoice(undefined);
        setError("");
    };
    const remaining = balance.plannedHours - balance.draftHours - balance.publishedHours;
    const [notice, setNotice] = useState("");
    const placed = (count: number) => {
        setChoice(undefined);
        setNotice(count === 1 ? "Пара сохранена в черновиках." : `Сохранено черновиков: ${count}.`);
        setVersion((v) => v + 1);
        onSaved();
    };
    const confirm = async () => {
        if (series || !choice || !selected || selected.blockers.length || remaining < item.hoursPerClass || busy) return;
        setBusy(true);
        setError("");
        try {
            await schedulaClient.workloadPlace({ day, roomId: selected.roomId, startMinute: selected.startMinute, requestId: choice.requestId });
            placed(1);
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
            <p>{item.durationMinutes} мин · {item.hoursPerClass} ак. ч. за пару {grid && !refreshing && <>· Остаток {remaining} ак. ч.</>}</p>
        </div>
        {notice && <p role="status" className="text-sm">{notice}</p>}
        <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2" onChange={() => setError("")}>
            <PlacementSelect label="Повторение" options={recurrenceOptions} value={recurrence} disabled={busy}
                onChange={(value) => { setRecurrence(value); setError(""); }} />
            <SchedulaDateField label={series ? "Начало периода" : "Дата занятия"} min={item.dateFrom} max={item.dateTo} value={date} disabled={busy}
                onChange={(value) => { setDate(value); setError(""); }} />
            {series && <>
                <SchedulaDateField label="Конец периода" min={date} max={item.dateTo} value={dateTo} disabled={busy}
                    onChange={(value) => { setDateTo(value); setError(""); }} />
                <PlacementSelect label="День недели" options={weekdayOptions} value={weekday} disabled={busy}
                    onChange={(value) => { setWeekday(value); setError(""); }} />
            </>}
            <PlacementSelect label="Корпус или база" value={siteId} disabled={busy}
                options={[{ value: "", label: "Все корпуса" }, ...(catalog.catalog?.sites ?? []).map((site) => ({ value: site.id, label: site.name }))]}
                onChange={(value) => { setSiteId(value); setRoomId(""); setChoice(undefined); setError(""); }} />
            <PlacementSelect label="Аудитория" value={activeRoomId} disabled={busy}
                options={[{ value: "", label: "Все аудитории" }, ...candidateRooms.map((room) => ({ value: room.id, label: room.name }))]}
                onChange={(value) => { setRoomId(value); setChoice(undefined); setError(""); }} />
            <label className="grid gap-1 text-sm">Число участников<Input type="number" min={1} placeholder={participants > 0 && !attendance ? `По составу группы: ${participants}` : "По составу группы"} value={attendance} onChange={(e) => setAttendance(e.target.value)} /></label>
            <div className="flex items-center gap-2 self-end py-2">
                <Switch id={suitabilityId} checked={onlySuitable} disabled={busy} onCheckedChange={toggleSuitability} />
                <label htmlFor={suitabilityId} className="cursor-pointer text-sm">Только подходящие аудитории</label>
            </div>
            {item.type === EventType.CLINICAL_CYCLE && <>
                <label className="grid gap-1 text-sm">Кафедра<Input value={department} onChange={(e) => setDepartment(e.target.value)} /></label>
                <label className="grid gap-1 text-sm">Точка сбора<Input value={meetingPoint} placeholder="По выбранной площадке" onChange={(e) => setMeetingPoint(e.target.value)} /></label>
            </>}
        </fieldset>
        {grid && refreshing && <p role="status">Обновляем занятость и остаток…</p>}
        {!valid ? <p role="alert">Проверьте дату в пределах нагрузки и число участников.</p> :
            !current ? <p role="status">Проверяем занятость…</p> :
                current.error ? <div role="alert">{current.error} <Button variant="outline" onClick={() => setVersion((v) => v + 1)}>Обновить</Button></div> :
                    onlySuitable && !candidateRooms.length ? <div className="space-y-2" role="status">
                        <p>{!participants ? "Укажите число участников, чтобы подобрать аудиторию по вместимости." :
                            `Подходящих аудиторий нет. Нужно мест: ${participants}.${balance.equipment.length ? ` Требуемое оборудование: ${balance.equipment.join(", ")}.` : ""}`}</p>
                        <Button variant="outline" size="sm" onClick={() => toggleSuitability(false)}>Снять отбор по требованиям</Button>
                    </div> :
                    !visibleRows.length ? <p>По выбранным условиям нет аудиторий с рабочим интервалом нужной длительности.</p> :
                        <div aria-busy={refreshing} className="max-h-[38dvh] overflow-auto rounded-md border">
                            <table className="w-full border-collapse text-left text-xs">
                                <caption className="sr-only">Время начала и доступность аудиторий</caption>
                                <thead className="sticky top-0 z-10 bg-background"><tr><th className="p-2">Начало</th>{rooms.map((room) =>
                                    <th key={room.id} className="min-w-32 border-l p-2">{room.name}<span className="block font-normal">{room.site?.name}</span></th>)}</tr></thead>
                                <tbody>{visibleRows.map(([start, cells]) => <tr key={start} className="border-t">
                                    <th className="sticky left-0 bg-background p-2">{timeLabel(start)}</th>
                                    {rooms.map((room) => {
                                        const cell = cells.get(room.id);
                                        return <td key={room.id} className="border-l p-1">{!cell ? <span>Закрыто</span> :
                                            !series && cell.blockers.length ? <details key={day.date} className="min-w-32 rounded border bg-muted/40 p-2"
                                                onToggle={(e) => { if (e.currentTarget.open) { setChoice(undefined); setError(""); } }}>
                                                <summary className="cursor-pointer font-medium">Недоступно · {cell.blockers.length}</summary>
                                                <ul className="mt-2 list-disc space-y-1 pl-4">{cell.blockers.map((reason, index) =>
                                                    <li key={index}>{reason}</li>)}</ul>
                                            </details> :
                                                <button type="button" disabled={busy || refreshing} aria-pressed={selected === cell}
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
            onSaved={placed} onConflict={() => setVersion((v) => v + 1)} />}
        {!series && selected && !selected.blockers.length && <div className="rounded-md border p-3 text-sm" role="status">
            <p>{dateLabel(date)} · {timeLabel(selected.startMinute)}–{timeLabel(selected.startMinute + item.durationMinutes)} · {rooms.find((room) => room.id === selected.roomId)?.name}</p>
            {remaining < item.hoursPerClass ? <p>Недостаточно часов для ещё одной пары.</p> :
                <p>В черновик перейдёт {item.hoursPerClass} ак. ч. Остаток после размещения — {remaining - item.hoursPerClass} ак. ч.</p>}
            {selected.warnings.map((w) => <p key={w}>{w}</p>)}
        </div>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="flex flex-wrap gap-2">{!series && <Button disabled={busy || !selected || !!selected.blockers.length || remaining < item.hoursPerClass} onClick={confirm}>Подтвердить размещение</Button>}
            <Button variant="outline" disabled={busy} onClick={onBack}>К реестру</Button></div>
    </section>;
}
