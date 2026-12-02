import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { TriangleAlertIcon } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Code, ConnectError } from "@connectrpc/connect";
import { EventType, Recurrence } from "@fesmu/contract/schedula/enum/schedule.enum_pb";
import type { Event } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import type { CatalogFetchResponse, WorkloadCell, WorkloadGridFetchResponse, WorkloadItem } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { Button } from "@/shared/ui/button";
import { Checkbox } from "@/shared/ui/checkbox";
import { Input } from "@/shared/ui/input";
import { CommonFilterSelect } from "@/shared/components/filter";
import { cn } from "@/shared/lib/utils";
import { useUserProvider } from "@/features/provider/user.provider";
import { schedulaClient } from "./schedula.api";
import { SchedulaDateField } from "./schedula-date-field.ui";
import { SchedulaEditor } from "./schedula-editor.ui";
import { SchedulaPlacementIssues } from "./schedula-issues.ui";
import { placementCellLabel } from "./schedula-placement.utils";
import { SchedulaSeriesDates } from "./schedula-series-dates.ui";
import { addDays, dateLabel, scheduleDate, scheduleDayInRange, timeLabel, today, workloadDragType } from "./schedula.utils";

export interface WorkloadDrop {
    itemId: string;
    roomId: string;
    startMinute: number;
    view: URLSearchParams;
}

interface Props {
    filters: ReactNode;
    filterHost: HTMLDivElement | null;
    drop?: WorkloadDrop;
    onDropItem: (drop: WorkloadDrop) => void;
    item: WorkloadItem;
    additional?: WorkloadItem[];
    preview?: boolean;
    catalog: CatalogFetchResponse;
    initialDate?: string;
    remoteVersion: number;
    initialView?: URLSearchParams;
    onViewChange?: (view: URLSearchParams) => void;
    busy: boolean;
    canPublish: boolean;
    setBusy: (value: boolean) => void;
    onSaved: () => void;
}

