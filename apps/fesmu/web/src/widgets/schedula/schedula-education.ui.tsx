import { useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronDownIcon, XIcon } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { CommonFilterSelect } from "@/shared/components/filter";
import { ConnectError } from "@connectrpc/connect";
import { toast } from "sonner";
import { EventStatus, EventType } from "@fesmu/contract/schedula/enum/schedule.enum_pb";
import type { Event } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import { CatalogProjection, type LectureHallsFetchResponse, type WorkloadItem } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { CommonError, CommonServiceError } from "@/shared/components/state";
import { teachingDepartmentLabel } from "@/shared/config/departments";
import { ROUTE } from "@/shared/config/path";
import { Checkbox } from "@/shared/ui/checkbox";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogClose, DialogContent, DialogHeader, DialogOverlay, DialogPortal, DialogTitle } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { Textarea } from "@/shared/ui/textarea";
import { RadioGroup, RadioGroupItem } from "./schedula-radio-group.ui";
import { SchedulaDateField } from "./schedula-date-field.ui";
import { schedulaClient } from "./schedula.api";
import { useSchedulaWorkload } from "./schedula.fn";
import { usePlannerQuery } from "./schedula-planner.fn";
import { audienceName, changePlannerPeriod, departments, eventTime, plannerPeriod, plannerSemesters, placementDateLabel, placementGapRows, readRhythm, removalAssignmentWarning, roomCapacityLabel, weekdays, weekName, weeks, windowLength, workloadAudienceFilter } from "./schedula-planner.utils";
import { dateLabel, eventTypes, readTime, roomLabel, scheduleDate, timeLabel, today, workloadDragType, workloadFacultyFilter, workloadSearch } from "./schedula.utils";
import { SchedulaLecture } from "./schedula-lecture.ui";
import { audiencesOverlap, selectedLectureRows, workloadRemaining } from "./schedula-lecture.utils";
import { customPlacementStart, selectedPlacementDates, shouldRefreshPlacement, teachingDayEnd } from "./schedula-placement.utils";
import { SchedulaRemote } from "./schedula-remote.ui";
import { groupBlocks, matchedWorkload, seriesDates, workloadCandidates, type EducationBlock } from "./schedula-education-blocks.utils";
import { isCycleType } from "./schedula-cycles.utils";

interface Props {
    allowed: number[];
    params: URLSearchParams;
    update: (values: Record<string, string | string[]>) => void;
    canEditCatalog: boolean;
    canPublish: boolean;
    openDepartment?: (event: Event, semester: number) => void;
}
type Drop = { id: string; weekday: number; start: number; token: string };

