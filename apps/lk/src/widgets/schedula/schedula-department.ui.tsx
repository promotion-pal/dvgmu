import { useState, type CSSProperties } from "react";
import { ConnectError } from "@connectrpc/connect";
import { ChartNoAxesGantt, Check, Clock, List, User, Users } from "lucide-react";
import { Recurrence } from "@fesmu/contract/schedula/enum/schedule.enum_pb";
import type { BusyInterval, DepartmentBoardFetchResponse, DepartmentLesson, ResourceOption } from "@fesmu/contract/schedula/service/schedula.service_pb";
import type { Event } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import { blockRecurrence, departmentBlocks, departmentTime, lessonTime } from "./schedula-department-blocks.utils";
import { assignmentDays, assignmentScope, commonResources, eventResources, matchesSelection, type ResourceKind as Kind } from "./schedula-department-dates.utils";
import { SchedulaTransferDialog } from "./schedula-transfer-request.ui";
import { SchedulaEventDetails } from "./schedula-event-details.ui";
import { audiencesOverlap } from "./schedula-lecture.utils";
import { groupRoomDates, teachingDayEnd, teachingDayStart } from "./schedula-placement.utils";
import { SchedulaPlacementIssues } from "./schedula-issues.ui";
import { Checkbox } from "@/widgets/schedula/shared/ui/checkbox";
import { Button } from "@/widgets/schedula/shared/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/widgets/schedula/shared/ui/dialog";
import { CommonServiceError } from "@/widgets/schedula/shared/components/state";
import { RadioGroup, RadioGroupItem } from "./schedula-radio-group.ui";
import { SchedulaDateField } from "./schedula-date-field.ui";
import { schedulaClient } from "./schedula.api";
import { usePlannerQuery } from "./schedula-planner.fn";
import { audienceName, availableDepartmentResources, changePlannerPeriod, departments, eventTime, plannerPeriod, plannerSemesters, readRhythm, roomCapacityLabel, weekMatches, weekName, weekdayOf, weeks, windowLength } from "./schedula-planner.utils";
import { dateLabel, eventTypes, roomLabel, timeLabel } from "./schedula.utils";
import { SchedulaRoomAllocations } from "./schedula-room-allocations.ui";
import { SchedulaSelect } from "./schedula-select.ui";
import { SchedulaMakeups } from "./schedula-makeups.ui";

type Selection = NonNullable<ReturnType<typeof assignmentScope>>;
type Chooser = { lesson: string; kind: Kind; dates: string[]; ids?: string[]; suggested?: boolean };
type Pick = { kind: Kind; id: string };
const kinds: Kind[] = ["roomId", "instructorId"];
const kindName = (kind: Kind) => kind === "roomId" ? "Аудитория" : "Преподаватель";
const plural = (kind: Kind) => kind === "roomId" ? "Аудитории" : "Преподаватели";
const options = (lesson: DepartmentLesson, kind: Kind) => kind === "roomId" ? lesson.rooms : lesson.instructors;
const resources = (board: DepartmentBoardFetchResponse, kind: Kind) => kind === "roomId" ? board.rooms : board.instructors;
const keyOf = (lesson: DepartmentLesson) => lesson.events[0].seriesId || lesson.events[0].id;
const fullyAssigned = (event: Event) => kinds.every(k => eventResources(event, k).length);
const occupiedIds = (b: BusyInterval, k: Kind) => {
    const ids = k === "roomId" ? b.roomIds : b.instructorIds;
    return ids.length ? ids : b[k] ? [b[k]] : [];
};
function resourceIntervals(intervals: BusyInterval[], kind: Kind) {
    const byId = new Map<string, BusyInterval[]>();
    for (const interval of intervals) {
        for (const id of new Set(occupiedIds(interval, kind))) {
            const events = byId.get(id);
            if (events) events.push(interval);
            else byId.set(id, [interval]);
        }
    }
    return byId;
}

const dragType = "application/x-schedula-department-resource";
const toneLabels = { green: "Минимум окон", yellow: "Больше окон", red: "Недоступно" };
const toneOrder = { green: 0, yellow: 1, red: 2 };

function assessment(o: ResourceOption, kind: Kind, date?: string) {
    const gaps = date ? o.gaps.filter(g => g.date === date) : o.gaps;
    const values = gaps.map(g => (g.before ?? 0) + (g.after ?? 0));
    const max = Math.max(...values);
    const status = o.blocker || o.warning;
    const [label, ...details] = kind === "roomId" ? groupRoomDates(status.split("\n")) : (o.warning || o.blocker).split("\n");
    const notes = [...details, ...(kind === "instructorId" && o.warning && o.blocker ? o.blocker.split("\n") : [])];
    return {
        blocker: o.blocker,
        warning: o.warning,
        score: status || !values.length ? Infinity : max,
        reason: status ? [label, ...notes].join("\n") : gaps.map(g => dateLabel(g.date) + " · до пары " + (g.before ?? "—") + " / после " + (g.after ?? "—") + " мин").join("\n"),
        notes: notes.join("\n"),
        label: label || (!values.length ? "Нет дат" : (Math.min(...values) === max ? "" : "до ") + windowLength(max)),
    };
}