const recurrenceOptions = [
    { value: Recurrence.UNSPECIFIED, label: "Одно занятие" },
    { value: Recurrence.WEEKLY, label: "Каждую неделю" },
    { value: Recurrence.ODD, label: "По нечётным неделям" },
    { value: Recurrence.EVEN, label: "По чётным неделям" },
];
const weekdayOptions = ["Понедельник", "Вторник", "Среда", "Четверг", "Пятница", "Суббота"]
    .map((label, index) => ({ label, short: ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб"][index], value: index + 1 }));
const maxAttendance = 2147483647;
const availabilityColors = {
    all: "border-emerald-300 bg-emerald-100 text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200",
    partial: "border-orange-300 bg-orange-100 text-orange-950 dark:border-orange-800 dark:bg-orange-950 dark:text-orange-200",
    unavailable: "border-red-300 bg-red-100 text-red-950 dark:border-red-800 dark:bg-red-950 dark:text-red-200",
};

export function SchedulaPlacement({ filters, filterHost, item, additional, preview = false, drop, onDropItem, catalog, initialDate, remoteVersion, initialView, onViewChange, busy, canPublish, setBusy, onSaved }: Props) {
    const userId = useUserProvider((state) => state.user?.uuid);
    const storageKey = userId ? JSON.stringify(["schedula-placement", userId, item.termId, item.id, ...(additional ?? []).map(row => row.id)]) : undefined;
    const termViewKey = userId ? JSON.stringify(["schedula-planner", userId, item.termId]) : undefined;
    const [savedView] = useState(() => {
        if (initialView) return initialView;
        if (drop) return drop.view;
        try {
            return new URLSearchParams(storageKey ? sessionStorage.getItem(storageKey) ?? (termViewKey && sessionStorage.getItem(termViewKey)) ?? "" : "");
        } catch {
            return new URLSearchParams();
        }
    });
    const clampDate = (value: string) => value < item.dateFrom ? item.dateFrom : value > item.dateTo ? item.dateTo : value;
    const [date, setDate] = useState(() => scheduleDayInRange(scheduleDate(savedView.get("date") ?? undefined) ?? initialDate ?? today(), item.dateFrom, item.dateTo));
    const dateWeekday = new Date(date + "T12:00:00Z").getUTCDay() || 1;
    const [recurrence, setRecurrence] = useState(() => recurrenceOptions.find(
        (option) => option.value === Number(savedView.get("recurrence") ?? Recurrence.WEEKLY))?.value ?? Recurrence.WEEKLY);
    const [dateTo, setDateTo] = useState(() => clampDate(scheduleDate(savedView.get("dateTo") ?? undefined) ?? item.dateTo));
    const [weekday, setWeekday] = useState(() => weekdayOptions.find((option) => option.value === Number(savedView.get("weekday")))?.value
        ?? dateWeekday);
    const [calendar, setCalendar] = useState<"start" | "end">();
    const trigger = useRef<HTMLButtonElement>(null);
    const series = recurrence !== Recurrence.UNSPECIFIED;
    const [onlySuitable, setOnlySuitable] = useState(savedView.get("suitable") === "1");
    const [attendance, setAttendance] = useState(savedView.get("attendance") ?? "");
    const [manualAttendance, setManualAttendance] = useState(() =>
        (savedView.get("attendanceMode") ?? (savedView.get("attendance") ? "manual" : "auto")) === "manual");
    const filterSuitable = onlySuitable && !preview;
    const useManualAttendance = filterSuitable && manualAttendance;
    const expectedAttendance = useManualAttendance ? Number(attendance) : 0;
    const [department, setDepartment] = useState("");
    const [meetingPoint, setMeetingPoint] = useState("");
    const [localVersion, setVersion] = useState(0);
    const version = localVersion + remoteVersion;
    const day = useMemo(() => ({ workloadId: item.id, revision: item.revision, additionalWorkloads: additional?.map(row => ({ id: row.id, revision: row.revision })), date,
        expectedAttendance, department, meetingPoint, repeat: series && !preview ? { dateTo, weekday, recurrence } : undefined }),
        [item.id, item.revision, additional, date, expectedAttendance, department, meetingPoint, series, preview, dateTo, weekday, recurrence]);
    const [result, setResult] = useState<{ day: typeof day; version: number; grid?: WorkloadGridFetchResponse; error?: string }>();
    const [choice, setChoice] = useState<{ day: typeof day; roomId: string; startMinute: number; requestId: string } | undefined>(() =>
        drop && item.type !== EventType.LECTURE && drop.view.get("date") === date ? { day, roomId: drop.roomId, startMinute: drop.startMinute, requestId: crypto.randomUUID() } : undefined);
    const [error, setError] = useState("");
    const validAttendance = !useManualAttendance || (Number.isInteger(expectedAttendance) && expectedAttendance >= 1 && expectedAttendance <= maxAttendance);
    const validDate = (!series || preview || (date <= dateTo && dateTo <= item.dateTo)) && date >= item.dateFrom && date <= item.dateTo;
    const valid = validAttendance && validDate;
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
    const view = useMemo(() => new URLSearchParams({ date, dateTo, recurrence: String(recurrence), weekday: String(weekday),
        site: siteId, room: roomId, suitable: onlySuitable ? "1" : "0" }), [date, dateTo, recurrence, weekday, siteId, roomId, onlySuitable]);
    useEffect(() => { onViewChange?.(view); }, [onViewChange, view]);
    useEffect(() => {
        if (!storageKey) return;
        try {
            const itemView = new URLSearchParams(view);
            itemView.set("attendance", attendance);
            itemView.set("attendanceMode", manualAttendance ? "manual" : "auto");
            sessionStorage.setItem(storageKey, itemView.toString());
            if (termViewKey) sessionStorage.setItem(termViewKey, view.toString());
        } catch {
            // Placement still works when the browser cannot save the view.
        }
    }, [storageKey, termViewKey, view, attendance, manualAttendance]);
    const suitabilityId = useId();
    const balance = grid?.item ?? item;
    const participants = grid?.expectedAttendance ?? 0;
    const siteRooms = (catalog.catalog?.rooms ?? []).filter((room) => !siteId || room.site?.id === siteId)
        .sort((first, second) => Number(second.remote) - Number(first.remote));
    const candidateRooms = filterSuitable ? siteRooms.filter((room) =>
        room.remote || participants > 0 && room.capacity >= participants && item.equipment.every((name) => room.equipment.includes(name))) : siteRooms;
    const activeRoomId = candidateRooms.some((room) => room.id === roomId) ? roomId : "";
    const rooms = activeRoomId ? candidateRooms.filter((room) => room.id === activeRoomId) : candidateRooms;
    const visibleRows = Array.from(rows).filter(([, cells]) => rooms.some((room) => cells.has(room.id)));
    const selection = !preview && choice?.day === day && rooms.some((room) => room.id === choice.roomId) ? choice : undefined;
    const selected = selection ? rows.get(selection.startMinute)?.get(selection.roomId) : undefined;
    const toggleSuitability = (enabled: boolean) => {
        setOnlySuitable(enabled);
        setChoice(undefined);
        setError("");
    };
    const balances = grid?.selectedItems.length ? grid.selectedItems : [balance];
    const remaining = Math.min(...balances.map(row => row.plannedHours - row.draftHours - row.publishedHours));
    const [notice, setNotice] = useState(drop && drop.view.get("date") !== date ? "Выбранная дата вне периода этой нагрузки. Выберите дату и время занятия." : "");
    const [editing, setEditing] = useState<Event>();
    const cellDrafts = selected ? grid?.drafts.filter(({ details }) => details?.roomId === selected.roomId &&
        details.startMinute !== undefined && details.startMinute < selected.startMinute + item.durationMinutes &&
        selected.startMinute < details.startMinute + details.durationMinutes) : [];
    const refreshDrafts = () => {
        setChoice(undefined);
        setVersion((v) => v + 1);
        onSaved();
    };
    const unplace = async (draft: Event) => {
        setBusy(true);
        setError("");
        try {
            await schedulaClient.workloadUnplace({ eventId: draft.id, revision: draft.revision });
            setNotice("Занятие снято. Часы возвращены в остаток нагрузки.");
            refreshDrafts();
        } catch (cause) {
            const failure = ConnectError.from(cause);
            setError(failure.rawMessage);
            if (failure.code === Code.FailedPrecondition || failure.code === Code.NotFound) refreshDrafts();
        } finally {
            setBusy(false);
        }
    };
    const placed = (count: number) => {
        setNotice(count === 1 ? "Занятие сохранено в черновиках." : `Сохранено черновиков: ${count}.`);
        refreshDrafts();
    };
    const confirm = async () => {
        if (series || refreshing || !choice || !selected || selected.blockers.length || remaining < item.hoursPerClass || busy) return;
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
    return <>
        {filterHost && createPortal(<div className="space-y-2">
            <fieldset disabled={busy} className="min-w-0 space-y-2" onChange={() => setError("")}>
                <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
                    {filters}
                    <CommonFilterSelect compact searchable label="Корпус или база" value={siteId || undefined} disabled={busy} className="w-36"
                        allLabel="Все корпуса" options={(catalog.catalog?.sites ?? []).map((site) => ({ value: site.id, label: site.name }))}
                        onChange={(value) => { setSiteId(value ?? ""); setRoomId(""); setChoice(undefined); setError(""); }} />
                    <CommonFilterSelect compact searchable label="Аудитория" value={activeRoomId || undefined} disabled={busy} className="w-36"
                        allLabel="Все аудитории" options={candidateRooms.map((room) => ({ value: room.id, label: room.name }))}
                        onChange={(value) => { setRoomId(value ?? ""); setChoice(undefined); setError(""); }} />
                    <div className="flex h-8 items-center gap-2">
                        <Checkbox id={suitabilityId} checked={filterSuitable} disabled={preview} onCheckedChange={(checked) => toggleSuitability(checked === true)} />
                        <label htmlFor={suitabilityId} className="cursor-pointer text-xs">Только подходящие аудитории</label>
                    </div>
                    {filterSuitable && <CommonFilterSelect compact searchable label="Число участников" value={manualAttendance ? "manual" : "auto"}
                        disabled={busy} className="w-40" options={[
                            { value: "auto", label: !manualAttendance && participants > 0 ? `Автоматически · ${participants}` : "Автоматически" },
                            { value: "manual", label: "Вручную" },
                        ]}
                        onChange={(value) => { setManualAttendance(value === "manual"); setError(""); }} />}
                    {useManualAttendance && <Input type="number" aria-label="Число участников вручную" min={1} max={maxAttendance}
                        className="h-8 w-28 text-xs md:text-xs" aria-invalid={!validAttendance} placeholder="Численность"
                        value={attendance} onChange={(e) => setAttendance(e.target.value)} />}
                </div>
                <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
                    <div className="space-y-1" role="group" aria-label="Повторение">
                        <p className="text-xs font-medium text-muted-foreground">Повторение</p>
                        <div className="flex flex-wrap gap-1">{recurrenceOptions.map(({ value, label }) =>
                            <Button type="button" key={value} size="sm" variant={recurrence === value ? "default" : "outline"} className="text-xs" aria-pressed={recurrence === value}
                                onClick={() => { setRecurrence(value); setError(""); if (!series) { setWeekday(dateWeekday); if (dateTo < date) setDateTo(date); } }}>{label}</Button>)}</div>
                    </div>
                    <div className={series ? "grid w-66 max-w-full grid-cols-2 gap-2" : "w-32"}>
                        <SchedulaDateField compact excludeSunday label={series ? "Начало периода" : "Дата занятия"} value={date} min={item.dateFrom} max={item.dateTo} disabled={busy}
                            open={calendar === "start"} onOpenChange={(open) => setCalendar((v) => open ? "start" : v === "start" ? undefined : v)}
                            onChange={(value) => { setDate(value); setError(""); if (series) { if (dateTo < value) setDateTo(value); setCalendar("end"); } }} />
                        {series && <SchedulaDateField compact label="Конец периода" value={dateTo} min={date} max={item.dateTo} disabled={busy}
                            open={calendar === "end"} onOpenChange={(open) => setCalendar((v) => open ? "end" : v === "end" ? undefined : v)}
                            onChange={(value) => { setDateTo(value); setError(""); }} />}
                    </div>
                    <div role="group" aria-label="День недели" className="space-y-1">
                        <p className="text-xs font-medium text-muted-foreground">День недели</p>
                        <div className="flex flex-wrap gap-0.5">{weekdayOptions.map(({ value, label, short }) => {
                            const target = date ? addDays(date, value - dateWeekday) : "";
                            const active = value === (series ? weekday : dateWeekday);
                            return <Button key={value} type="button" size="sm" variant={active ? "default" : "outline"} className="min-w-8 px-1 text-xs"
                                aria-label={label} aria-pressed={active} disabled={!series && (target < item.dateFrom || target > item.dateTo)}
                                onClick={() => { setError(""); if (series) setWeekday(value); else setDate(target); }}>{short}</Button>;
                        })}</div>
                    </div>
                    {item.type === EventType.CLINICAL_CYCLE && <>
                        <label className="grid gap-1 text-xs font-medium text-muted-foreground">Кафедра<Input className="h-8" value={department} onChange={(e) => setDepartment(e.target.value)} /></label>
                        <label className="grid gap-1 text-xs font-medium text-muted-foreground">Точка сбора<Input className="h-8" value={meetingPoint} placeholder="По выбранной площадке" onChange={(e) => setMeetingPoint(e.target.value)} /></label>
                    </>}
                </div>
            </fieldset>
            {notice && <p role="status" className="text-sm">{notice}</p>}
            {grid && refreshing && <p role="status" className="text-sm">Обновляем занятость и остаток…</p>}
        </div>, filterHost)}
        <section aria-label="Время и аудитории" className="min-w-0 space-y-3">
            {preview && <p className="text-sm text-muted-foreground">Выберите группы в нагрузке, чтобы проверить время и аудитории.</p>}
            {!preview && drop && item.type === EventType.LECTURE && drop.view.get("date") === date && grid &&
                <Button variant="outline" size="sm" disabled={busy || refreshing} onClick={() => {
                    setError("");
                    setChoice({ day, roomId: drop.roomId, startMinute: drop.startMinute, requestId: crypto.randomUUID() });
                }}>Проверить выбранную ячейку · {timeLabel(drop.startMinute)} · {catalog.catalog?.rooms.find(r => r.id === drop.roomId)?.name}</Button>}
            {!validAttendance ? <p role="alert">Укажите целое число участников от 1 до {maxAttendance.toLocaleString("ru-RU")}.</p> :
                !validDate ? <p role="alert">Проверьте дату в пределах нагрузки.</p> :
                !current ? <p role="status">Проверяем занятость…</p> :
                    current.error ? <div role="alert">{current.error} <Button variant="outline" onClick={refreshDrafts}>Обновить</Button></div> :
                        filterSuitable && !candidateRooms.length ? <div className="space-y-2 rounded-md border p-3 text-sm" role="status">
                            <p className="font-medium">{participants ? "Нет подходящих аудиторий" : "Неизвестно число участников"}</p>
                            {participants ? <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
                                <dt className="text-muted-foreground">Нужно мест</dt><dd>{participants}</dd>
                                {item.equipment.length > 0 && <><dt className="text-muted-foreground">Оборудование</dt><dd>{item.equipment.join(", ")}</dd></>}
                            </dl> : <p>Выберите «Вручную» в фильтре «Число участников» и введите численность.</p>}
                            <Button variant="outline" size="sm" onClick={() => toggleSuitability(false)}>Снять отбор по требованиям</Button>
                        </div> :
                        !grid || !visibleRows.length ? <p>По выбранным условиям нет аудиторий с рабочим интервалом нужной длительности.</p> :
                            <div aria-busy={refreshing} className="max-h-[60dvh] overflow-auto rounded-md border">
                                <table className="w-full border-collapse text-left text-xs">
                                    <caption className="sr-only">Время начала и доступность аудиторий</caption>
                                    <thead className="sticky top-0 z-10 bg-background"><tr><th className="p-2">Время занятия</th>{rooms.map((room) =>
                                        <th key={room.id} className={cn("min-w-32 border-l p-2", room.remote && "bg-primary/10 text-primary")}>
                                            {room.name}
                                            {!room.remote && <>
                                                {item.type === EventType.LECTURE && <span className="block font-normal">{room.capacity === 0 ? "Вместимость не указана" : preview ? `Мест: ${room.capacity}` : participants > 0 ? `${series ? "До " : ""}${participants} из ${room.capacity} мест${room.capacity >= participants && !series ? `, свободно ${room.capacity - participants}` : ""}` : `Мест: ${room.capacity}, уточните численность`}</span>}
                                                <span className="block font-normal">{room.site?.name}</span>
                                            </>}
                                        </th>)}</tr></thead>
                                    <tbody>{visibleRows.map(([start, cells]) => <tr key={start} className="border-t">
                                        <th className="sticky left-0 bg-background p-2"><span className="whitespace-nowrap">{timeLabel(start)}–{timeLabel(start + item.durationMinutes)}</span></th>
                                        {rooms.map((room) => {
                                            const cell = cells.get(room.id);
                                            const availableCount = cell?.availableCount ?? 0;
                                            const availability = availableCount === 0 ? "unavailable" : availableCount === grid.dateCount ? "all" : "partial";
                                            const label = !cell ? "Закрыто" : preview ? "—" : series ? `Свободно дат: ${availableCount} из ${grid.dateCount}` :
                                                cell.blockers.length ? placementCellLabel(cell.blockers) : selected === cell ? "Выбрано" : "Свободно";
                                            const hasWarning = !series && !!cell?.warnings.length;
                                            return <td key={room.id} className="border-l p-1"
                                                onDragOver={(e) => {
                                                    if (!busy && e.dataTransfer.types.includes(workloadDragType)) {
                                                        e.preventDefault();
                                                        e.dataTransfer.dropEffect = "copy";
                                                    }
                                                }}
                                                onDrop={(e) => {
                                                    e.preventDefault();
                                                    const id = e.dataTransfer.getData(workloadDragType);
                                                    if (!id || busy) return;
                                                    if (id !== item.id || item.type === EventType.LECTURE) onDropItem({ itemId: id, roomId: room.id, startMinute: start, view });
                                                    else {
                                                        setError("");
                                                        setChoice({ day, roomId: room.id, startMinute: start, requestId: crypto.randomUUID() });
                                                    }
                                                }}>{!cell || preview ? <span className={cn("block rounded border p-2", cell ? "bg-muted text-muted-foreground" : availabilityColors.unavailable)}>{label}</span> :
                                                    <button type="button" disabled={busy || refreshing} aria-pressed={selected === cell}
                                                        aria-label={`${timeLabel(start)}, ${room.name}, ${label}${hasWarning ? ", есть предупреждение" : ""}`}
                                                        className={cn("w-full rounded border p-2 text-left enabled:hover:brightness-95 focus-visible:outline-2 focus-visible:outline-ring aria-pressed:inset-ring-2 aria-pressed:inset-ring-ring dark:enabled:hover:brightness-125", availabilityColors[availability])}
                                                        onClick={(event) => { trigger.current = event.currentTarget; setError(""); setChoice({ day, roomId: cell.roomId, startMinute: cell.startMinute, requestId: crypto.randomUUID() }); }}>
                                                        {label}{hasWarning && <TriangleAlertIcon aria-hidden="true" className="ml-1 inline size-3.5 text-amber-700 dark:text-amber-400" />}
                                                    </button>}</td>;
                                        })}
                                    </tr>)}</tbody>
                                </table>
                            </div>}
            {choice?.day === day && !refreshing && grid && !selected && <p role="status">Для этой позиции выбранные время и аудитория недоступны. Выберите другую ячейку.</p>}
            {!editing && selected && (series || selected.blockers.length > 0) && <Dialog open onOpenChange={(open) => { if (!open && !busy) setChoice(undefined); }}>
                <DialogContent className="sm:max-w-lg" onCloseAutoFocus={(event) => {
                    if (trigger.current?.isConnected) { event.preventDefault(); trigger.current.focus(); }
                }}>
                    <DialogHeader><DialogTitle>{series ? "Размещение серии" : "Размещение недоступно"}</DialogTitle>
                        <DialogDescription>{series ? `${dateLabel(date)} – ${dateLabel(dateTo)}` : dateLabel(date)} · {timeLabel(selected.startMinute)}–{timeLabel(selected.startMinute + item.durationMinutes)} · {rooms.find((r) => r.id === selected.roomId)?.name}</DialogDescription>
                    </DialogHeader>
                    {!series && <SchedulaPlacementIssues blockers={selected.blockers} warnings={selected.warnings} />}
                    {series && selection && <SchedulaSeriesDates key={selection.requestId} day={day} cell={selected}
                        busy={busy} setBusy={setBusy}
                        onSaved={placed} onConflict={() => setVersion((v) => v + 1)} />}
                    {!!cellDrafts?.length && <section className="space-y-2 rounded-md border p-3 text-sm">
                        <h3 className="font-semibold">Черновики позиции в этой ячейке</h3>
                        {cellDrafts.map((draft) => <div key={draft.id} className="flex flex-wrap items-center gap-2">
                            <span>{dateLabel(draft.details!.date)} · {timeLabel(draft.details!.startMinute!)} · {draft.room?.name}</span>
                            <Button size="sm" variant="outline" disabled={busy} onClick={() => setEditing(draft)}>Открыть черновик</Button>
                            <Button size="sm" variant="outline" disabled={busy} onClick={() => void unplace(draft)}>Снять с размещения</Button>
                        </div>)}
                    </section>}
                    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
                </DialogContent>
            </Dialog>}
            {editing && <SchedulaEditor catalog={catalog} event={editing} fromWorkload canEdit canPublish={canPublish}
                onClose={() => setEditing(undefined)} onSaved={() => { setEditing(undefined); setNotice(""); refreshDrafts(); }} />}
            {!series && selected && !selected.blockers.length && <div className="space-y-1.5 rounded-md border p-3 text-sm" role="status">
                <p>{dateLabel(date)} · {timeLabel(selected.startMinute)}–{timeLabel(selected.startMinute + item.durationMinutes)} · {rooms.find((room) => room.id === selected.roomId)?.name}</p>
                {remaining < item.hoursPerClass ? <p>Недостаточно часов для ещё одного занятия.</p> :
                    <p>В черновик перейдёт {item.hoursPerClass} ак. ч. {balances.length > 1 ? "Минимальный остаток" : "Остаток после размещения"} — {remaining - item.hoursPerClass} ак. ч.</p>}
                {balances.length > 1 && balances.map(row => <p key={row.id}>{row.audiences.map(a => a.subgroup ? a.group + "/" + a.subgroup : a.group).join(", ")} · Остаток после размещения — {row.plannedHours - row.draftHours - row.publishedHours - row.hoursPerClass} ак. ч.</p>)}
                <SchedulaPlacementIssues warnings={selected.warnings} />
            </div>}
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            {!preview && !series && <div className="flex flex-wrap gap-2"><Button disabled={busy || refreshing || !selected || !!selected.blockers.length || remaining < item.hoursPerClass} onClick={confirm}>Разместить занятие</Button></div>}
        </section>
    </>;
}