export function SchedulaEducation({ allowed, params, update, canPublish, canEditCatalog, openDepartment }: Props) {
    const [version, setVersion] = useState(0);
    const catalog = usePlannerQuery(schedulaClient.catalogFetch, { summaryOnly: true, projection: CatalogProjection.PLANNER }, version);
    const terms = catalog?.data?.catalog?.terms ?? [];
    const { term, semester, workload } = plannerPeriod(terms, params);
    const { state, loading, version: workloadVersion, reload } = useSchedulaWorkload(term?.id);
    const [subject, setSubject] = useState("");
    const [collapsed, setCollapsed] = useState("");
    const groupsId = useId();
    const gridHeading = useRef<HTMLHeadingElement>(null);
    const [faculty, setFaculty] = useState("");
    const [course, setCourse] = useState("");
    const [groupFilter, setGroupFilter] = useState("");
    const [drop, setDrop] = useState<Drop>();
    const subjects = new Map(catalog?.data?.catalog?.subjects.map(s => [s.id, s]));
    const label = (item: WorkloadItem) => subjects.get(item.subjectId)?.name ?? item.subjectId;
    const departmentFor = (item: WorkloadItem) => item.departmentId || subjects.get(item.subjectId)?.departmentId || 0;
    const workloadKey = (item: WorkloadItem) => item.type === EventType.LECTURE ? JSON.stringify([item.subjectId, departmentFor(item), item.semester]) : item.id;
    const items = workload(state?.items ?? []).filter(i => !isCycleType(i.type));
    const { options: faculties, rows: facultyRows } = workloadFacultyFilter(items, faculty);
    const { courses, groups, rows: groupRows } = workloadAudienceFilter(facultyRows, course, groupFilter);
    const rows = groupRows.filter(i => !subject || i.subjectId === subject);
    const palette = new Map<string, WorkloadItem>();
    for (const row of rows) {
        const key = workloadKey(row);
        if (!palette.has(key)) palette.set(key, row);
    }
    const requestedId = params.get("workloadItem");
    const requested = items.find(i => i.id === requestedId);
    const requestedKey = requested && workloadKey(requested);
    const matching = requestedKey === undefined ? undefined : palette.get(requestedKey);
    const stream = requested?.type === EventType.LECTURE && matching
        ? selectedLectureRows(items.filter(i => workloadKey(i) === requestedKey), requested, params.get("stream")) : [];
    const selected = requested && (rows.includes(requested) || stream.length) ? requested : matching ?? rows[0];
    const selectedKey = selected && workloadKey(selected);
    const lecture = selected?.type === EventType.LECTURE;
    const choices = lecture ? rows.filter(i => workloadKey(i) === selectedKey) : [];
    const selectedRows = !selected ? [] : lecture ? stream : [selected];
    const gridItem = selectedRows[0] ?? selected;
    const members = selectedRows.length ? selectedRows : gridItem ? [gridItem] : [];
    const lower = members.map(i => i.dateFrom).sort().at(-1) ?? "";
    const upper = members.map(i => i.dateTo).sort()[0] ?? "";
    const date = scheduleDate(params.get("seriesFrom") ?? undefined) ?? "";
    const startDate = date > lower ? date : lower;
    const select = (row: WorkloadItem) => {
        setCollapsed("");
        update({ workload: row.termId, workloadItem: row.id, stream: "", gridGroup: "" });
    };
    const selectTerm = (id?: string, value?: string) => {
        if (!id) return;
        setFaculty(""); setCourse(""); setSubject(""); setGroupFilter(""); setDrop(undefined);
        update(changePlannerPeriod(id, value));
    };
    const onDrop = (id: string, weekday: number, start: number) => {
        const row = rows.find(i => i.id === id);
        if (row && row.type !== EventType.LECTURE) {
            setDrop({ id, weekday, start, token: crypto.randomUUID() });
            select(row);
        }
    };
    return <>
        <div className="stage-heading"><div><small>{term?.name}</small><h1>Сетка занятий групп</h1>
            <p>Выберите нагрузку и поставьте занятие на свободное время группы.</p></div>
            <div className="stage-tools">
                {canEditCatalog && <Link to={{ pathname: ROUTE.SCHEDULA_TERMS, search: workloadSearch("", term?.id) }}>Учебные годы и праздники</Link>}
                <SchedulaRemote initialDate={params.get("from") ?? today()} canPublish={canPublish} onSaved={reload} />
            </div></div>
        {catalog?.error || state?.error ? <CommonServiceError service="schedula" hint={catalog?.error ?? state?.error}
            onRetry={catalog?.error ? () => setVersion(v => v + 1) : reload} /> :
            !catalog?.data ? <p role="status">Загружаем справочники…</p> : !term ? <p>Нет настроенных учебных годов.</p> :
            <div className="stage-layout"><aside className="stage-panel">
                <h2>Нагрузка семестра</h2>
                <div className="mt-2 grid gap-2">
                    <CommonFilterSelect compact searchable label="Учебный год" value={term.id} options={terms.map(t => ({ value: t.id, label: t.name }))} onChange={selectTerm} />
                    {semester > 0 && <CommonFilterSelect compact searchable label="Семестр" value={String(semester)} options={plannerSemesters}
                        onChange={value => selectTerm(term.id, value)} />}
                    {faculties.length > 0 && <CommonFilterSelect compact searchable label="Факультет" value={faculty || undefined} allLabel="Все факультеты"
                        options={faculties}
                        onChange={value => { setFaculty(value ?? ""); setCourse(""); setGroupFilter(""); setSubject(""); }} />}
                    <CommonFilterSelect compact searchable label="Курс" value={course || undefined} allLabel="Все курсы"
                        options={courses}
                        onChange={value => { setCourse(value ?? ""); setGroupFilter(""); setSubject(""); }} />
                    <CommonFilterSelect compact searchable label="Группа" value={groupFilter || undefined} allLabel="Все группы"
                        options={groups}
                        onChange={value => { setGroupFilter(value ?? ""); setSubject(""); }} />
                    <CommonFilterSelect compact searchable label="Дисциплина" value={subject || undefined} allLabel="Все дисциплины"
                        options={[...new Map(groupRows.map(i => [i.subjectId, { value: i.subjectId, label: label(i) }])).values()].sort((a, b) => a.label.localeCompare(b.label, "ru"))}
                        onChange={value => setSubject(value ?? "")} />
                </div>
                <div className="stage-palette">{Array.from(palette, ([key, i]) => {
                    const active = selectedKey === key;
                    const isLecture = i.type === EventType.LECTURE;
                    const expanded = isLecture && active && collapsed !== key;
                    const dragItem = active && gridItem ? gridItem : i;
                    return <div key={key}><button type="button" className="stage-choice w-full" aria-pressed={active}
                        aria-expanded={isLecture ? expanded : undefined} aria-controls={expanded ? groupsId : undefined}
                        draggable={(!isLecture || active && selectedRows.length > 0) && workloadRemaining(dragItem) >= dragItem.hoursPerClass}
                        onDragStart={e => e.dataTransfer.setData(workloadDragType, dragItem.id)}
                        onClick={() => { setDrop(undefined); if (isLecture && active) setCollapsed(expanded ? key : ""); else select(i); }}>
                        <small>{eventTypes[i.type]}{semester > 0 && !i.semester && " · ручная нагрузка"}{!isLecture && ` · ${i.hoursPerClass} ак. ч.`}</small>
                        <strong className="flex items-center justify-between gap-2">{label(i)}{isLecture && <ChevronDownIcon aria-hidden className={expanded ? "size-4 shrink-0 rotate-180" : "size-4 shrink-0"} />}</strong>
                        {!isLecture && <><span>{i.audiences.map(audienceName).join(", ")}</span><small>Остаток {workloadRemaining(i)} из {i.plannedHours} ак. ч.</small></>}
                    </button>{expanded && <div id={groupsId}><SchedulaLecture lecture={i} choices={choices} selected={selectedRows} date={startDate}
                        onSelect={next => {
                            setDrop(undefined);
                            update({ workloadItem: next[0]?.id ?? selected.id, stream: next.map(row => row.id).join(",") });
                        }} /></div>}</div>;
                })}</div>
            </aside>{gridItem && selected ? <GroupGrid key={[semester, gridItem.id, selectedRows.map(i => i.id).join(","), drop?.token].join("/")} gridHeading={gridHeading}
                item={gridItem} members={members} hasSelection={!!selectedRows.length} lower={lower} upper={upper} date={startDate} selectedDate={date} termStart={term.dateFrom}
                title={label(gridItem)} params={params} update={update} department={departmentFor(gridItem)}
                drop={drop?.id === gridItem.id ? drop : undefined} onDrop={onDrop}
                loadingWorkload={loading} workloadVersion={workloadVersion} reloadWorkload={reload} canPublish={canPublish}
                onSaved={() => {
                    if (selected !== requested) update({ workload: selected.termId, workloadItem: selected.id, stream: "" });
                    setDrop(undefined); reload();
                }} openDepartment={openDepartment && (event => openDepartment(event, semester))} allowed={allowed} /> :
                <p role="status">{state ? "Нет позиций нагрузки по выбранным условиям." : "Загружаем нагрузку…"}</p>}</div>}
    </>;
}