function choices(lesson: DepartmentLesson, kind: Kind, date?: string, assignedIds?: string[]) {
    const candidates = options(lesson, kind);
    const visible = assignedIds ? availableDepartmentResources(candidates, assignedIds) : candidates;
    const all = visible.map(o => ({ id: o.id, ...assessment(o, kind, date) }));
    const minimum = Math.min(...all.map(o => o.score));
    const rated = all.map(o => {
        const tone: keyof typeof toneLabels = o.blocker ? "red" : o.score === minimum && Number.isFinite(o.score) ? "green" : "yellow";
        const description = o.blocker || o.warning ? o.label : toneLabels[tone] + " · " + o.label;
        return { ...o, tone, description };
    }).sort((a, b) => toneOrder[a.tone] - toneOrder[b.tone]);
    return { all: rated, best: rated.find(o => o.tone === "green" && o.id === lesson.events[0].details?.[kind]) ?? rated.find(o => o.tone === "green") };
}

export function SchedulaDepartment({ departmentId: dep, departments: allowed, params, update }: {
    departmentId: number; departments: number[]; params: URLSearchParams; update: (values: Record<string, string>) => void;
}) {
    const minBreak = [5, 10, 15, 20].find(n => n === Number(params.get("break"))) ?? 10;
    const [listBreak, setListBreak] = useState(minBreak);
    const rhythm = readRhythm(params.get("departmentWeeks"));
    const [metaRetry, setMetaRetry] = useState(0);
    const [retry, setRetry] = useState(0);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [picked, setPicked] = useState<Pick>();
    const [chooser, setChooser] = useState<Chooser>();
    const date = params.get("chartDate") ?? "";
    const [interval, setInterval] = useState<BusyInterval>();
    const [detailId, setDetailId] = useState("");
    const [transfer, setTransfer] = useState<Event>();
    const makeups = params.get("tab") === "makeups";
    const chart = !makeups && params.get("view") === "resources";
    const availableOnly = params.get("availableResources") === "1";
    const meta = usePlannerQuery(schedulaClient.departmentBoardFetch, { departmentId: dep, minBreak: 10, termsOnly: true }, metaRetry);
    const terms = meta?.data?.terms ?? [];
    const { term, semester } = plannerPeriod(terms, params);
    const termId = term?.id;
    const state = usePlannerQuery(schedulaClient.departmentBoardFetch, termId
        ? { departmentId: dep, termId, semester, minBreak: chart ? listBreak : minBreak, omitOccupied: true, makeupsOnly: makeups } : undefined, retry);
    const board = state?.data;
    const visible = (e: Event) => weekMatches(e.details!.date, term!.dateFrom, rhythm);
    const untimed = (board?.lessons ?? []).flatMap(l => l.events.filter(e => e.details?.startMinute === undefined));
    const lessons = (board?.lessons ?? []).filter(l => l.events.some(e => e.details?.startMinute !== undefined && visible(e))).sort((a, b) => {
        const first = a.events[0], second = b.events[0];
        return weekdayOf(first.details!.date) - weekdayOf(second.details!.date) || first.details!.startMinute! - second.details!.startMinute! ||
            (first.subject?.name ?? "").localeCompare(second.subject?.name ?? "", "ru") || keyOf(a).localeCompare(keyOf(b));
    });
    const blocks = departmentBlocks(lessons);
    const complete = new Set(lessons.filter(l => l.events.every(fullyAssigned)));
    const blockComplete = (block: DepartmentLesson[]) => block.every(l => complete.has(l));
    const sections = [
        { title: "Требуют назначения", rows: blocks.filter(block => !blockComplete(block)) },
        { title: "Аудитория и преподаватель назначены", rows: blocks.filter(blockComplete) },
    ];
    const current = lessons.find(l => keyOf(l) === params.get("lesson")) ?? blocks[0]?.[0];
    const focused = usePlannerQuery(schedulaClient.departmentBoardFetch, chart && termId && current
        ? { departmentId: dep, termId, semester, minBreak, lessonId: keyOf(current) } : undefined, retry);
    const chartBoard = focused?.version === retry ? focused.data : undefined;
    const chartLesson = current && chartBoard?.lessons.find(l => keyOf(l) === keyOf(current));
    const activeBoard = chartBoard ?? board;
    const dates = [...new Set((chartLesson ?? current)?.events.map(e => e.details!.date))].sort();
    const chartDate = dates.includes(date) ? date : dates[0];
    const selectedEvent = chartLesson?.events.find(e => e.details?.date === chartDate);
    const occupied = chartBoard?.occupied.filter(b => b.date === chartDate) ?? [];
    const published = (board?.publishedEvents ?? []).filter(visible);
    const departmentEvents = [...(board?.publishedEvents ?? []), ...(board?.lessons.flatMap(l => l.events) ?? [])];
    const ownEvent = (id: string) => chartLesson?.events.find(e => e.id === id) ?? departmentEvents.find(e => e.id === id);
    const transferDates = transfer?.seriesId ? [...new Set(departmentEvents
        .flatMap(e => e.seriesId === transfer.seriesId && e.details?.date ? [e.details.date] : []))].sort() : [];
    const details = detailId ? ownEvent(detailId) : undefined;
    const detailLesson = detailId ? lessons.find(l => l.events.some(e => e.id === detailId)) : undefined;
    const detailEvents = detailLesson?.events ?? [];
    const detailDates = detailEvents.map(e => e.details!.date).sort();
    const openInterval = (value: BusyInterval) => {
        if (value.eventId && ownEvent(value.eventId)) setDetailId(value.eventId);
        else setInterval(value);
    };
    const series = (chart ? chartBoard?.lessons : lessons)?.find(l => keyOf(l) === chooser?.lesson);
    const days = chooser && series ? assignmentDays(series, chooser.kind) : [];
    const scope = chooser && series && assignmentScope(series, chooser.kind, chooser.dates);
    const boardInput = { departmentId: dep, termId, semester, minBreak };
    const subset = usePlannerQuery(schedulaClient.departmentBoardFetch, chooser && scope?.selectedDates.length
        ? { ...boardInput, lessonId: chooser.lesson, selectedDates: scope.selectedDates, omitOccupied: true } : undefined, retry);
    const partial = chooser && subset?.version === retry ? subset.data?.lessons.find(l => keyOf(l) === chooser.lesson) : undefined;
    const modalLesson = !scope ? undefined : !scope.selectedDates.length ? series
        : partial && matchesSelection(partial, scope.events) ? partial : undefined;
    const chartDay = usePlannerQuery(schedulaClient.departmentBoardFetch, chartLesson && dates.length > 1
        ? { ...boardInput, lessonId: keyOf(chartLesson), selectedDates: [chartDate], omitOccupied: true } : undefined, retry);
    const dayLesson = dates.length === 1 ? chartLesson : chartLesson && chartDay?.version === retry
        ? chartDay.data?.lessons.find(l => keyOf(l) === keyOf(chartLesson) &&
            matchesSelection(l, chartLesson.events.filter(e => e.details!.date === chartDate))) : undefined;
    const rooms = new Map(activeBoard?.rooms.map(r => [r.id, r]));
    const instructors = new Map(activeBoard?.instructors.map(t => [t.id, t.name]));
    const name = (kind: Kind, id: string) => (kind === "roomId" ? roomLabel(rooms.get(id)) : instructors.get(id)) || id;
    const capacity = (id: string) => roomCapacityLabel(rooms.get(id)?.capacity);
    const request = ({ members, selectedDates }: Selection, kind: Kind, ids: string[]) => ({
        board: { ...boardInput, selectedDates }, members,
        resource: { case: kind === "roomId" ? "rooms" as const : "instructors" as const, value: { ids } },
        visibleWeeks: Recurrence.WEEKLY,
    });
    const initial = scope && commonResources(scope.events, chooser.kind);
    const ids = chooser?.ids ?? initial ?? [];
    const hasAssignment = chooser && scope?.events.some(e => eventResources(e, chooser.kind).length);
    const changed = chooser?.ids !== undefined && (!initial || ids.length !== initial.length || ids.some(id => !initial.includes(id)));
    const check = usePlannerQuery(schedulaClient.departmentAssign, changed && modalLesson && scope
        ? { ...request(scope, chooser.kind, ids), suggested: chooser.suggested, preview: true } : undefined, retry);
    const preview = check?.version === retry ? check : undefined;
    const multipleRooms = chooser?.kind === "roomId" && ids.length > 1;
    const allocations = changed
        ? (preview?.data?.blocker ? [] : preview?.data?.allocations.map(a => ({ key: a.date, date: a.date, rooms: a.rooms })) ?? [])
        : modalLesson?.events.flatMap(e => e.details?.date && e.roomAllocations.length > 1
            ? [{ key: e.id, date: e.details.date, rooms: e.roomAllocations }] : []) ?? [];
    const singleRoom = multipleRooms && modalLesson?.events.every(e => (e.details?.expectedAttendance ?? 0) > 0)
        ? activeBoard?.rooms.find(r => ids.includes(r.id) && r.capacity > 0 &&
            modalLesson.rooms.some(o => o.id === r.id && !o.blocker && o.gaps.length === modalLesson.events.length))
        : undefined;
    const perform = async (selection: Selection, kind: Kind, ids: string[], suggested = false, confirmation = "") => {
        if (busy) return;
        setBusy(true); setError("");
        try {
            await schedulaClient.departmentAssign({ ...request(selection, kind, ids), suggested, confirmation });
            setPicked(undefined); setChooser(undefined);
        } catch (cause) {
            setError(ConnectError.from(cause).rawMessage);
            setChooser(undefined);
        } finally { setBusy(false); setRetry(v => v + 1); }
    };
    const edit = (lesson: DepartmentLesson, kind: Kind, id?: string, date?: string, suggested = false) => {
        if (busy) return;
        const available = assignmentDays(lesson, kind).filter(day => !day.locked);
        const dates = date ? [date] : available.map(day => day.date);
        const selection = assignmentScope(lesson, kind, dates);
        if (!selection) return;
        const single = lesson.events.length === 1;
        const option = id && kind === "instructorId" ? lesson.instructors.find(o => o.id === id) : undefined;
        if (single && id && (suggested || option && !option.blocker && !option.warning)) {
            void perform(selection, kind, [id], suggested);
            return;
        }
        const previous = commonResources(selection.events, kind) ?? [];
        let ids: string[] | undefined;
        if (id && !(single && option?.blocker)) {
            if (suggested || kind === "instructorId") ids = [id];
            else if (!previous.includes(id)) ids = [...previous, id];
            else if (date) ids = previous.filter(v => v !== id);
        }
        setError(single ? option?.blocker ?? "" : "");
        setChooser({ lesson: keyOf(lesson), kind, dates, ids, suggested });
    };
    const changeDates = (dates: string[]) => {
        if (!chooser) return;
        setError("");
        setChooser({ ...chooser, dates, suggested: false, ids: chooser.ids?.length ? chooser.ids : undefined });
    };
    const changeResource = (ids: string[]) => {
        if (!chooser) return;
        setError("");
        setChooser({ ...chooser, ids, suggested: false });
    };
    const showChart = (l: DepartmentLesson, chartDate?: string) => {
        setPicked(undefined); setChooser(undefined); setDetailId("");
        if (!chart) setListBreak(minBreak);
        update({ lesson: keyOf(l), view: "resources", ...(chartDate ? { chartDate } : {}) });
    };
    const subject = (l: DepartmentLesson) => {
        const e = l.events[0], d = e.details!;
        return <><strong>{e.subject?.name}</strong><small>{d.audiences.map(audienceName).join(", ")} · {eventTypes[d.type]}</small></>;
    };
    const palette = (kind: Kind) => <aside className="stage-panel stage-resources"><h2>{plural(kind)}</h2><div className="stage-palette">
        {board && resources(board, kind).map(r => <button key={r.id} className="stage-choice" disabled={busy} draggable
            aria-pressed={picked?.kind === kind && picked.id === r.id} onClick={() => setPicked(picked?.kind === kind && picked.id === r.id ? undefined : { kind, id: r.id })}
            onDragStart={e => { e.dataTransfer.setData(dragType, JSON.stringify({ kind, id: r.id })); e.dataTransfer.effectAllowed = "copy"; }}>
            <strong>{kind === "roomId" ? roomLabel(r) : r.name}</strong>{"capacity" in r && <small>{roomCapacityLabel(r.capacity)}</small>}</button>)}
        {board && !resources(board, kind).length && <p>Нет ресурсов кафедры.</p>}</div></aside>;
    const target = (l: DepartmentLesson, kind: Kind) => {
        const locked = kind === "roomId" && l.events.every(e => e.lectureHallAssigned);
        const assigned = commonResources(l.events, kind);
        if (locked) return <div className="stage-target"><div className="stage-drop filled">
            {assigned ? <LectureHallAssignment event={l.events[0]} /> : <small>Залы закреплены отделом по датам</small>}
        </div></div>;
        const mixed = !assigned || kind === "roomId" && l.events.some(e => e.lectureHallAssigned);
        const selected = mixed ? [] : assigned;
        const opts = choices(l, kind);
        const active = selected.length === 1 ? opts.all.find(o => o.id === selected[0]) : undefined;
        const suggested = opts.best;
        const complete = suggested && l.events.every(e => {
            const ids = eventResources(e, kind);
            return ids.length === 1 && ids[0] === suggested.id;
        });
        const names = mixed ? "Разные назначения по датам" : selected.map(id => name(kind, id)).join(", ");
        return <div className="stage-target"><button disabled={busy} className={"stage-drop" + (selected.length ? " filled" : "") + (!chart && active ? " signal " + active.tone : "")}
            aria-label={`${kindName(kind)}, ${names || "назначить"}, ${l.events[0].subject?.name}, ${lessonTime(l)}`}
            title={active?.reason} onDragOver={e => { if (e.dataTransfer.types.includes(dragType)) e.preventDefault(); }}
            onDrop={e => {
                e.preventDefault();
                const data = e.dataTransfer.getData(dragType);
                if (!data || !activeBoard) return;
                const match = resources(activeBoard, kind).find(r => JSON.stringify({ kind, id: r.id }) === data);
                if (match) edit(l, kind, match.id);
            }} onClick={() => picked?.kind === kind ? edit(l, kind, picked.id) : edit(l, kind)}>
            <small>{kindName(kind)}</small><strong>{names || "+ Назначить"}</strong>
            {kind === "roomId" && selected.map(id => <small key={id}>{selected.length > 1 && name(kind, id) + " · "}{capacity(id)}</small>)}
            {(active?.warning || active?.blocker) && <small>{active.label}</small>}</button>
            {!chart && (mixed ? <small>Выберите даты для изменения</small> : selected.length > 1 ? <small>{kind === "roomId" ? "Распределение по аудиториям" : "Выберите одного преподавателя"}</small>
                : complete ? <small className="signal green">Минимум окон · {suggested.label}</small>
                : suggested ? <button className="signal green stage-suggestion" disabled={busy} title={suggested.reason}
                    aria-label={`Назначить по автовыбору · ${name(kind, suggested.id)} · ${l.events[0].subject?.name}`}
                    onClick={() => edit(l, kind, suggested.id, undefined, true)}><strong>{name(kind, suggested.id)}</strong>
                    {kind === "roomId" && <small>{capacity(suggested.id)}</small>}<small>{suggested.label}</small></button>
                : opts.all.every(o => o.blocker) ? <small className="signal red">{kind === "roomId" ? "Нет подходящей одиночной аудитории" : "Нет одиночного автовыбора"}</small>
                : null)}</div>;
    };
    const lessonRow = (lesson: DepartmentLesson) => {
        if (chart) return <button key={keyOf(lesson)} className="stage-choice" aria-pressed={lesson === current} onClick={() => showChart(lesson)}>
            <small>{lessonTime(lesson)}</small>{subject(lesson)}</button>;
        const event = lesson.events.find(visible)!;
        return <div className="stage-assignment" key={keyOf(lesson)}>{target(lesson, "roomId")}
            <button className="stage-subject" title="Открыть карточку пары" onClick={() => setDetailId(event.id)}>
                {subject(lesson)}<span>{lessonTime(lesson)}</span>
                {lesson.warnings.map(w => <small className="stage-assignment-warning" key={w}>{w}</small>)}
            </button>
            {target(lesson, "instructorId")}</div>;
    };
    const lessonBlock = (block: DepartmentLesson[]) => {
        if (block.length === 1) return lessonRow(block[0]);
        const events = block.flatMap(l => l.events);
        return <details key={keyOf(block[0])} open={chart && block.includes(current)} className="my-2 rounded-xl border open:border-input">
            <summary className="space-y-1 bg-muted px-3 py-3">
                {subject(block[0])}
                <span className="block text-sm font-medium text-brand tabular-nums">{departmentTime(events)}</span>
                <small>Назначения по датам · {events.filter(fullyAssigned).length} из {events.length}
                    {block.some(l => l.warnings.length) && " · Есть предупреждения"}</small>
            </summary>
            <div className="grid gap-1 px-3 pb-2">{block.map(lessonRow)}</div>
        </details>;
    };
    const retryBoard = () => { if (meta?.error) setMetaRetry(v => v + 1); else setRetry(v => v + 1); };
    const departmentSelect = allowed.length > 1 && <SchedulaSelect label="Кафедра" value={dep} disabled={busy}
        options={departments.filter(d => allowed.includes(d.value))}
        onChange={department => {
            setPicked(undefined); setChooser(undefined); setError("");
            update({ department: String(department), lesson: "", makeupTeacher: "", makeupRoom: "" });
        }} />;
    const termSelect = <>
        <SchedulaSelect label="Учебный год" value={termId} disabled={busy}
            onChange={workload => update(changePlannerPeriod(workload))}
            options={terms.map(t => ({ value: t.id, label: t.name }))} />
        {term && semester > 0 && <SchedulaSelect label="Семестр" value={String(semester)} disabled={busy}
            onChange={value => update(changePlannerPeriod(term.id, value))} options={plannerSemesters} />}
    </>;
    const boardState = state?.error || meta?.error ? <CommonServiceError service="schedula" hint={state?.error ?? meta?.error} onRetry={retryBoard} /> :
        meta?.data && !terms.length ? <p>Нет настроенных учебных годов.</p> : !board ? <p role="status">Загружаем пары и занятость…</p> : null;
    if (makeups) return <>
        <div className="stage-heading"><h1>Отработки</h1><div className="stage-tools portal-filters">{termSelect}{departmentSelect}</div></div>
        {boardState ?? (term && board && <SchedulaMakeups key={dep + "/" + term.id} board={board} departmentId={dep} term={term} semester={semester} params={params}
            update={update} busy={busy} setBusy={setBusy} version={retry} reload={retryBoard} />)}
    </>;
    return <>
        <div className="stage-heading portal-filters"><div><small>{term?.name}</small><h1>Шахматка</h1>
            {board && <p>Аудитория и преподаватель назначены для {complete.size} из {lessons.length} занятий.</p>}</div>
            {departmentSelect}</div>
        <div className="stage-tools portal-filters"><nav className="flex min-w-0 flex-wrap gap-2" aria-label="Вид назначений">{[
            { view: "list", label: "Шахматка списком", Icon: List }, { view: "resources", label: "Ресурсная диаграмма", Icon: ChartNoAxesGantt },
        ].map(({ view, label, Icon }) => {
            const active = (chart ? "resources" : "list") === view;
            return <Button key={view} variant={active ? "default" : "ghost"} aria-current={active ? "page" : undefined}
                onClick={() => { setPicked(undefined); if (!chart) setListBreak(minBreak); update({ view }); }}><Icon aria-hidden />{label}</Button>;
        })}</nav>
            {termSelect}
            <fieldset className="stage-weeks">
                <legend>Показать пары</legend>
                <RadioGroup aria-label="Показать пары" value={String(rhythm)} onValueChange={value => update({ departmentWeeks: value })}>
                    {weeks.map(w => <label key={w.value}><RadioGroupItem value={String(w.value)} />{w.label}</label>)}
                </RadioGroup>
            </fieldset>
            <SchedulaSelect label="Мин. перерыв ресурса" value={minBreak} onChange={value => update({ break: String(value) })}
                options={[5, 10, 15, 20].map(value => ({ value, label: `${value} мин` }))} /></div>
        {error && !chooser && <p role="alert">{error}</p>}
        {boardState ?? (!chart ? <div className="stage-department">{palette("roomId")}<section className="stage-panel stage-list"><h2>Пары кафедры</h2>
                <p>{picked ? name(picked.kind, picked.id) + " · нажмите на поле «" + kindName(picked.kind) + "» у пары." : "Выберите или перетащите ресурс. Автовыбор сравнивает окна по всем датам пары."}</p>
                {!lessons.length && !published.length && !untimed.length && <p>На выбранных неделях у кафедры нет пар.</p>}
                {untimed.length > 0 && <section><h3>Без назначений · ожидают времени</h3>
                    <p>Отдел расписания указывает дату и время в календаре.</p>
                    {untimed.map(e => <p key={e.id}>{e.subject?.name} · {e.details?.audiences.map(audienceName).join(", ")}</p>)}
                </section>}
                {sections.map(({ title, rows }) => rows.length > 0 && <section key={title}><h3>{title}</h3>
                    {[Recurrence.EVEN, Recurrence.ODD, Recurrence.WEEKLY, Recurrence.UNSPECIFIED].map(r => {
                        const group = rows.filter(block => blockRecurrence(block) === r);
                        return group.length > 0 && <div key={r}><h4>{weekName(r) ?? "Разовые занятия"}</h4>{group.map(lessonBlock)}</div>;
                    })}</section>)}
                {published.length > 0 && <section><h3>Опубликованные занятия</h3><div className="stage-palette">
                    {published.map(e => <button key={e.id} className={"stage-choice" + (e.assignmentWarnings.length ? " signal red" : "")} onClick={() => setDetailId(e.id)}>
                        <strong>{e.subject?.name}</strong><span>{dateLabel(e.details!.date)} · {eventTime(e)}</span>
                        <small>{e.details!.audiences.map(audienceName).join(", ")}</small>{e.assignmentWarnings.map(w => <small key={w}>⚠ {w}</small>)}</button>)}</div></section>}
                </section>{palette("instructorId")}</div> :
            !current ? <p>{published.length ? "Опубликованные занятия доступны в шахматке списком." : "На выбранных неделях у кафедры нет пар."}</p> : <div className="stage-layout"><aside className="stage-panel"><h2>Пары кафедры</h2><div className="stage-palette">
                {blocks.map(lessonBlock)}</div></aside>
                <section className="stage-panel">
                    <div className="stage-context"><div><h2>{current.events[0].subject?.name}</h2>
                        <div className="stage-context-meta">
                            <span>{eventTypes[current.events[0].details!.type]}</span>
                            <span><Users aria-hidden size={14} />{current.events[0].details!.audiences.map(audienceName).join(", ")}</span>
                            <span><Clock aria-hidden size={14} />{lessonTime(current)}</span>
                        </div></div>
                        {chartLesson && <div className="stage-context-assignments">{kinds.map(k => <div key={k}>{target(chartLesson, k)}</div>)}</div>}
                    </div>
                    <div className="stage-tools portal-filters">
                        <SchedulaDateField label="Занятость на дату" value={chartDate} min={dates[0]} max={dates.at(-1)} disabled={!dates.length}
                            isDateDisabled={value => !dates.includes(value)} onChange={value => update({ chartDate: value })} />
                        <label className="flex items-center gap-2 self-center">
                            <Checkbox checked={availableOnly}
                                onCheckedChange={checked => update({ availableResources: checked ? "1" : "" })} />
                            Только доступные для назначения
                        </label>
                        {selectedEvent && <Button variant="outline" onClick={() => setTransfer(selectedEvent)}>Запросить перенос</Button>}</div>
                    {focused?.error || (chartBoard && !chartLesson) ? <CommonServiceError service="schedula"
                        hint={focused?.error ?? "Пара изменилась. Обновите шахматку."} onRetry={retryBoard} /> :
                        !chartLesson || !chartBoard ? <p role="status">Загружаем занятость пары…</p> :
                        <>{chartLesson.warnings.map(w => <p className="signal red" key={w}>⚠ {w}</p>)}
                        <div className="stage-scroll" data-slot="table-container" role="region" tabIndex={0} aria-label="Занятость в день пары"><div className="stage-chart">
                        <div className="stage-lane"><strong>Время</strong><div className="stage-axis font-mono">{chartHours.map(t => <span key={t} style={bar(t, 0)}>{timeLabel(t)}</span>)}</div></div>
                        <h3>Группы</h3>{selectedEvent?.details!.audiences.map(a => <div className="stage-lane" key={audienceName(a)}><strong>{audienceName(a)}</strong>
                            <Track events={occupied.filter(b => b.audiences.some(v => audiencesOverlap(a, v)))} event={selectedEvent} onOpen={openInterval} /></div>)}
                        {selectedEvent && (["instructorId", "roomId"] as Kind[]).map(k => {
                            const byId = resourceIntervals(occupied, k);
                            if (k === "roomId" && selectedEvent.lectureHallAssigned) return <section key={k}><h3>{plural(k)}</h3>
                                <div className="stage-lane"><div><LectureHallAssignment event={selectedEvent} /></div>
                                    <Track events={byId.get(selectedEvent.room?.id ?? "") ?? []}
                                        event={selectedEvent} onOpen={openInterval} room={selectedEvent.room} /></div>
                            </section>;
                            const selectedIds = eventResources(selectedEvent, k);
                            if (!dayLesson) return <p key={k} role="status">{chartDay?.error || (chartDay?.data ? "Назначения изменились. Обновите шахматку." : "Проверяем доступность на выбранную дату…")}</p>;
                            const rows = choices(dayLesson, k, chartDate, availableOnly ? selectedIds : undefined).all;
                            return <section key={k}><h3>{plural(k)}</h3>
                                {rows.map(o => {
                                    const selected = selectedIds.includes(o.id);
                                    const joint = selected && selectedIds.length > 1;
                                    const allocation = k === "roomId" && selectedEvent.roomAllocations.find(a => a.room?.id === o.id);
                                    const label = joint
                                        ? k === "instructorId" ? "Выберите одного преподавателя" : allocation ? `Распределено ${allocation.seats} из ${allocation.room?.capacity} мест` : "Распределение по аудиториям"
                                        : o.description;
                                    const tone = joint ? undefined : o.tone;
                                    return <div className="stage-lane" key={o.id}><button className={"stage-lane-resource" + (tone ? " signal " + tone : "")}
                                        title={joint ? label : o.reason} aria-pressed={selected} disabled={busy || dates.length === 1 && k === "instructorId" && !!o.blocker && !selected}
                                        onClick={() => edit(chartLesson, k, k === "instructorId" && selected ? undefined : o.id, chartDate)}>
                                        <span className="stage-resource-check"><Check aria-hidden size={14} /></span>
                                        <span><strong>{name(k, o.id)}{selected && " · Назначено"}</strong>
                                            {k === "roomId" && <small>{capacity(o.id)}</small>}<small>{label}</small></span></button>
                                        <Track events={byId.get(o.id) ?? []}
                                            event={selectedEvent} onOpen={openInterval} room={k === "roomId" ? rooms.get(o.id) : undefined} tone={tone} /></div>;
                                })}
                                {!rows.length && <p>{!options(dayLesson, k).length ? "Нет ресурсов кафедры." :
                                    k === "roomId" ? "Нет доступных аудиторий." : "Нет доступных преподавателей."}</p>}
                            </section>;
                        })}
                    </div></div></>}</section></div>)}
        {details && <Dialog open onOpenChange={open => { if (!open) setDetailId(""); }}>
            <DialogContent data-schedula aria-describedby={undefined}><DialogHeader><DialogTitle>{details.subject?.name} · {dateLabel(details.details!.date)}</DialogTitle></DialogHeader>
                {detailEvents.length > 1 && (new Set(detailDates).size === detailDates.length ?
                    <SchedulaDateField label="Дата занятия" value={details.details!.date} min={detailDates[0]} max={detailDates.at(-1)}
                        isDateDisabled={value => !detailDates.includes(value)} onChange={value => setDetailId(detailEvents.find(e => e.details!.date === value)!.id)} /> :
                    <SchedulaSelect label="Занятие" value={detailId} onChange={setDetailId}
                        options={detailEvents.map(e => ({ value: e.id, label: dateLabel(e.details!.date) + " · " + eventTime(e) }))} />)}
                <SchedulaEventDetails event={details} withWorkload={false} canCancel={false} canGoRemote={false} onRefresh={retryBoard}>
                    <Button variant="outline" onClick={() => { setDetailId(""); setTransfer(details); }}>Запросить перенос</Button>
                    {!chart && detailLesson && <Button variant="outline" onClick={() => showChart(detailLesson, details.details!.date)}>Открыть на диаграмме</Button>}
                </SchedulaEventDetails></DialogContent></Dialog>}
        {transfer && <SchedulaTransferDialog event={transfer} departmentId={dep} seriesDates={transferDates} onClose={() => setTransfer(undefined)} onRefresh={retryBoard}
            onSubmitted={() => { setTransfer(undefined); update({ tab: "transfers" }); }} />}
        {interval && <Dialog open onOpenChange={open => {if (!open) setInterval(undefined);}}><DialogContent data-schedula aria-describedby={undefined}>
            <DialogHeader><DialogTitle>{interval.title}</DialogTitle></DialogHeader><p>{dateLabel(interval.date)} · {timeLabel(interval.start)}–{timeLabel(interval.start + interval.duration)}</p>
            {interval.audiences.length > 0 && <p>{interval.audiences.map(audienceName).join(", ")}</p>}
            {kinds.filter(k => occupiedIds(interval,k).length).map(k => <p key={k}>{plural(k)} · {occupiedIds(interval,k).map(id => name(k,id)).join(", ")}</p>)}</DialogContent></Dialog>}
        {chooser && series && <Dialog open onOpenChange={open => { if (!open && !busy) { setChooser(undefined); setError(""); } }}><DialogContent data-schedula aria-describedby={undefined} className="gap-3 sm:max-w-lg">
            <DialogHeader><DialogTitle>{chooser.kind === "roomId" ? "Назначить аудитории" : "Назначить преподавателя"}</DialogTitle></DialogHeader>
            <div className="stage-dialog-lesson rounded-xl bg-muted p-3">{subject(series)}<small className="tabular-nums">{lessonTime(series)}</small></div>
            {days.length > 1 && <fieldset className="grid min-w-0 gap-2">
                <legend className="mb-1 font-medium tabular-nums">Даты назначения · {chooser.dates.length} из {days.length}</legend>
                <div className="flex flex-wrap gap-1">
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => changeDates(days.filter(d => !d.locked).map(d => d.date))}>Все доступные</Button>
                    <Button size="sm" variant="outline" disabled={busy || !days.some(d => !d.locked && d.empty)}
                        onClick={() => changeDates(days.filter(d => !d.locked && d.empty).map(d => d.date))}>Без назначений</Button>
                    <Button size="sm" variant="ghost" disabled={busy || !chooser.dates.length} onClick={() => changeDates([])}>Снять выбор</Button>
                </div>
                <div className="max-h-[max(6rem,22dvh)] divide-y overflow-y-auto rounded-xl border">
                    {days.map(day => <label key={day.date} className="flex items-start gap-3 px-3 py-2 has-disabled:opacity-70 has-aria-checked:bg-muted">
                        <Checkbox className="mt-0.5" disabled={busy || day.locked} checked={chooser.dates.includes(day.date)}
                            onCheckedChange={checked => changeDates(checked ? [...chooser.dates, day.date] : chooser.dates.filter(d => d !== day.date))} />
                        <span className="min-w-0 flex-1 wrap-anywhere"><strong>{dateLabel(day.date)}</strong>
                            {day.events.map(e => <span className="block text-xs text-muted-foreground" key={e.id}>
                                {day.events.length > 1 && <span className="font-mono">{eventTime(e)} · </span>}
                                {chooser.kind === "roomId" && e.lectureHallAssigned
                                    ? (roomLabel(e.room) || "Лекционный зал") + " · Зал закреплён отделом"
                                    : eventResources(e, chooser.kind).map(id => name(chooser.kind, id)).join(", ") || "Без назначения"}
                            </span>)}
                        </span>
                    </label>)}
                </div>
            </fieldset>}
            {!scope ? <p role="status">Выберите даты назначения.</p> : !modalLesson ?
                subset?.error || subset?.data ? <p role="alert">{subset.error || "Назначения изменились. Закройте окно и обновите шахматку."}</p>
                    : <p role="status">Проверяем доступность на выбранные даты…</p> : <>
            <div className="stage-resource-options max-h-[max(8rem,32dvh)] overflow-y-auto p-1">
                {choices(modalLesson, chooser.kind).all.map(o => {
                    const selected = ids.includes(o.id);
                    const selectedInstructor = selected && ids.length === 1;
                    const joint = selected && chooser.kind === "roomId" && ids.length > 1;
                    const content = <span><strong>{name(chooser.kind, o.id)}</strong>
                        {chooser.kind === "roomId" && <small>{capacity(o.id)}</small>}<small>{o.description}</small>
                        {o.notes && <small>{o.notes}</small>}</span>;
                    const className = "stage-option" + (joint ? "" : " signal " + o.tone);
                    return chooser.kind === "roomId" ? <label key={o.id} className={className} title={o.reason}>
                        <Checkbox checked={selected} disabled={busy}
                            onCheckedChange={checked => changeResource(checked ? [...ids, o.id] : ids.filter(id => id !== o.id))} />
                        {content}</label> : <button type="button" key={o.id} className={className} title={o.reason} aria-pressed={selectedInstructor}
                        disabled={busy || !!o.blocker || selectedInstructor && !changed}
                        onClick={() => series.events.length === 1 ? edit(series, chooser.kind, o.id) : changeResource([o.id])}>
                        {selectedInstructor ? <Check aria-hidden size={16} /> : <User aria-hidden size={16} />}{content}</button>;
                })}
                {!options(modalLesson, chooser.kind).length && <p>Нет ресурсов кафедры.</p>}
            </div>
            {days.length > 1 && <p className="text-sm font-medium text-brand" aria-live="polite">
                {changed ? <>{ids.length ? (hasAssignment ? "Заменить на " : "Назначить ") + ids.map(id => name(chooser.kind, id)).join(", ") : "Снять назначение"} на выбранные даты ({chooser.dates.length}).</>
                    : !initial ? "На выбранных датах разные назначения. При сохранении они будут заменены." : "Изменения затронут только выбранные даты."}
            </p>}
            <div className="empty:absolute" aria-live="polite"><SchedulaPlacementIssues warnings={preview?.data?.warnings} /></div>
            {(preview?.data?.blocker || preview?.error) && <p role="alert" className="whitespace-pre-line text-destructive">{preview.data?.blocker || preview.error}</p>}
            {multipleRooms && <SchedulaRoomAllocations allocations={allocations}
                singleRoom={singleRoom && { id: singleRoom.id, label: roomLabel(singleRoom) }} disabled={busy}
                onKeepRoom={id => changeResource([id])} />}
            {error && <p role="alert" className="whitespace-pre-line text-destructive">{error}</p>}
            <DialogFooter>
                {(ids.length > 0 || !changed && hasAssignment) && (chooser.kind === "roomId" || hasAssignment) &&
                    <Button variant="outline" disabled={busy} onClick={() => series.events.length === 1 && chooser.kind === "instructorId"
                        ? void perform(scope, chooser.kind, []) : changeResource([])}>
                        {chooser.kind === "roomId" && ids.length ? "Очистить выбор" : "Снять назначение"}</Button>}
                {(chooser.kind === "roomId" || days.length > 1 || changed) && <Button disabled={busy || !changed || !preview?.data || !!preview.data.blocker}
                    onClick={() => void perform(scope, chooser.kind, ids, chooser.suggested, preview?.data?.confirmation)}>
                    {!ids.length && changed ? "Подтвердить снятие" : preview?.data?.warnings.length || changed && hasAssignment ? "Подтвердить назначение" : "Сохранить назначение"}</Button>}
            </DialogFooter>
            </>}
        </DialogContent></Dialog>}
    </>;
}

