import { useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { ConnectError } from "@connectrpc/connect";
import { toast } from "sonner";
import type { Event, Term } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import type { DepartmentBoardFetchResponse, DepartmentMakeupResponse } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { CommonControlState } from "@/widgets/schedula/shared/components/state";
import { Button } from "@/widgets/schedula/shared/ui/button";
import { schedulaClient } from "./schedula.api";
import { SchedulaCancel } from "./schedula-cancel.ui";
import { usePlannerQuery } from "./schedula-planner.fn";
import { customPlacementStart } from "./schedula-placement.utils";
import { placementDateLabel, readRhythm, weekdayOf, weekdays, weekMatches, weeks } from "./schedula-planner.utils";
import { SchedulaSelect } from "./schedula-select.ui";
import { addDays, durationLabel, eventTime, roomLabel, scheduleWeek, timeLabel } from "./schedula.utils";

const weekDate = new Intl.DateTimeFormat("ru-RU", { day: "2-digit", month: "2-digit", timeZone: "UTC" });
const lessonStarts = [510, 620, 730, 840, 950, 1060, 1170];

function semesterWeeks(term: Pick<Term, "dateFrom" | "dateTo">) {
    const monday = scheduleWeek(term.dateFrom).from;
    const count = 1 + Math.floor((Date.parse(term.dateTo) - Date.parse(monday)) / (7 * 86400000));
    return Array.from({ length: count }, (_, index) => {
        const first = index ? addDays(monday, index * 7) : term.dateFrom;
        const last = index + 1 === count ? term.dateTo : addDays(monday, index * 7 + 6);
        return { first, value: index + 1, label: `${index + 1} · ${weekDate.format(Date.parse(first))}–${weekDate.format(Date.parse(last))}` };
    });
}

function startOptions(duration: number) {
    const { min, max } = customPlacementStart(undefined, duration);
    const options = [];
    for (let value = min; value <= max; value += 5) options.push({ value, label: eventTime(value, duration) });
    return options;
}

export function SchedulaMakeups({ board, departmentId, term, semester, params, update, busy, setBusy, version, reload }: {
    board: DepartmentBoardFetchResponse; departmentId: number; term: Term; semester: number; params: URLSearchParams;
    update: (values: Record<string, string>) => void; busy: boolean; setBusy: (busy: boolean) => void; version: number; reload: () => void;
}) {
    const assignedHeading = useRef<HTMLHeadingElement>(null);
    const [error, setError] = useState("");
    const [cancelling, setCancelling] = useState<Event>();
    const refreshAssigned = () => {
        setCancelling(undefined);
        assignedHeading.current?.focus();
        reload();
    };
    const teacher = board.instructors.find(t => t.id === params.get("makeupTeacher"));
    const rooms = board.rooms.filter(room => !room.remote);
    const room = rooms.find(r => r.id === params.get("makeupRoom"));
    const startWeeks = semesterWeeks({
        dateFrom: board.semesterFrom || term.dateFrom,
        dateTo: board.semesterTo || term.dateTo,
    });
    const startWeek = startWeeks.find(w => w.value === Number(params.get("makeupWeek")))?.value;
    const recurrence = readRhythm(params.get("makeupWeeks"));
    const eligible = startWeeks.filter(w => startWeek && w.value >= startWeek && weekMatches(w.first, startWeeks[0].first, recurrence));
    const weekIndex = Math.max(0, eligible.findIndex(w => w.value === Number(params.get("makeupGridWeek"))));
    const week = eligible[weekIndex];
    const weekday = Number(params.get("makeupDay"));
    const durations = board.academicDurations.map((minutes, i) => ({ value: i + 1, label: `${i + 1} ак. ч. · ${durationLabel(minutes)}` }));
    const hours = durations.find(o => o.value === Number(params.get("makeupHours")))?.value ?? 1;
    const starts = startOptions(board.academicDurations[hours - 1]);
    const startMinute = starts.find(o => o.value === Number(params.get("makeupStart")))?.value;
    const gridStarts = starts.filter(o => lessonStarts.includes(o.value) || o.value === startMinute).map(o => o.value);
    const selection = teacher && room && startWeek && week ? {
        termId: term.id, semester, departmentId, instructorId: teacher.id, roomId: room.id, startWeek, recurrence, hours,
    } : undefined;
    const gridQuery = usePlannerQuery(schedulaClient.departmentMakeup, selection && { ...selection, gridWeek: week.value, gridStarts }, version);
    const grid = gridQuery?.version === version ? gridQuery.data : undefined;
    const request = selection && startMinute && weekdays[weekday] ? { ...selection, weekday, startMinute } : undefined;
    const query = usePlannerQuery(schedulaClient.departmentMakeup, request, version);
    const preview = query?.version === version ? query.data : undefined;
    const assigned = board.makeups.filter(e => !teacher || e.details?.instructorId === teacher.id);
    const change = (key: string) => (value: string | number) => {
        setError("");
        update({ [key]: String(value), makeupDay: "", ...(key === "makeupWeek" || key === "makeupWeeks" ? { makeupGridWeek: "" } : {}) });
    };
    const save = async () => {
        if (busy || !request || !preview?.confirmation) return;
        setBusy(true);
        setError("");
        try {
            await schedulaClient.departmentMakeup({ ...request, confirmation: preview.confirmation });
            toast.success("Отработки назначены");
            if (assignedHeading.current) {
                update({ makeupWeek: "", makeupGridWeek: "", makeupDay: "" });
                assignedHeading.current.focus();
            }
        } catch (cause) {
            setError(ConnectError.from(cause).rawMessage);
        } finally {
            setBusy(false);
            reload();
        }
    };
    return <>
        <div className="stage-layout">
            <aside className="stage-panel grid gap-3">
                <h2>Новая серия</h2>
                <SchedulaSelect label="Преподаватель" value={teacher?.id} disabled={busy || !board.instructors.length}
                    options={board.instructors.map(t => ({ value: t.id, label: t.name }))} onChange={change("makeupTeacher")} />
                <SchedulaSelect label="Аудитория" value={room?.id} disabled={busy || !rooms.length}
                    options={rooms.map(r => ({ value: r.id, label: roomLabel(r) }))} onChange={change("makeupRoom")} />
                <SchedulaSelect label="С недели семестра" value={startWeek} disabled={busy}
                    options={startWeeks} onChange={change("makeupWeek")} />
                <SchedulaSelect label="Повторять до конца семестра" value={recurrence} disabled={busy}
                    options={weeks} onChange={change("makeupWeeks")} />
                <SchedulaSelect label="Длительность" value={hours} disabled={busy} options={durations} onChange={change("makeupHours")} />
                <SchedulaSelect label="Своё время начала" placeholder="Добавить строку в сетку" value={lessonStarts.includes(startMinute ?? 0) ? undefined : startMinute} disabled={busy} options={starts.filter(o => !lessonStarts.includes(o.value))} onChange={change("makeupStart")} />
            </aside>
            <section className="stage-panel space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2>Доступность групп</h2>
                    {selection && <div className="flex items-center gap-2 text-sm">
                        <Button size="icon" variant="outline" aria-label="Предыдущая неделя" disabled={busy || !weekIndex}
                            onClick={() => update({ makeupGridWeek: String(eligible[weekIndex - 1].value) })}><ChevronLeft /></Button>
                        <strong aria-live="polite">Неделя {week.label}</strong>
                        <Button size="icon" variant="outline" aria-label="Следующая неделя" disabled={busy || weekIndex + 1 === eligible.length}
                            onClick={() => update({ makeupGridWeek: String(eligible[weekIndex + 1].value) })}><ChevronRight /></Button>
                    </div>}
                </div>
                <CommonControlState isLoading={!!selection && !grid} isEmpty={!selection} isError={!!gridQuery?.error}
                    loading={<p role="status">Проверяем расписание на неделю…</p>}
                    empty={<p>{!board.instructors.length ? "На кафедре нет преподавателей." : !rooms.length ? "За кафедрой не закреплены аудитории." :
                        startWeek && !week ? "До конца семестра нет недель с выбранной чётностью." :
                        "Выберите преподавателя, аудиторию и первую неделю, чтобы увидеть свободное время."}</p>}
                    error={<div role="alert" className="space-y-2"><p>{gridQuery?.error}</p><Button variant="outline" onClick={reload}>Повторить</Button></div>}>
                    {grid && selection && <MakeupGrid data={grid} starts={gridStarts} startWeek={selection.startWeek} busy={busy} weekday={weekday} startMinute={startMinute}
                        onChoose={(day, minute) => { setError(""); update({ makeupDay: String(day), makeupStart: String(minute) }); }} />}
                </CommonControlState>
                {grid && request && teacher && <CommonControlState isLoading={!preview} isEmpty={false} isError={!!query?.error}
                    loading={<p role="status">Проверяем даты серии…</p>}
                    error={<div role="alert"><p>{query?.error}</p><Button variant="outline" onClick={reload}>Повторить</Button></div>}>
                    {preview && <MakeupPreview data={preview} time={weekdays[weekday] + ", " + eventTime(request.startMinute, preview.durationMinutes)}
                        teacher={teacher.name} room={roomLabel(room)} busy={busy} onSave={save} />}
                </CommonControlState>}
                {error && <p role="alert">{error}</p>}
            </section>
        </div>
        <section className="stage-panel">
            <h2 ref={assignedHeading} tabIndex={-1}>Назначенные отработки{teacher && " · " + teacher.name}</h2>
            {!assigned.length ? <p>В этом семестре отработок пока нет.</p> :
                <div className="stage-palette grid-cols-[repeat(auto-fill,minmax(min(100%,14rem),1fr))]">
                    {assigned.map(e => <div key={e.id} className="stage-choice">
                        <strong>{placementDateLabel(e.details!.date)} · {eventTime(e.details!.startMinute, e.details!.durationMinutes)}</strong>
                        {!teacher && <span>{e.instructorName}</span>}
                        <small>{roomLabel(e.room)}</small>
                        <Button variant="outline" disabled={busy} onClick={() => setCancelling(e)}
                            aria-label={`Отменить отработку · ${placementDateLabel(e.details!.date)} · ${eventTime(e.details!.startMinute, e.details!.durationMinutes)} · ${e.instructorName}`}>
                            Отменить отработку
                        </Button>
                    </div>)}
                </div>}
        </section>
        {cancelling && <SchedulaCancel event={cancelling} onClose={() => setCancelling(undefined)}
            onCancelled={refreshAssigned} onRefresh={refreshAssigned} />}
    </>;
}

function MakeupGrid({ data, starts, startWeek, weekday, startMinute, busy, onChoose }: {
    data: DepartmentMakeupResponse; starts: number[]; startWeek: number; weekday: number; startMinute?: number;
    busy: boolean; onChoose: (weekday: number, minute: number) => void;
}) {
    const total = data.groups.length;
    const dates = [...new Set(data.days.map(day => day.date))].sort();
    const cells = new Map(data.days.map(day => [day.date + "/" + day.startMinute, day]));
    if (!dates.length) return <p>На этой неделе нет учебных дней.</p>;
    return <div className="space-y-3">
        {total ? <p>Группы преподавателя ({total}) · {data.groups.join(", ")}</p> :
            <p role="status">У преподавателя пока нет групп в расписании. Проверить пересечения с парами нельзя.</p>}
        <div className="stage-legend">
            <strong>Группы без пар</strong>
            <span className="signal green">Все</span><span className="signal yellow">Часть</span><span className="signal red">Нет или время занято</span>
        </div>
        <div className="stage-scroll" tabIndex={0} aria-label="Доступность групп по датам и времени">
            <table className="stage-week" style={{ minWidth: 90 + dates.length * 106 }}>
                <colgroup><col style={{ width: 90 }} />{dates.map(date => <col key={date} />)}</colgroup>
                <thead><tr><th>Время</th>{dates.map(date => <th key={date} scope="col">{placementDateLabel(date)}</th>)}</tr></thead>
                <tbody>{starts.map(start => <tr key={start} className={!lessonStarts.includes(start) ? "stage-custom-start" : undefined}>
                    <th scope="row">{timeLabel(start)}<small>до {timeLabel(start + data.durationMinutes)}</small></th>
                    {dates.map(date => {
                        const slot = cells.get(date + "/" + start);
                        if (!slot) return <td key={date}>—</td>;
                        const free = total - slot.busyGroups.length;
                        const tone = slot.blocker || (total && !free) ? "red" : !total || free < total ? "yellow" : "green";
                        const selected = weekday === weekdayOf(date) && startMinute === start;
                        const count = total ? `${free} из ${total}` : "Нет групп";
                        const details = slot.busyGroups.length ? "Заняты на паре · " + slot.busyGroups.join(", ") : "";
                        const label = [placementDateLabel(date), eventTime(start, data.durationMinutes), slot.blocker || "Группы без пар · " + count, details].filter(Boolean).join(" · ");
                        return <td key={date} className={"signal " + tone}>
                            <button type="button" className="cursor-pointer disabled:cursor-not-allowed aria-pressed:ring-2 aria-pressed:ring-inset aria-pressed:ring-primary"
                                title={label} aria-label={label} aria-pressed={selected} disabled={busy || !!slot.blocker}
                                onClick={() => onChoose(weekdayOf(date), start)}>
                                {slot.blocker ? <small>{slot.blocker}</small> : <strong>{count}</strong>}
                            </button>
                        </td>;
                    })}
                </tr>)}</tbody>
            </table>
        </div>
        <p>Выберите время в сетке. Повтор с {startWeek}-й недели до конца семестра.</p>
    </div>;
}

function MakeupPreview({ data, teacher, room, time, busy, onSave }: {
    data: DepartmentMakeupResponse; teacher: string; room: string; time: string; busy: boolean; onSave: () => void;
}) {
    const available = data.days.filter(d => !d.blocker);
    return <div className="space-y-3 border-t pt-3">
        <div><strong className="text-sm">{time} · {room}</strong><p>{teacher}</p></div>
        <div className="grid max-h-48 gap-1 overflow-y-auto text-sm" tabIndex={0} aria-label="Даты серии">
            {data.days.map(day => <div key={day.date}>
                <strong>{placementDateLabel(day.date)}</strong> · {day.blocker ? <span className="text-destructive">Пропуск · {day.blocker}</span> :
                    day.busyGroups.length ? "Заняты на паре · " + day.busyGroups.join(", ") : data.groups.length ? "Все группы свободны" : "Нет групп"}
            </div>)}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2" aria-live="polite">
            <p>{available.length ? `Даты для назначения · ${available.length} из ${data.days.length}` : "Нет доступных дат. Измените условия серии."}</p>
            <Button disabled={busy || !data.confirmation || !available.length} onClick={onSave}>
                {busy ? "Назначаем…" : "Назначить отработки"}
            </Button>
        </div>
    </div>;
}