async function additionalWorkloads(ids: string[], options: { signal: AbortSignal }) {
    return Promise.allSettled(ids.map(eventId => schedulaClient.eventWorkloadFetch({ eventId }, options)));
}

function BookedCell({ block, rowSpan, groups, selected, version, onOpen }: {
    block: EducationBlock; rowSpan: number; groups: string[]; selected: WorkloadItem[]; version: number;
    onOpen: (trigger: HTMLButtonElement) => void;
}) {
    const event = block.first, info = event.details!;
    const [first, ...others] = workloadCandidates(block, selected);
    const query = usePlannerQuery(schedulaClient.eventWorkloadFetch, first ? { eventId: first } : undefined, version);
    const extra = usePlannerQuery(additionalWorkloads, others.length ? others : undefined, version);
    const matched = matchedWorkload(selected, [query?.data?.workload, ...(extra?.data ?? []).flatMap(result =>
        result.status === "fulfilled" ? [result.value.workload] : [])]);
    const failed = query?.error || extra?.error || extra?.data?.some(result => result.status === "rejected");
    const warnings = [...new Set(block.series.flatMap(series => series.flatMap(v => v.assignmentWarnings)))];
    const rhythms = [...new Set(block.series.map(([e]) => weekName(e.recurrence) ?? "Разовые"))];
    const summary = block.series.length === 1 ? weekName(event.recurrence) ?? dateLabel(info.date)
        : rhythms.join(" / ") + " · дат " + block.dates.size;
    const tone = matched.length ? " signal purple" : warnings.length ? " signal red" : "";
    return <td className={"stage-booked" + tone} rowSpan={rowSpan}><button onClick={e => onOpen(e.currentTarget)}>
        <strong>{event.subject?.name}</strong>
        {!!matched.length && <small className="font-semibold">{matched.length === selected.length ? "Занятие уже в расписании" :
            "Уже в расписании для " + matched.flatMap(row => row.audiences.map(audienceName)).join(", ")}</small>}
        {failed && <small>Не удалось проверить нагрузку</small>}
        {warnings.map(w => <small key={w}>⚠ {w}</small>)}
        <small>{eventTypes[info.type]} · {eventTime(event)}</small>
        <small>{info.audiences.filter(a => groups.includes(a.group)).map(audienceName).join(", ")} · {summary}</small>
    </button></td>;
}