function LectureHallAssignment({ event }: { event: Event }) {
    return <><strong>{roomLabel(event.room) || "Лекционный зал"}</strong>
        <small>{roomCapacityLabel(event.room?.capacity)}</small><small>Зал закреплён отделом расписания</small></>;
}

const chartHours = Array.from({ length: Math.ceil((teachingDayEnd - teachingDayStart) / 120) }, (_, i) => teachingDayStart + i * 120);
const chartPosition = (minute: number) => (minute - teachingDayStart) / (teachingDayEnd - teachingDayStart) * 100;

function bar(start: number, duration: number): CSSProperties {
    const left = Math.max(0, chartPosition(start));
    const right = Math.min(100, chartPosition(start + duration));
    return { left: left + "%", width: Math.max(0, right - left) + "%" };
}

function Track({ events, event, room, tone, onOpen }: {
    events: BusyInterval[]; event: Event; room?: { opensAt: number; closesAt: number };
    tone?: keyof typeof toneLabels; onOpen: (interval: BusyInterval) => void;
}) {
    const detail = event.details!;
    const ends: number[] = [];
    const blocks = events.toSorted((a, b) => a.start - b.start || b.duration - a.duration).map(event => {
        let lane = ends.findIndex(end => end <= event.start);
        if (lane < 0) lane = ends.length;
        ends[lane] = event.start + event.duration;
        return { event, lane };
    });
    return <div style={{ minHeight: Math.max(1, ends.length) * 38 }} className={'stage-track ' + (tone ? 'signal ' + tone : '')}>
        {room && room.opensAt > teachingDayStart && <i className="stage-closed" style={bar(teachingDayStart, room.opensAt - teachingDayStart)} aria-label="Аудитория закрыта" />}
        {room && room.closesAt < teachingDayEnd && <i className="stage-closed" style={bar(room.closesAt, teachingDayEnd - room.closesAt)} aria-label="Аудитория закрыта" />}
        <i style={bar(detail.startMinute!, detail.durationMinutes)} aria-label="Время выбранной пары" />
        {blocks.map(({ event: b, lane }, i) => <button key={i} style={{ ...bar(b.start, b.duration), top: 4 + lane * 38, height: 31 }} onClick={() => onOpen(b)} title={b.title + " · " + timeLabel(b.start) + "–" + timeLabel(b.start + b.duration)}>
            {b.title}<small>{timeLabel(b.start)}–{timeLabel(b.start + b.duration)}</small></button>)}</div>;
}
