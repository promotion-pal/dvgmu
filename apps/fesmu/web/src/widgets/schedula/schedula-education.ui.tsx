import { useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronDownIcon, Grid2X2Icon, Grid3X3Icon, MinusIcon, PlusIcon, XIcon } from "lucide-react";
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
import { Dialog, DialogClose, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { Textarea } from "@/shared/ui/textarea";
import { RadioGroup, RadioGroupItem } from "./schedula-radio-group.ui";
import { SchedulaDateField } from "./schedula-date-field.ui";
import { WorkloadRemainingFilter } from "./schedula-workload-status.ui";
import { schedulaClient } from "./schedula.api";
import { useSchedulaWorkload } from "./schedula.fn";
import { usePlannerQuery } from "./schedula-planner.fn";
import { audienceName, changePlannerPeriod, departments, eventTime, plannerPeriod, plannerSemesters, placementDateLabel, placementGapRows, readRhythm, removalAssignmentWarning, roomCapacityLabel, weekdays, weekName, weeks, weekMatches, windowLength } from "./schedula-planner.utils";
import { addDays, dateLabel, eventRoomsLabel, eventTypes, readTime, roomLabel, scheduleDate, timeLabel, today, workloadDragType, workloadSearch } from "./schedula.utils";
import { SchedulaLecture } from "./schedula-lecture.ui";
import { selectedLectureRows, workloadRemaining } from "./schedula-lecture.utils";
import { customPlacementStart, selectedPlacementDates, shouldRefreshPlacement } from "./schedula-placement.utils";
import { SchedulaHallIssues } from "./schedula-issues.ui";
import { SchedulaRemote } from "./schedula-remote.ui";
import { SchedulaUnassigned } from "./schedula-unassigned.ui";
import { educationTypeOptions, lectureHallSelection, seriesDates, workloadTypeFilter, type EducationBlock } from "./schedula-education-blocks.utils";
import { isCycleType } from "./schedula-cycles.utils";
import { EducationGrid, type FlowBoard } from "./schedula-education-grid.ui";
import { educationFlows, educationPeriod, inFlow, subjectColor, visibleFlows, type EducationFlow } from "./schedula-education-grid.utils";

async function educationSchedule({ termId, dateFrom, dateTo, groups }: {
    termId: string; dateFrom: string; dateTo: string; groups: string[];
}, options: { signal: AbortSignal }) {
    const events: Event[] = [];
    const audiences = groups.map(group => ({ group }));
    for (let from = dateFrom; from <= dateTo; from = addDays(from, 28)) {
        const end = addDays(from, 27);
        const result = await schedulaClient.scheduleFetch({
            includeDrafts: true, transfersInRange: true, filter: { dateFrom: from, dateTo: end < dateTo ? end : dateTo, audiences },
        }, options);
        for (const e of result.events) {
            const d = e.details;
            if (d?.termId === termId && d.startMinute !== undefined && !isCycleType(d.type) &&
                (e.status === EventStatus.DRAFT || e.status === EventStatus.PUBLISHED)) events.push(e);
        }
    }
    return events;
}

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
    const [type, setType] = useState<string>();
    const [subject, setSubject] = useState("");
    const [collapsed, setCollapsed] = useState("");
    const groupsId = useId();
    const gridHeading = useRef<HTMLHeadingElement>(null);
    const overview = params.get("board") === "all";
    const [fit, setFit] = useState(false);
    const [scale, setScale] = useState(100);
    const [groupFilter, setGroupFilter] = useState("");
    const [drop, setDrop] = useState<Drop>();
    const subjects = new Map(catalog?.data?.catalog?.subjects.map(s => [s.id, s]));
    const label = (item: WorkloadItem) => subjects.get(item.subjectId)?.name ?? item.subjectId;
    const departmentFor = (item: WorkloadItem) => item.departmentId || subjects.get(item.subjectId)?.departmentId || 0;
    const workloadKey = (item: WorkloadItem) => item.type === EventType.LECTURE ? JSON.stringify([item.subjectId, departmentFor(item), item.semester]) : item.id;
    const items = workload(state?.items ?? []).filter(i => !isCycleType(i.type));
    const flows = educationFlows(items);
    const faculties = [...new Set(flows.map(f => f.faculty))].map(value => ({ value, label: value }));
    const faculty = faculties.find(f => f.value === params.get("gridFaculty"))?.value;
    const byFaculty = faculty ? flows.filter(f => f.faculty === faculty) : flows;
    const courses = [...new Set(byFaculty.map(f => String(f.course)))].map(value => ({ value, label: value + " курс" }));
    const course = courses.find(c => c.value === params.get("gridCourse"))?.value;
    const available = course ? byFaculty.filter(f => String(f.course) === course) : byFaculty;
    const flow = overview ? undefined : available.find(f => f.id === params.get("gridFlow"));
    const scope = flow ? [flow] : available;
    const groups = [...new Set(scope.flatMap(f => f.groups))].map(value => ({ value, label: value }));
    const groupRows = scope === flows && !groupFilter ? items : items.filter(item =>
        item.audiences.some(a => (overview || !groupFilter || a.group === groupFilter) && scope.some(f => inFlow(f, a))));
    const { options: workloadTypes, rows: typeRows } = workloadTypeFilter(groupRows, overview ? undefined : type);
    const remainingOnly = !overview && params.get("remainingOnly") === "1";
    const rows = typeRows.filter(i => (overview || !subject || i.subjectId === subject) && (!remainingOnly || workloadRemaining(i) > 0));
    const palette = new Map<string, WorkloadItem>();
    for (const row of rows) {
        const key = workloadKey(row);
        if (!palette.has(key)) palette.set(key, row);
    }
    const requestedId = params.get("workloadItem");
    const requested = items.find(i => i.id === requestedId);
    const requestedKey = requested && workloadKey(requested);
    const matching = requestedKey === undefined ? undefined : palette.get(requestedKey);
    const selectedStream = requested?.type === EventType.LECTURE && matching
        ? selectedLectureRows(items.filter(i => workloadKey(i) === requestedKey), requested, params.get("stream")) : [];
    const stream = remainingOnly ? selectedStream.filter(i => workloadRemaining(i) > 0) : selectedStream;
    const selected = stream[0] ?? (requested && rows.includes(requested) ? requested : matching ?? rows[0]);
    const selectedKey = selected && workloadKey(selected);
    const lecture = selected?.type === EventType.LECTURE;
    const choices = lecture ? rows.filter(i => workloadKey(i) === selectedKey) : [];
    const selectedRows = !selected ? [] : lecture ? stream : [selected];
    const gridItem = selectedRows[0] ?? selected;
    const members = selectedRows.length ? selectedRows : gridItem ? [gridItem] : [];
    const shown = overview ? scope : visibleFlows(scope, members, !!faculty && !!course && !flow);
    const schedule = usePlannerQuery(educationSchedule, term && !loading && flows.length ? {
        termId: term.id, dateFrom: items.reduce((min, row) => row.dateFrom < min ? row.dateFrom : min, items[0].dateFrom),
        dateTo: items.reduce((max, row) => row.dateTo > max ? row.dateTo : max, items[0].dateTo),
        groups: flows.flatMap(f => f.groups),
    } : undefined, workloadVersion);
    const boardEvents = schedule?.version === workloadVersion ? schedule.data ?? [] : [];
    const inPeriod = educationPeriod(items, shown);
    const overviewTypes = overview ? educationTypeOptions(new Set(boardEvents
        .filter(e => e.details!.audiences.some(a => inPeriod(a, e))).map(e => e.details!.type))) : [];
    const overviewType = overviewTypes.find(t => t.value === params.get("gridType"))?.value;
    const filter = (values: Record<string, string>) => {
        setType(undefined); setSubject(""); setGroupFilter(""); setDrop(undefined);
        update({ gridType: "", gridFlow: "", ...values });
    };
    const openFlow = (f: EducationFlow) => filter({ gridFaculty: f.faculty, gridCourse: String(f.course), gridFlow: f.id, board: "" });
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
        setType(undefined); setSubject(""); setGroupFilter(""); setDrop(undefined);
        update({ ...changePlannerPeriod(id, value), gridFaculty: "", gridCourse: "", gridFlow: "", gridType: "" });
    };
    const onDrop = (id: string, targets: string[], weekday: number, start: number) => {
        const row = rows.find(i => i.id === id);
        if (row && row.type !== EventType.LECTURE && row.audiences.some(a => targets.includes(a.group))) {
            setDrop({ id, weekday, start, token: crypto.randomUUID() });
            select(row);
        }
    };
    return <>
        <div className="stage-heading"><div><small>{term?.name}</small><h1>Сетка занятий групп</h1>
            <p>{overview ? "Нажмите на заголовок потока, чтобы открыть его шахматку." : "Выберите нагрузку и поставьте занятие на свободное время группы."}</p></div>
            <div className="flex min-w-0 flex-wrap gap-2">
                {canEditCatalog && <Button asChild variant="outline">
                    <Link to={{ pathname: ROUTE.SCHEDULA_TERMS, search: workloadSearch("", term?.id) }}>Учебные годы и праздники</Link>
                </Button>}
                <SchedulaRemote initialDate={params.get("from") ?? today()} canPublish={canPublish} onSaved={reload} />
                {canPublish && term && <SchedulaUnassigned key={term.id + "/" + semester} termId={term.id} termName={term.name} semester={semester} />}
            </div></div>
        {catalog?.error || state?.error ? <CommonServiceError service="schedula" hint={catalog?.error ?? state?.error}
            onRetry={catalog?.error ? () => setVersion(v => v + 1) : reload} /> :
            !catalog?.data ? <p role="status">Загружаем справочники…</p> : !term ? <p>Нет настроенных учебных годов.</p> :
            <>
            <div className="stage-flow-tools portal-filters">
                <CommonFilterSelect compact searchable label="Учебный год" value={term.id} options={terms.map(t => ({ value: t.id, label: t.name }))} onChange={selectTerm} />
                {semester > 0 && <CommonFilterSelect compact searchable label="Семестр" value={String(semester)} options={plannerSemesters}
                    onChange={value => selectTerm(term.id, value)} />}
                <CommonFilterSelect compact searchable label="Факультет" value={faculty} allLabel="Все факультеты"
                    options={faculties} onChange={value => filter({ gridFaculty: value ?? "", gridCourse: "" })} />
                <CommonFilterSelect compact searchable label="Курс" value={course} allLabel="Все курсы"
                    options={courses} onChange={value => filter({ gridCourse: value ?? "" })} />
                {overview ? <CommonFilterSelect compact searchable label="Вид занятия" value={overviewType} allLabel="Все виды занятий"
                    options={overviewTypes} onChange={value => update({ gridType: value ?? "" })} /> :
                    <CommonFilterSelect compact searchable label="Поток" value={flow?.id}
                    allLabel={faculty && course && available.length === 2 ? "Оба потока" : "Все потоки"}
                    options={available.map(f => ({ value: f.id, label: [!faculty && f.faculty, !course && f.course + " курс", f.number + " поток"].filter(Boolean).join(" · ") }))}
                    onChange={value => filter({ gridFlow: value ?? "" })} />}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
                <nav className="flex max-w-full flex-wrap gap-1 rounded-control bg-muted p-1" aria-label="Вид шахматки">
                    <Button className="dark:aria-[current=true]:border-brand" variant={overview ? "ghost" : "default"} aria-current={!overview} onClick={() => update({ board: "" })}><Grid2X2Icon />Поток</Button>
                    <Button className="dark:aria-[current=true]:border-brand" variant={overview ? "default" : "ghost"} aria-current={overview} onClick={() => { setDrop(undefined); update({ board: "all" }); }}><Grid3X3Icon />Общая сетка</Button>
                </nav>
                <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Масштаб сетки">
                    {overview && <Button className="dark:aria-pressed:border-brand" variant={fit ? "default" : "outline"} aria-pressed={fit} onClick={() => setFit(!fit)}>Вместить</Button>}
                    <div className="flex max-w-full flex-wrap items-center rounded-control bg-muted">
                        <Button size="icon" variant="ghost" aria-label="Уменьшить" disabled={scale <= 60 || overview && fit} onClick={() => setScale(scale - 10)}><MinusIcon /></Button>
                        <Button variant="ghost" className="px-2 tabular-nums" onClick={() => { setFit(false); setScale(100); }} title="Исходный масштаб">
                            {overview && fit ? "Авто" : scale + "%"}<span className="sr-only"> · Исходный масштаб</span>
                        </Button>
                        <Button size="icon" variant="ghost" aria-label="Увеличить" disabled={scale >= 140 || overview && fit} onClick={() => setScale(scale + 10)}><PlusIcon /></Button>
                    </div>
                </div>
            </div>
            {schedule?.error && <CommonError title="Не удалось загрузить занятия потока" description={schedule.error} onRetry={reload} />}
            <div className={overview ? "min-w-0" : "stage-layout"}>{!overview && <aside className="stage-panel">
                <h2>Нагрузка семестра <span className="text-muted-foreground">{palette.size}</span></h2>
                <div className="portal-filters mt-2 grid gap-2">
                    <CommonFilterSelect compact searchable label="Группа" value={groupFilter || undefined} allLabel="Все группы"
                        options={groups}
                        onChange={value => { setGroupFilter(value ?? ""); setType(undefined); setSubject(""); }} />
                    <CommonFilterSelect compact searchable label="Вид занятия" value={type} allLabel="Все виды занятий"
                        options={workloadTypes} onChange={value => { setType(value); setSubject(""); }} />
                    <CommonFilterSelect compact searchable label="Дисциплина" value={subject || undefined} allLabel="Все дисциплины"
                        options={[...new Map(typeRows.map(i => [i.subjectId, { value: i.subjectId, label: label(i) }])).values()].sort((a, b) => a.label.localeCompare(b.label, "ru"))}
                        onChange={value => setSubject(value ?? "")} />
                    <WorkloadRemainingFilter checked={remainingOnly} onChange={checked => update({ remainingOnly: checked ? "1" : "" })} />
                </div>
                <div className="stage-palette">{Array.from(palette, ([key, i]) => {
                    const active = selectedKey === key;
                    const isLecture = i.type === EventType.LECTURE;
                    const expanded = isLecture && active && collapsed !== key;
                    const dragItem = active && gridItem ? gridItem : i;
                    return <div key={key}><button type="button" className="stage-choice stage-flow-choice w-full" style={subjectColor(i.subjectId)} aria-pressed={active}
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
            </aside>}{gridItem && selected ? <GroupGrid key={[overview, semester, gridItem.id, selectedRows.map(i => i.id).join(","), drop?.token].join("/")} gridHeading={gridHeading}
                board={{ flows: shown, overview, scale: overview && fit ? 0 : scale, openFlow, inPeriod, events: overviewType
                    ? boardEvents.filter(e => e.details?.type === Number(overviewType)) : boardEvents }} loadingBoard={schedule?.version !== workloadVersion}
                item={gridItem} members={members} hasSelection={!!selectedRows.length} lower={lower} upper={upper} date={startDate} selectedDate={date} termStart={term.dateFrom}
                title={label(gridItem)} params={params} update={update} department={departmentFor(gridItem)}
                drop={!overview && drop?.id === gridItem.id ? drop : undefined} onDrop={onDrop}
                loadingWorkload={loading} workloadVersion={workloadVersion} reloadWorkload={reload} canPublish={canPublish}
                onSaved={() => {
                    if (!overview && selected !== requested) update({ workload: selected.termId, workloadItem: selected.id, stream: "" });
                    setDrop(undefined); reload();
                }} openDepartment={openDepartment && (event => openDepartment(event, semester))} allowed={allowed} /> :
                <p role="status">{state ? "Нет позиций нагрузки по выбранным условиям." : "Загружаем нагрузку…"}</p>}</div></>}
    </>;
}

function GroupGrid({ board, loadingBoard, item, members, hasSelection, lower, upper, date, selectedDate, termStart, title, department, drop, onDrop, onSaved, openDepartment, allowed, params, update, loadingWorkload, workloadVersion, reloadWorkload, canPublish, gridHeading }: {
    board: FlowBoard; loadingBoard: boolean;
    params: URLSearchParams; update: Props["update"];
    allowed: number[];
    gridHeading: React.RefObject<HTMLHeadingElement | null>;
    item: WorkloadItem; members: WorkloadItem[]; hasSelection: boolean; lower: string; upper: string; date: string; selectedDate: string; termStart: string;
    title: string; department: number;
    loadingWorkload: boolean; workloadVersion: number; reloadWorkload: () => void; canPublish: boolean;
    drop?: Drop; onDrop: (id: string, targets: string[], weekday: number, start: number) => void; onSaved: () => void; openDepartment?: (event: Event) => void;
}) {
    const audiences = members.flatMap(i => i.audiences);
    const groups = [...new Set(audiences.map(a => a.group))];
    const group = groups.length === 1 ? groups[0] : undefined;
    const [attendance, setAttendance] = useState("");
    const expectedAttendance = Number(attendance);
    const validAttendance = attendance === "" || (/^\d+$/.test(attendance) && expectedAttendance >= 1 && expectedAttendance <= 2147483647);
    const gridAvailable = !board.overview && !!department && date <= upper && validAttendance;
    const canPlace = gridAvailable && hasSelection;
    const rhythm = readRhythm(params.get("weeks"));
    const [custom, setCustom] = useState("");
    const { min: earliestStart, max: latestStart, start: customStart } = customPlacementStart(custom ? readTime(custom) : undefined, item.durationMinutes);
    const invalidStart = !!custom && customStart === undefined;
    const startErrorId = useId();
    const attendanceErrorId = useId();
    const [preview, setPreview] = useState<{ weekday: number; start: number; id: string; dates?: string[]; roomId?: string } | undefined>(canPlace && drop ? { weekday: drop.weekday, start: drop.start, id: drop.token } : undefined);
    const [opened, setOpened] = useState<{ block: EducationBlock; index: number }>();
    const detail = opened?.block.series[opened.index];
    const [assignment, setAssignment] = useState<{ ids?: string[]; roomId: string }>();
    const selection = detail && lectureHallSelection(detail, assignment?.ids);
    const membersForHall = assignment && selection?.members;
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
    const gridQuery = usePlannerQuery(schedulaClient.groupWeekFetch, !loadingWorkload && gridAvailable ? {
        day, group, allowPartial: true, customStart,
    } : undefined, workloadVersion);
    const grid = gridQuery?.version === workloadVersion ? gridQuery : undefined;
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
    const days = !loadingWorkload ? grid?.data?.days ?? [] : [];
    const previewDates = previewDay?.dates ?? days.find(d => d.weekday === preview?.weekday)?.dates ?? [];
    const partial = previewResult?.remainingHours !== undefined;
    const limit = Math.max(0, Math.floor(remaining / item.hoursPerClass));
    const selectedDates = selectedPlacementDates(previewDates, slot?.dateBlockers ?? {}, limit, preview?.dates);
    const offerLectureHall = item.type === EventType.LECTURE && !!slot && !blocker && selectedDates.length > 0;
    const hallQuery = usePlannerQuery(schedulaClient.lectureHallsFetch, membersForHall?.length ? { members: membersForHall } :
        offerLectureHall && preview && previewInput ? {
            day: previewInput, startMinute: preview.start, selectedDates,
        } : undefined, workloadVersion);
    const halls = hallQuery?.version === workloadVersion ? hallQuery.data : undefined;
    const roomId = assignment?.roomId ?? preview?.roomId ?? "";
    const canAssignHall = !roomId ? !assignment : !!halls?.options.some(option => option.room?.id === roomId && !option.dates.some(d => d.blockers.length));
    const hoursLeft = remaining - selectedDates.length * item.hoursPerClass;
    const toggleDate = (date: string, checked: boolean) => {
        if (!preview) return;
        setError("");
        setPreview({ ...preview, id: crypto.randomUUID(), dates: checked ? [...selectedDates, date] : selectedDates.filter(d => d !== date) });
    };
    const selectHall = (id: string) => {
        if (id === roomId) return;
        setError("");
        if (assignment) setAssignment({ ...assignment, roomId: id });
        else if (preview) setPreview({ ...preview, id: crypto.randomUUID(), roomId: id });
    };
    const show = (weekday: number, start: number, trigger: HTMLButtonElement | null) => {
        dialogTrigger.current = trigger;
        setError(""); setPreview({ weekday, start, id: crypto.randomUUID() });
    };
    const clearRemoval = () => { setRemoval(undefined); setReason(""); setError(""); };
    const clearDialog = () => { setPreview(undefined); setOpened(undefined); setAssignment(undefined); clearRemoval(); };
    const close = () => { if (!busy) clearDialog(); };
    const apply = async () => {
        if (busy || (cancelling && !reason.trim()) || !canAssignHall || (assignment && !membersForHall?.length)) return;
        setBusy(true); setError("");
        try {
            if (preview && previewDay && previewInput) {
                await schedulaClient.workloadPlace({ day: { ...previewInput, department: department ? teachingDepartmentLabel(department) : undefined },
                    startMinute: preview.start, requestId: preview.id, selectedDates, roomId });
                toast.success("Пара передана кафедре");
            } else if (membersForHall) {
                await schedulaClient.lectureHallAssign({ members: membersForHall, roomId });
                toast.success("Лекционный зал закреплён");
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
    const visibleEvents = board.overview || !selectedDate && rhythm === weeks[0].value ? board.events :
        board.events.filter(e => (!selectedDate || e.details!.date >= selectedDate) && weekMatches(e.details!.date, termStart, rhythm));
    return <section className="stage-panel stage-grid" aria-busy={loadingBoard || loadingWorkload}>{!board.overview && <><h2 ref={gridHeading} tabIndex={-1}>{title}</h2><p>{eventTypes[item.type]}{hasSelection && ` · ${audiences.map(audienceName).join(", ")}`} · {item.hoursPerClass} ак. ч. · {item.durationMinutes} мин</p>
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
                aria-invalid={!validAttendance} aria-describedby={!validAttendance ? attendanceErrorId : undefined} onChange={e => setAttendance(e.target.value)} /></label>
            <SchedulaDateField label="С даты" value={selectedDate} min={lower} max={upper} clearable onChange={seriesFrom => update({ seriesFrom })} />
        </div>
        {invalidStart && <p id={startErrorId} role="alert">Для занятия длительностью {item.durationMinutes} мин выберите начало с {timeLabel(earliestStart)} до {timeLabel(latestStart)}.</p>}
        {!validAttendance && <p id={attendanceErrorId} role="alert">Введите целое число от 1 до 2 147 483 647 или очистите поле для автоматического расчёта.</p>}
        <div className="stage-legend"><strong>{group ? `Простой группы ${group}` : "Простой выбранных групп"}</strong><span className="signal green">Минимум окон</span><span className="signal yellow">Больше окон</span><span className="signal red">Недоступно</span>
            {hasSelection && <span className="signal purple">Выбранная нагрузка уже в расписании</span>}</div>
        {!department ? <p role="status">Закрепите дисциплину за кафедрой в справочнике, чтобы поставить занятие.</p> :
            date > upper ? <p role="status">С выбранной даты занятий по этой нагрузке нет.</p> :
            validAttendance && (grid?.error ? <CommonError title="Не удалось рассчитать сетку" description={grid.error} onRetry={reloadWorkload} /> : !grid?.data && <p role="status">Рассчитываем сетку…</p>)}</>}
        {loadingBoard && <p role="status">Загружаем занятия потока…</p>}
        <EducationGrid {...board} events={visibleEvents} days={days} selected={canPlace ? members : []} remaining={gridRemaining}
            version={workloadVersion} customStart={customStart} onPlace={show}
            onOpen={(block, trigger) => {
                dialogTrigger.current = trigger;
                setError(""); setOpened({ block, index: 0 });
            }} onDrop={(id, targets, weekday, start) => {
                if (id === item.id && canPlace && targets.some(g => groups.includes(g))) show(weekday, start, null);
                else onDrop(id, targets, weekday, start);
            }} />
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
                    return <label key={date} className="flex min-h-11 items-start gap-2 rounded-md px-2 py-2 has-[:enabled]:cursor-pointer">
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
            </form> : assignment && selection ? <form className="grid min-w-0 gap-3" onSubmit={event => { event.preventDefault(); void apply(); }}>
                <p>{eventTime(detail[0])} · {detail[0].details!.audiences.map(audienceName).join(", ")}</p>
                <fieldset className="grid gap-1">
                    <legend className="font-medium">Даты лекции в сетке</legend>
                    {detail.length > 1 && <div className="flex flex-wrap items-center justify-between gap-2">
                        <span>Отмечено {selection.members.length} из {detail.length}</span>
                        <Button type="button" size="sm" variant="outline" disabled={busy || !selection.members.length}
                            onClick={() => { setAssignment({ ids: [], roomId: "" }); setError(""); }}>Снять выбор</Button>
                    </div>}
                    {detail.map(event => <label key={event.id} className="flex min-h-11 items-start gap-2 rounded-md px-2 py-2">
                        <Checkbox className="mt-0.5" disabled={busy} checked={selection.members.some(m => m.id === event.id)}
                            onCheckedChange={checked => {
                                const ids = selection.members.map(m => m.id);
                                setAssignment({ ids: checked ? [...ids, event.id] : ids.filter(id => id !== event.id), roomId: "" });
                                setError("");
                            }} />
                        <span>{dateLabel(event.details!.date)} · {eventRoomsLabel(event) || "Без аудитории"}
                            {event.lectureHallAssigned && " · зал закреплён отделом"}</span>
                    </label>)}
                </fieldset>
                {selection.members.length ? <LectureHallPicker required halls={halls} error={hallQuery?.error} roomId={roomId}
                    unavailable={!canAssignHall} busy={busy} onSelect={selectHall} onRetry={() => { clearDialog(); reloadWorkload(); }} /> :
                    <p role="status">Отметьте даты, на которые нужно закрепить зал.</p>}
                {selection.replacesRoom && <p role="alert" className="text-sm text-destructive">На отмеченных датах выбранный зал заменит все ранее назначенные аудитории.</p>}
                {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
                <div className="flex flex-wrap justify-end gap-2">
                    <Button type="button" variant="outline" disabled={busy} onClick={() => { setAssignment(undefined); setError(""); }}>Назад</Button>
                    <Button type="submit" disabled={busy || !canAssignHall}>Закрепить зал</Button>
                </div>
            </form> : <>
                {opened.block.series.length > 1 && <label className="grid gap-1 text-sm">Серия или отдельное занятие
                    <select className="min-w-0 rounded-md border bg-background px-2" value={opened.index}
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
                            : (event.room || !!event.roomAllocations.length) && ` · ${eventRoomsLabel(event)}`}
                    </li>)}
                </ul>
                {!detail[0].cycleId && <div className="flex flex-wrap gap-2">
                    {selection && <Button size="sm" onClick={() => setAssignment({ roomId: "" })}>Закрепить зал</Button>}
                    {(detail[0].status === EventStatus.DRAFT || canPublish && detail[0].status === EventStatus.PUBLISHED) &&
                        <Button variant="outline" onClick={() => setRemoval({ event: detail[0], requiresReason: detail[0].status === EventStatus.PUBLISHED })}>
                            {detail[0].seriesId ? "Снять серию с сетки" : "Снять с сетки"}
                        </Button>}
                    {detail[0].status === EventStatus.DRAFT && detail[0].departmentId > 0 && openDepartment && allowed.includes(detail[0].departmentId) &&
                        <Button variant="outline" onClick={() => openDepartment(detail[0])}>Открыть на кафедре</Button>}
                </div>}
                <Button asChild variant="outline" className="justify-self-start">
                    <Link to={{ pathname: ROUTE.SCHEDULA, search: new URLSearchParams({ from: detail[0].details!.date, to: detail[0].details!.date, view: "all" }).toString(), hash: new URLSearchParams({ event: detail[0].id }).toString() }}>Открыть в календаре</Link>
                </Button>
            </>}
        </DialogContent></Dialog>}
    </section>;
}

function LectureHallPicker({ halls, error, roomId, unavailable, busy, onSelect, onRetry, required }: {
    required?: boolean;
    halls?: LectureHallsFetchResponse; error?: string; roomId: string; unavailable: boolean; busy: boolean;
    onSelect: (id: string) => void; onRetry: () => void;
}) {
    const recommended = halls?.options.find(option => option.room?.id === halls.recommendedRoomId)?.room;
    return <RadioGroup className="stage-resource-options min-w-0" disabled={busy} value={roomId} onValueChange={onSelect} aria-label="Лекционный зал">
        <h3>Лекционный зал</h3>
        {!required && <label className="stage-option"><RadioGroupItem value="" />
            <span><strong>Оставить без аудитории</strong><small>Кафедра назначит аудиторию из своих.</small></span></label>}
        {error ? <CommonError title="Не удалось проверить лекционные залы" description={error} onRetry={onRetry} /> :
            !halls ? <p role="status" className="stage-placement-muted">Проверяем лекционные залы…</p> : <>
                {recommended && <Button type="button" className="mb-1 justify-self-start text-left" variant="outline"
                    disabled={busy} onClick={() => onSelect(recommended.id)}>Автовыбор · {recommended.name}</Button>}
                {!halls.options.length && <p className="stage-placement-muted">Нет лекционных залов для выбора.</p>}
                {halls.options.map(({ room, dates }) => {
                    if (!room) return null;
                    const blocked = dates.some(date => date.blockers.length);
                    return <label key={room.id} className={"stage-option signal " + (blocked ? "red" : "green")}>
                        <RadioGroupItem value={room.id} disabled={blocked} />
                        <span className="min-w-0 flex-1"><strong>{roomLabel(room)}</strong><small>{roomCapacityLabel(room.capacity)}</small>
                            <small>{blocked ? "Недоступен" : "Свободен"}</small>
                            {blocked && <SchedulaHallIssues dates={dates} />}
                        </span>
                    </label>;
                })}
                {roomId && unavailable && <p role="alert">Выбранный зал недоступен. {required ? "Выберите другой зал." : "Выберите другой или оставьте лекцию без аудитории."}</p>}
            </>}
    </RadioGroup>;
}

function PlacementPreview({ title, children, busy, canApply, onClose, onCloseAutoFocus, onApply }: {
    title: string; children: React.ReactNode; busy: boolean; canApply: boolean; onClose: () => void; onCloseAutoFocus: (event: globalThis.Event) => void; onApply?: () => void;
}) {
    return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
        <DialogContent data-schedula showCloseButton={false} aria-describedby={undefined} onCloseAutoFocus={onCloseAutoFocus}
            className="gap-4 sm:max-w-[34rem]">
            <DialogHeader className="flex-row items-center justify-between">
                <DialogTitle>{title}</DialogTitle>
                <DialogClose asChild>
                    <Button type="button" variant="ghost" size="icon" className="shrink-0" aria-label="Закрыть" title="Закрыть" disabled={busy}>
                        <XIcon aria-hidden strokeWidth={1.7} />
                    </Button>
                </DialogClose>
            </DialogHeader>
            {children}
            <DialogFooter>
                <DialogClose asChild><Button type="button" variant="outline" disabled={busy}>Закрыть</Button></DialogClose>
                {onApply && <Button type="button" disabled={busy || !canApply} onClick={onApply}>Поставить в сетку</Button>}
            </DialogFooter>
        </DialogContent>
    </Dialog>;
}