function GroupGrid({ item, members, hasSelection, lower, upper, date, selectedDate, termStart, title, department, drop, onDrop, onSaved, openDepartment, allowed, params, update, loadingWorkload, workloadVersion, reloadWorkload, canPublish, gridHeading }: {
    params: URLSearchParams; update: Props["update"];
    allowed: number[];
    gridHeading: React.RefObject<HTMLHeadingElement | null>;
    item: WorkloadItem; members: WorkloadItem[]; hasSelection: boolean; lower: string; upper: string; date: string; selectedDate: string; termStart: string;
    title: string; department: number;
    loadingWorkload: boolean; workloadVersion: number; reloadWorkload: () => void; canPublish: boolean;
    drop?: Drop; onDrop: (id: string, weekday: number, start: number) => void; onSaved: () => void; openDepartment?: (event: Event) => void;
}) {
    const audiences = members.flatMap(i => i.audiences);
    const groups = [...new Set(audiences.map(a => a.group))];
    const group = groups.length === 1 ? groups[0] : undefined;
    const [attendance, setAttendance] = useState("");
    const expectedAttendance = Number(attendance);
    const validAttendance = attendance === "" || (/^\d+$/.test(attendance) && expectedAttendance >= 1 && expectedAttendance <= 2147483647);
    const gridAvailable = !!department && date <= upper && validAttendance;
    const canPlace = gridAvailable && hasSelection;
    const rhythm = readRhythm(params.get("weeks"));
    const [custom, setCustom] = useState("");
    const { min: earliestStart, max: latestStart, start: customStart } = customPlacementStart(custom ? readTime(custom) : undefined, item.durationMinutes);
    const invalidStart = !!custom && customStart === undefined;
    const startErrorId = useId();
    const [preview, setPreview] = useState<{ weekday: number; start: number; id: string; dates?: string[]; roomId?: string } | undefined>(canPlace && drop ? { weekday: drop.weekday, start: drop.start, id: drop.token } : undefined);
    const [opened, setOpened] = useState<{ block: EducationBlock; index: number }>();
    const detail = opened?.block.series[opened.index];
    const [removal, setRemoval] = useState<{ event: Event; requiresReason: boolean }>();
    const [reason, setReason] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const dialogTrigger = useRef<HTMLButtonElement>(null);
    const restoreFocus = (event: globalThis.Event) => {
        event.preventDefault();
        (dialogTrigger.current?.isConnected ? dialogTrigger.current : gridHeading.current)?.focus({ preventScroll: true });
    };
    const cancelling = removal?.requiresReason;
    const removalWarning = removal && removalAssignmentWarning(detail ?? []);
    const departmentName = departments.find(d => d.value === department)?.label;
    const day = {
        workloadId: item.id, revision: item.revision, departmentId: department, expectedAttendance,
        date, repeat: { dateTo: upper, recurrence: rhythm, weekday: 0 },
        additionalWorkloads: members.slice(1).map(i => ({ id: i.id, revision: i.revision })),
    };
    const grid = usePlannerQuery(schedulaClient.groupWeekFetch, !loadingWorkload && gridAvailable ? {
        day, group, allowPartial: true, customStart,
    } : undefined, workloadVersion);
    const previewInput = !loadingWorkload && preview && canPlace ? { ...day, repeat: { ...day.repeat, weekday: preview.weekday } } : undefined;
    const previewData = usePlannerQuery(schedulaClient.groupWeekFetch, previewInput && preview ? {
        day: previewInput, group, allowPartial: true, previewStart: preview.start,
    } : undefined, workloadVersion);
    const previewResult = previewData?.version === workloadVersion ? previewData.data : undefined;
    const previewDay = previewResult?.days.find(d => d.weekday === preview?.weekday);
    const slot = previewDay?.slots[0];
    const blocker = slot?.blocker;
    const gridRemaining = grid?.data?.remainingHours ?? Math.min(...members.map(workloadRemaining));
    const remaining = previewResult?.remainingHours ?? gridRemaining;
    const days = grid?.data?.days ?? [];
    const previewDates = previewDay?.dates ?? days.find(d => d.weekday === preview?.weekday)?.dates ?? [];
    const partial = previewResult?.remainingHours !== undefined;
    const limit = Math.max(0, Math.floor(remaining / item.hoursPerClass));
    const selectedDates = selectedPlacementDates(previewDates, slot?.dateBlockers ?? {}, limit, preview?.dates);
    const offerLectureHall = item.type === EventType.LECTURE && !!slot && !blocker && selectedDates.length > 0;
    const hallQuery = usePlannerQuery(schedulaClient.lectureHallsFetch, offerLectureHall && preview && previewInput ? {
        day: previewInput, startMinute: preview.start, selectedDates,
    } : undefined, workloadVersion);
    const halls = hallQuery?.version === workloadVersion ? hallQuery.data : undefined;
    const roomId = preview?.roomId ?? "";
    const canAssignHall = !roomId || !!halls?.options.some(option => option.room?.id === roomId && !option.dates.some(d => d.blockers.length));
    const hoursLeft = remaining - selectedDates.length * item.hoursPerClass;
    const toggleDate = (date: string, checked: boolean) => {
        if (!preview) return;
        setError("");
        setPreview({ ...preview, id: crypto.randomUUID(), dates: checked ? [...selectedDates, date] : selectedDates.filter(d => d !== date) });
    };
    const selectHall = (id: string) => {
        if (!preview || id === roomId) return;
        setError("");
        setPreview({ ...preview, id: crypto.randomUUID(), roomId: id });
    };
    const minimum = Math.min(...days.flatMap(d => d.slots.filter(s => !s.blocker).map(s => s.idle)));
    const starts = days[0]?.slots.map(s => s.start) ?? [];
    const layout = days.map(day => {
        const lanes = groupBlocks(day.events, groups);
        const slots = new Map(day.slots.map(slot => [slot.start, slot]));
        const parallel = day.slots.some(s => !s.blocker && day.events.some(e =>
            e.details!.startMinute! <= s.start && s.start < e.details!.startMinute! + e.details!.durationMinutes)) ||
            day.events.some(e => !e.details!.audiences.some(a => audiences.some(b => audiencesOverlap(a, b))));
        return { day, slots, lanes, parallel, columns: Math.max(1, lanes.length + Number(parallel)) };
    });
    const show = (weekday: number, start: number, trigger: HTMLButtonElement | null) => {
        dialogTrigger.current = trigger;
        setError(""); setPreview({ weekday, start, id: crypto.randomUUID() });
    };
    const clearRemoval = () => { setRemoval(undefined); setReason(""); setError(""); };
    const clearDialog = () => { setPreview(undefined); setOpened(undefined); clearRemoval(); };
    const close = () => { if (!busy) clearDialog(); };
    const apply = async () => {
        if (busy || (cancelling && !reason.trim()) || (preview && !canAssignHall)) return;
        setBusy(true); setError("");
        try {
            if (preview && previewDay && previewInput) {
                await schedulaClient.workloadPlace({ day: { ...previewInput, department: department ? teachingDepartmentLabel(department) : undefined },
                    startMinute: preview.start, requestId: preview.id, selectedDates, roomId });
                toast.success("Пара передана кафедре");
            } else if (removal) {
                const { event } = removal;
                const result = await schedulaClient.groupWeekUnplace({ eventId: event.id, revision: event.revision, reason: reason.trim() });
                if (result.requiresCancellationReason) {
                    setRemoval({ event, requiresReason: true });
                    return;
                }
                toast.success(event.seriesId ? "Серия снята с сетки" : "Занятие снято с сетки");
            }
            dialogTrigger.current = null;
            clearDialog(); onSaved();
        } catch (cause) {
            const failure = ConnectError.from(cause);
            setError(failure.rawMessage);
            if (shouldRefreshPlacement(failure.code, roomId)) {
                if (detail) {
                    clearDialog();
                    toast.error(failure.rawMessage);
                }
                reloadWorkload();
            }
        }
        finally { setBusy(false); }
    };
    const slotCell = ({ day: d, slots }: typeof layout[number], start?: number, span = 1, suggested = false) => {
        const s = start === undefined ? undefined : slots.get(start);
        const unplacedHours = gridRemaining - (s?.availableCount ?? 0) * item.hoursPerClass;
        const tone = !s || s.blocker ? "red" : s.idle === minimum ? "green" : "yellow";
        return <td colSpan={span} className={'signal ' + tone} key={'slot-' + d.weekday} onDragOver={e => e.preventDefault()}
            onDrop={e => { e.preventDefault(); if (start !== undefined) {
                    const id = e.dataTransfer.getData(workloadDragType);
                    if (id === item.id && canPlace) show(d.weekday, start, e.currentTarget.querySelector("button")); else onDrop(id, d.weekday, start);
                } }}>
            {s ? <button disabled={!canPlace} onClick={event => show(d.weekday, s.start, event.currentTarget)} title={s.blocker || 'Окна ' + windowLength(s.idle)}>
                <span className="sr-only">{weekdays[d.weekday]}{suggested ? ", автовыбор" : `, начало в ${timeLabel(s.start)}`}. </span>
                <strong>{s.blocker ? 'Недоступно' : suggested ? timeLabel(s.start) : 'до ' + timeLabel(s.start + item.durationMinutes)}</strong>
                <small>{s.blocker ? s.blocker.split(' · ').slice(-2).join(' · ') : 'Окна ' + windowLength(s.idle)}</small>
                {!s.blocker && grid?.data?.remainingHours !== undefined && <small>Свободных дат: {s.availableCount} из {d.dates.length}
                    {unplacedHours > 0 && ` · останется ${unplacedHours} ак. ч.`}</small>}
            </button> : "Нет слота"}</td>;
    };
    return <section className="stage-panel stage-grid"><h2 ref={gridHeading} tabIndex={-1}>{title}</h2><p>{eventTypes[item.type]}{hasSelection && ` · ${audiences.map(audienceName).join(", ")}`} · {item.hoursPerClass} ак. ч. · {item.durationMinutes} мин</p>
        {!hasSelection && <p role="status">Для размещения выберите группы лекции в нагрузке семестра.</p>}
        <div className="stage-tools stage-placement-tools">
            <fieldset className="stage-weeks">
                <legend>Поставить занятие</legend>
                <RadioGroup aria-label="Поставить занятие" value={String(rhythm)} onValueChange={value => update({ weeks: value })}>
                    {weeks.map(w => <label key={w.value}><RadioGroupItem value={String(w.value)} />{w.label}</label>)}
                </RadioGroup>
            </fieldset>
            <label>Своё время начала<Input type="time" min={timeLabel(earliestStart)} max={timeLabel(latestStart)} value={custom}
                aria-invalid={invalidStart || undefined} aria-describedby={invalidStart ? startErrorId : undefined} onChange={e => setCustom(e.target.value)} /></label>
            <label>Число участников<Input inputMode="numeric" placeholder="Автоматически" value={attendance}
                aria-invalid={!validAttendance} onChange={e => setAttendance(e.target.value)} /></label>
            <SchedulaDateField label="С даты" value={selectedDate} min={lower} max={upper} clearable onChange={seriesFrom => update({ seriesFrom })} />
        </div>
        {invalidStart && <p id={startErrorId} role="alert">Для занятия длительностью {item.durationMinutes} мин выберите начало с {timeLabel(earliestStart)} до {timeLabel(latestStart)}.</p>}
        <div className="stage-legend"><strong>{group ? `Простой группы ${group}` : "Простой выбранных групп"}</strong><span className="signal green">Минимум окон</span><span className="signal yellow">Больше окон</span><span className="signal red">Недоступно</span>
            {hasSelection && <span className="signal purple">Выбранная нагрузка уже в расписании</span>}</div>
        {!department ? <p role="status">Закрепите дисциплину за кафедрой в справочнике, чтобы поставить занятие.</p> :
            date > upper ? <p role="status">С выбранной даты занятий по этой нагрузке нет.</p> :
            !validAttendance ? <p role="alert">Введите целое число от 1 до 2 147 483 647 или очистите поле для автоматического расчёта.</p> :
            grid?.error ? <CommonError title="Не удалось рассчитать сетку" description={grid.error} onRetry={reloadWorkload} /> : !grid?.data ? <p role="status">Рассчитываем сетку…</p> :
            <div className="stage-scroll" tabIndex={0} aria-label={group ? "Сетка группы на неделю" : "Общая сетка выбранных групп на неделю"}><table className="stage-week" style={{ minWidth: 90 + layout.reduce((sum, d) => sum + Math.max(145, d.columns * 96), 0) }}>
                <colgroup><col style={{ width: 90 }} />{layout.map((d, i) => <col key={i} span={d.columns} />)}</colgroup><thead><tr><th>Время</th>{layout.map(({ day, columns }) => <th key={day.weekday} colSpan={columns}>{weekdays[day.weekday]}</th>)}</tr></thead>
                <tbody><tr><th>Автовыбор</th>{layout.map(column => slotCell(column, column.day.bestStart, column.columns, true))}</tr>
                    {starts.map((start, row) => <tr key={start} className={start === customStart ? "stage-custom-start" : undefined}>
                        <th scope="row">{timeLabel(start)}{start === customStart && <small className="block">Своё время</small>}</th>{layout.flatMap(column => {
                        const { day: d, lanes, columns, parallel } = column;
                        const active = lanes.map(lane => lane.find(({ first }) => first.details!.startMinute! <= start && start < first.details!.startMinute! + first.details!.durationMinutes));
                        if (!active.some(Boolean)) return [slotCell(column, start, columns)];
                        const occupied = active.map((block, j) => {
                            if (!block) return <td key={d.weekday + "-" + j} />;
                            const e = block.first, info = e.details!;
                            if (row && info.startMinute !== start) return null;
                            const end = info.startMinute! + info.durationMinutes;
                            return <BookedCell key={e.id} block={block} rowSpan={starts.slice(row).filter(t => t < end).length}
                                groups={groups} selected={hasSelection ? members : []} version={workloadVersion} onOpen={trigger => {
                                    dialogTrigger.current = trigger;
                                    setError(""); setOpened({ block, index: 0 });
                                }} />;
                        });
                        return parallel ? [...occupied, slotCell(column, start)] : occupied;
                    })}</tr>)}</tbody><tfoot><tr><th>{timeLabel(teachingDayEnd)}</th><td colSpan={layout.reduce((sum, l) => sum + l.columns, 0)}>Конец учебного дня</td></tr></tfoot></table></div>}
        {preview && canPlace && <PlacementPreview title={blocker ? "Время недоступно" : "Поставить занятие в сетку"}
            busy={busy} onClose={close} onCloseAutoFocus={restoreFocus} canApply={selectedDates.length > 0 && canAssignHall} onApply={slot && !blocker ? apply : undefined}>
            <div><h3>{title}</h3><p className="stage-placement-muted">{audiences.map(audienceName).join(", ")}</p></div>
            <dl className="stage-placement-meta">
                <div><dt>Вид занятия</dt><dd>{eventTypes[item.type]}</dd></div>
                <div><dt>Повтор</dt><dd>{weekName(rhythm)}</dd></div>
                {!partial && previewDates.length > 0 && <div><dt>Даты</dt><dd>{previewDates.map(placementDateLabel).join(" · ")}</dd></div>}
                <div><dt>День и время</dt><dd>{weekdays[preview.weekday]}, {timeLabel(preview.start)}–{timeLabel(preview.start + item.durationMinutes)}</dd></div>
                <div><dt>Кафедра</dt><dd>{departmentName}</dd></div>
                {expectedAttendance > 0 && <div><dt>Число участников</dt><dd>{expectedAttendance}</dd></div>}
            </dl>
            {partial && slot && (!blocker || Object.keys(slot.dateBlockers).length > 0) && <fieldset className="grid gap-1">
                <legend>Даты занятий</legend>
                <p className="stage-placement-muted">Свободных дат: {slot.availableCount} из {previewDates.length}. По остатку нагрузки можно выбрать до {limit}.
                    {selectedDates.length === limit && slot.availableCount > limit && " Чтобы выбрать другую дату, сначала снимите одну отметку."}</p>
                {previewDates.map(date => {
                    const reason = slot.dateBlockers[date];
                    const checked = selectedDates.includes(date) && !blocker;
                    return <label key={date} className="flex min-h-8 items-start gap-2 rounded-md px-2 py-1.5 has-[:enabled]:cursor-pointer has-[:enabled]:hover:bg-muted">
                        <Checkbox className="mt-0.5" checked={checked} disabled={busy || !!reason || (!checked && selectedDates.length >= limit)}
                            onCheckedChange={next => toggleDate(date, next === true)} />
                        <span>{placementDateLabel(date)}{reason && ` · ${reason}`}</span></label>;
                })}
            </fieldset>}
            {previewData?.error ? <CommonError title="Не удалось проверить даты" description={previewData.error} onRetry={reloadWorkload} /> :
                blocker ? <p role="alert">{blocker.replace(/^\d{4}-\d{2}-\d{2}(?= · )/, placementDateLabel)}</p> :
                !slot ? <p role="status" className="stage-placement-muted">Проверяем даты…</p> : <>
                {offerLectureHall && <LectureHallPicker halls={halls} error={hallQuery?.error} roomId={roomId}
                    unavailable={!canAssignHall} busy={busy} onSelect={selectHall} onRetry={reloadWorkload} />}
                <div className="stage-gaps-scroll" role="region" aria-label="Окна между соседними парами" tabIndex={0}>
                <table className="stage-placement-gaps"><caption>Окна между соседними парами</caption>
                    <thead><tr><th scope="col">Недели / дата</th><th scope="col">Группа</th><th scope="col">До пары</th><th scope="col">После пары</th></tr></thead>
                    <tbody>{placementGapRows(slot.gaps.filter(gap => selectedDates.includes(gap.date)), termStart).map(({ label, gap }) => <tr key={JSON.stringify([gap.audience, label])}>
                        <td>{label}</td><td>{gap.audience}</td><td>{gap.before === undefined ? "—" : windowLength(gap.before)}</td>
                        <td>{gap.after === undefined ? "—" : windowLength(gap.after)}</td>
                    </tr>)}</tbody>
                </table></div>
                <dl className="stage-placement-meta"><div><dt>Часы серии</dt><dd>{selectedDates.length} × {item.hoursPerClass} = {selectedDates.length * item.hoursPerClass} ак. ч.</dd></div></dl>
                <p aria-live="polite">В реестре останется {hoursLeft} ак. ч.
                    {hoursLeft >= item.hoursPerClass && " Можно продолжить размещение в другое время."}
                    {hoursLeft > 0 && hoursLeft < item.hoursPerClass && " Этого меньше, чем нужно на одно занятие."}</p>
            </>}
            {error && <p role="alert">{error}</p>}
        </PlacementPreview>}
        {opened && detail && <Dialog open onOpenChange={open => { if (!open) close(); }}><DialogContent data-schedula className="max-h-[90dvh] overflow-y-auto" aria-describedby={undefined}
            onCloseAutoFocus={restoreFocus}>
            <DialogHeader><DialogTitle>{removal ? removal.event.seriesId ? "Снять серию с сетки?" : "Снять занятие с сетки?" : detail[0].subject?.name}</DialogTitle></DialogHeader>
            {removal ? <form className="grid gap-3" onSubmit={event => { event.preventDefault(); void apply(); }}>
                <p>{removal.event.subject?.name} · {eventTime(removal.event)} · {seriesDates(detail)}</p>
                <p>{removal.event.details!.audiences.map(audienceName).join(", ")}</p>
                {removal.event.seriesId && <p>Будут сняты все занятия серии вместе с назначениями, включая даты за пределами выбранного периода.</p>}
                {removalWarning && <p role="alert" className="text-sm text-destructive">{removalWarning}</p>}
                {cancelling && <label className="grid gap-1 text-sm">{removal.event.seriesId ? "Причина отмены опубликованных занятий серии" : "Причина отмены опубликованного занятия"}
                    <Textarea required value={reason} disabled={busy} onChange={event => setReason(event.target.value)} />
                </label>}
                {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
                <div className="flex flex-wrap justify-end gap-2">
                    <Button type="button" variant="outline" disabled={busy} onClick={clearRemoval}>Назад</Button>
                    <Button type="submit" variant="destructive" disabled={busy || (cancelling && !reason.trim())}>
                        Подтвердить снятие
                    </Button>
                </div>
            </form> : <>
                {opened.block.series.length > 1 && <label className="grid gap-1 text-sm">Серия или отдельное занятие
                    <select className="h-9 min-w-0 rounded-md border bg-background px-2" value={opened.index}
                        onChange={e => setOpened({ block: opened.block, index: Number(e.target.value) })}>
                        {opened.block.series.map((series, index) => <option key={series[0].id} value={index}>
                            {seriesDates(series)} · {weekName(series[0].recurrence) ?? "Разовое"}
                        </option>)}
                    </select>
                </label>}
                <p>{eventTime(detail[0])} · {detail[0].details!.audiences.map(audienceName).join(", ")} · {weekName(detail[0].recurrence) ?? "Разовое занятие"}</p>
                <ul className="grid gap-2">
                    {detail.map(event => <li key={event.id}>{dateLabel(event.details!.date)}
                        {event.lectureHallAssigned ? ` · ${roomLabel(event.room) || "Лекционный зал"} · зал закреплён отделом расписания`
                            : event.room && ` · ${roomLabel(event.room)}`}
                    </li>)}
                </ul>
                {!detail[0].cycleId && <div className="flex flex-wrap gap-2">
                    {(detail[0].status === EventStatus.DRAFT || canPublish && detail[0].status === EventStatus.PUBLISHED) &&
                        <Button size="sm" variant="outline" onClick={() => setRemoval({ event: detail[0], requiresReason: detail[0].status === EventStatus.PUBLISHED })}>
                            {detail[0].seriesId ? "Снять серию с сетки" : "Снять с сетки"}
                        </Button>}
                    {detail[0].status === EventStatus.DRAFT && detail[0].departmentId > 0 && openDepartment && allowed.includes(detail[0].departmentId) &&
                        <Button size="sm" variant="outline" onClick={() => openDepartment(detail[0])}>Открыть на кафедре</Button>}
                </div>}
                <Link to={{ pathname: ROUTE.SCHEDULA, search: new URLSearchParams({ from: detail[0].details!.date, to: detail[0].details!.date, view: "all" }).toString(), hash: new URLSearchParams({ event: detail[0].id }).toString() }}>Открыть в календаре</Link>
            </>}
        </DialogContent></Dialog>}
    </section>;
}

function LectureHallPicker({ halls, error, roomId, unavailable, busy, onSelect, onRetry }: {
    halls?: LectureHallsFetchResponse; error?: string; roomId: string; unavailable: boolean; busy: boolean;
    onSelect: (id: string) => void; onRetry: () => void;
}) {
    const recommended = halls?.options.find(option => option.room?.id === halls.recommendedRoomId)?.room;
    return <RadioGroup className="stage-resource-options min-w-0" disabled={busy} value={roomId} onValueChange={onSelect} aria-label="Лекционный зал">
        <h3>Лекционный зал</h3>
        <label className="stage-option"><RadioGroupItem value="" />
            <span><strong>Оставить без аудитории</strong><small>Кафедра назначит аудиторию из своих.</small></span></label>
        {error ? <CommonError title="Не удалось проверить лекционные залы" description={error} onRetry={onRetry} /> :
            !halls ? <p role="status" className="stage-placement-muted">Проверяем лекционные залы…</p> : <>
                {recommended && <Button type="button" className="mb-1 h-auto min-h-8 justify-self-start whitespace-normal py-1 text-left" variant="outline" size="sm"
                    disabled={busy} onClick={() => onSelect(recommended.id)}>Автовыбор · {recommended.name}</Button>}
                {!halls.options.length && <p className="stage-placement-muted">Нет лекционных залов для выбора.</p>}
                {halls.options.map(({ room, dates }) => {
                    if (!room) return null;
                    const blocked = dates.some(date => date.blockers.length);
                    const warning = dates.some(date => date.warnings.length);
                    const tone = blocked ? "red" : warning ? "yellow" : "green";
                    return <label key={room.id} className={"stage-option signal " + tone}>
                        <RadioGroupItem value={room.id} disabled={blocked} />
                        <span><strong>{roomLabel(room)}</strong><small>{roomCapacityLabel(room.capacity)}</small>
                            <small>{blocked ? "Недоступен" : warning ? "Свободен с предупреждением" : "Свободен"}</small>
                            {dates.map(({ date, blockers, warnings }) => !!(blockers.length || warnings.length) && <small key={date}>
                                {placementDateLabel(date)} · {[...blockers, ...warnings].join(". ")}</small>)}</span>
                    </label>;
                })}
                {roomId && unavailable && <p role="alert">Выбранный зал недоступен. Выберите другой или оставьте лекцию без аудитории.</p>}
            </>}
    </RadioGroup>;
}

function PlacementPreview({ title, children, busy, canApply, onClose, onCloseAutoFocus, onApply }: {
    title: string; children: React.ReactNode; busy: boolean; canApply: boolean; onClose: () => void; onCloseAutoFocus: (event: globalThis.Event) => void; onApply?: () => void;
}) {
    return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
        <DialogPortal>
            <DialogOverlay className="stage-placement-overlay" />
            <DialogPrimitive.Content data-schedula className="stage-placement-dialog" aria-describedby={undefined} onCloseAutoFocus={onCloseAutoFocus}>
                <div className="stage-placement-head">
                    <DialogTitle>{title}</DialogTitle>
                    <DialogClose type="button" className="stage-placement-button stage-placement-close" aria-label="Закрыть" title="Закрыть" disabled={busy}>
                        <XIcon aria-hidden strokeWidth={1.7} />
                    </DialogClose>
                </div>
                <div className="stage-placement-body">
                    {children}
                    <div className="stage-placement-actions">
                        <DialogClose type="button" className="stage-placement-button" disabled={busy}>Закрыть</DialogClose>
                        {onApply && <button type="button" className="stage-placement-button stage-placement-primary" disabled={busy || !canApply} onClick={onApply}>Поставить в сетку</button>}
                    </div>
                </div>
            </DialogPrimitive.Content>
        </DialogPortal>
    </Dialog>;
}
