import { useEffect, useState } from "react";
import { ConnectError } from "@connectrpc/connect";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { toast } from "sonner";
import type { Term } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import type { Cycle, CycleBusyDay, CyclesFetchResponse, WorkloadItem } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { CommonFilterSelect } from "@/widgets/schedula/shared/components/filter";
import { CommonControlState, CommonServiceError } from "@/widgets/schedula/shared/components/state";
import { Checkbox } from "@/widgets/schedula/shared/ui/checkbox";
import { Button } from "@/widgets/schedula/shared/ui/button";
import { Input } from "@/widgets/schedula/shared/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/widgets/schedula/shared/ui/dialog";
import { SchedulaDateField } from "./schedula-date-field.ui";
import { WorkloadRemainingFilter } from "./schedula-workload-status.ui";
import { schedulaClient } from "./schedula.api";
import { usePlannerQuery } from "./schedula-planner.fn";
import { audienceName, changePlannerPeriod, departments, plannerPeriod, plannerSemesters, removalAssignmentWarning, workloadAudienceFilter } from "./schedula-planner.utils";
import { addDays, eventRoomsLabel, eventTime, isSunday, readTime, timeLabel, workloadFacultyFilter } from "./schedula.utils";
import { standardDayStart } from "./schedula-placement.utils";
import { workloadGroups, workloadRemaining } from "./schedula-lecture.utils";
import { availableCycleStarts, availableCycleWorkload, canStartCycle, cycleDateRange, cycleDates, cycleDayLabel, cycleGroupBlocker, cycleHoursLimit, cyclePlanAt, cycleScheduleInput, cycleWorkloadKey, savedCycleDays, type CycleTimingPlan } from "./schedula-cycles.utils";
import { SchedulaCycleDepartment } from "./schedula-cycle-department.ui";

type Update = (values: Record<string, string | string[]>) => void;
const monthLabel = new Intl.DateTimeFormat("ru-RU", { month: "long", year: "numeric", timeZone: "UTC" });
const ref = ({ id, revision }: Pick<WorkloadItem, "id" | "revision">) => ({ id, revision });
const cycleGroupsLabel = (items: WorkloadItem[]) => [...new Set(items.flatMap(item => item.audiences.map(audienceName)))]
    .sort((a, b) => a.localeCompare(b, "ru", { numeric: true })).join(", ");
const cycleCalendarBatchSize = 370;

function cycleCalendarBatches(items: WorkloadItem[]) {
    const batches: { ids: string[]; byGroup: Map<string, string> }[] = [];
    for (const { id, audiences } of items) {
        let batch = batches.find(b => b.ids.length < cycleCalendarBatchSize && audiences.every(a => !b.byGroup.has(a.group)));
        if (!batch) {
            batch = { ids: [], byGroup: new Map() };
            batches.push(batch);
        }
        batch.ids.push(id);
        for (const { group } of audiences) batch.byGroup.set(group, id);
    }
    return batches;
}

async function fetchCycleBusyDays({ termId, batches }: { termId: string; batches: string[][] }, request: { signal: AbortSignal }) {
    return Promise.all(batches.map(async workloadIds => (await schedulaClient.cyclesFetch({ termId, workloadIds }, request)).busyDays));
}

function shiftMonth(month: string, offset: number) {
    const date = new Date(month + "-01T00:00:00Z");
    date.setUTCMonth(date.getUTCMonth() + offset);
    return date.toISOString().slice(0, 7);
}

export function SchedulaCycles({ params, update, departmentId, allowed, canPublish }: {
    params: URLSearchParams; update: Update; departmentId?: number; allowed: number[]; canPublish: boolean;
}) {
    const [version, setVersion] = useState(0);
    const reload = () => setVersion(v => v + 1);
    useEffect(() => {
        const refresh = () => setVersion(v => v + 1);
        window.addEventListener("focus", refresh);
        return () => window.removeEventListener("focus", refresh);
    }, []);
    const meta = usePlannerQuery(schedulaClient.cyclesFetch, { departmentId }, version);
    const terms = meta?.data?.terms ?? [];
    const period = plannerPeriod(terms, params);
    const { term } = period;
    const board = usePlannerQuery(schedulaClient.cyclesFetch, term ? { termId: term.id, departmentId } : undefined, version);
    const selectedId = params.get("cycleWorkload") ?? params.get("workloadItem");
    const selected = departmentId === undefined && selectedId && board?.data?.cycles.find(c => c.workloads.some(item => item.id === selectedId));
    const other = term && selected && !period.includesCycle(selected)
        ? plannerPeriod([term], new URLSearchParams({ semester: String(3 - period.semester) })) : undefined;
    const { semester, workload, includesCycle } = selected && other?.includesCycle(selected) ? other : period;
    useEffect(() => {
        if (semester !== period.semester) update({ semester: String(semester) });
    }, [period.semester, semester, update]);
    const error = meta?.error ?? board?.error;
    return <section className="space-y-4">
        <div className="stage-heading"><div><h1>Циклы</h1>{departmentId !== undefined &&
            <p>{departments.find(d => d.value === departmentId)?.label}</p>}</div>
            <div className="stage-tools portal-filters">
                {terms.length > 0 && <CommonFilterSelect compact searchable label="Учебный год" value={term?.id} options={terms.map(t => ({ value: t.id, label: t.name }))}
                    onChange={id => id && update(changePlannerPeriod(id))} />}
                {term && semester > 0 && <CommonFilterSelect compact searchable label="Семестр" value={String(semester)} options={plannerSemesters}
                    onChange={value => update(changePlannerPeriod(term.id, value))} />}
                {departmentId !== undefined && allowed.length > 1 && <CommonFilterSelect compact searchable label="Кафедра" value={String(departmentId)}
                    options={departments.filter(d => allowed.includes(d.value)).map(d => ({ value: String(d.value), label: d.label }))}
                    onChange={dep => update({ cycleDepartment: dep ?? "", cycle: "" })} />}
            </div>
        </div>
        <CommonControlState isLoading={!error && (!meta?.data || !!term && !board?.data)} isError={!!error} isEmpty={!term}
            error={<CommonServiceError service="schedula" hint={error} onRetry={reload} />}
            empty={<p className="text-sm text-muted-foreground">Нет настроенных учебных годов.</p>}>
            {term && board?.data && (departmentId === undefined
                ? <OfficeCycles key={term.id + "/" + semester} data={board.data} workload={workload} includesCycle={includesCycle}
                    term={term} version={version} params={params} update={update} reload={reload} canPublish={canPublish} />
                : <SchedulaCycleDepartment key={term.id + "/" + semester + "/" + departmentId}
                    data={{ ...board.data, cycles: board.data.cycles.filter(includesCycle) }}
                    term={term} departmentId={departmentId} version={version} params={params} update={update} reload={reload} />)}
        </CommonControlState>
    </section>;
}

function OfficeCycles({ data, term, version, params, update, reload, workload, includesCycle, canPublish }: {
    canPublish: boolean;
    includesCycle: (cycle: Cycle) => boolean;
    workload: (items: WorkloadItem[]) => WorkloadItem[];
    data: CyclesFetchResponse; term: Term; version: number; params: URLSearchParams; update: Update; reload: () => void;
}) {
    const [faculty, setFaculty] = useState<string>();
    const [course, setCourse] = useState<string>();
    const [group, setGroup] = useState<string>();
    const [subject, setSubject] = useState<string>();
    const [saved, setSaved] = useState<{ data: CyclesFetchResponse; ids: string[] }>();
    const subjects = new Map(data.subjects.map(s => [s.id, s.name]));
    const placements = new Map(data.cycles.flatMap(c => c.workloads.map(item => [item.id, c] as const)));
    const items = workload(data.workload).filter(item => {
        const cycle = placements.get(item.id);
        return !cycle || includesCycle(cycle);
    });
    const { options: faculties, rows: facultyRows } = workloadFacultyFilter(items, faculty);
    const { courses, groups, rows: groupRows } = workloadAudienceFilter(facultyRows, course, group);
    const remainingOnly = params.get("remainingOnly") === "1";
    const rows = groupRows.filter(i => (!subject || i.subjectId === subject) && (!remainingOnly || workloadRemaining(i) > 0));
    const savedIds = saved?.data === data ? saved.ids : [];
    const placed = new Map<Cycle, WorkloadItem>();
    for (const item of rows) {
        const cycle = placements.get(item.id);
        if (cycle && !placed.has(cycle)) placed.set(cycle, item);
    }
    const registry = availableCycleWorkload(rows, new Set([...placements.keys(), ...savedIds]));
    const selection = params.get("cycleWorkload") ?? params.get("workloadItem") ?? "";
    const wanted = rows.find(i => i.id === selection);
    const cycle = wanted && placements.get(wanted.id);
    const wantedAvailable = wanted && registry.get(cycleWorkloadKey(wanted))?.includes(wanted);
    const row = cycle || wantedAvailable ? wanted : registry.get(selection)?.[0] ?? registry.values().next().value?.[0];
    const rowKey = row ? cycleWorkloadKey(row) : "";
    const peers = (cycle ? workload(cycle.workloads) : registry.get(rowKey) ?? [])
        .toSorted((a, b) => workloadGroups(a).localeCompare(workloadGroups(b), "ru", { numeric: true }));
    const subjectName = (item: WorkloadItem) => subjects.get(item.subjectId) ?? item.subjectId;
    return <div className="stage-layout cycle-layout cycle-office">
        <aside className="stage-panel">
            <h2>Нагрузка семестра</h2>
            <div className="portal-filters mt-2 grid gap-2">
                {faculties.length > 0 && <CommonFilterSelect compact searchable label="Факультет" value={faculty} allLabel="Все факультеты"
                    options={faculties} onChange={v => { setFaculty(v); setCourse(undefined); setGroup(undefined); setSubject(undefined); }} />}
                <CommonFilterSelect compact searchable label="Курс" value={course} allLabel="Все курсы"
                    options={courses} onChange={v => { setCourse(v); setGroup(undefined); setSubject(undefined); }} />
                <CommonFilterSelect compact searchable label="Группа" value={group} allLabel="Все группы"
                    options={groups} onChange={v => { setGroup(v); setSubject(undefined); }} />
                <CommonFilterSelect compact searchable label="Дисциплина" value={subject} allLabel="Все дисциплины"
                    options={[...new Set(groupRows.map(i => i.subjectId))].map(value => ({ value, label: subjects.get(value) ?? value }))} onChange={setSubject} />
                <WorkloadRemainingFilter checked={remainingOnly} onChange={checked => update({ remainingOnly: checked ? "1" : "" })} />
            </div>
            <div className="stage-palette">{Array.from(registry, ([key, items]) => {
                const item = items[0];
                const active = !cycle && rowKey === key;
                return <button key={key} type="button" className="stage-choice w-full" aria-pressed={active}
                    onClick={() => { if (!active) update({ cycleWorkload: key }); }}>
                    <strong>{subjectName(item)}</strong>
                    <span>{cycleGroupsLabel(items)}</span>
                    <small>План {item.plannedHours} ак. ч. · остаток {workloadRemaining(item)} ак. ч. · {item.hoursPerClass} ак. ч. в день</small>
                </button>;
            })}</div>
            {registry.size === 0 && <p role="status" className="text-sm text-muted-foreground">Нет нагрузки для размещения.</p>}
            {placed.size > 0 && <details className="mt-3" open={cycle ? true : undefined}>
                <summary className="min-h-11 content-center px-2 py-2 text-sm font-medium text-brand">Размещённые циклы</summary>
                <div className="stage-palette">{Array.from(placed, ([current, item]) =>
                    <button key={current.id} type="button" className="stage-choice w-full" aria-pressed={cycle?.id === current.id}
                        onClick={() => update({ cycleWorkload: item.id })}>
                        <strong>{subjectName(item)}</strong>
                        <span>{cycleGroupsLabel(current.workloads)}</span>
                        <small>{cycleDateRange(current)}</small>
                        <small>{current.confirmed ? "Ресурсы назначены" : "Ожидает назначения ресурсов"}</small>
                    </button>)}</div>
            </details>}
        </aside>
        {row && <CyclePlacement key={row.id + "/" + (cycle?.revision ?? 0) + "/" + (group ?? "") + "/" + selection} data={data}
            selectRow={row.id === selection}
            row={row} peers={peers} cycle={cycle} term={term} title={subjectName(row)} version={version} reload={reload} canPublish={canPublish}
            onSaved={ids => {
                if (ids.length) {
                    setSaved(previous => ({ data, ids: [...(previous?.data === data ? previous.ids : []), ...ids] }));
                    update({ cycleWorkload: peers.some(item => !ids.includes(item.id)) ? rowKey : "", workloadItem: "" });
                }
                reload();
            }} />}
    </div>;
}

function CyclePlacement({ data, row, peers, cycle, term, title, version, reload, onSaved, canPublish, selectRow }: {
    selectRow: boolean;
    canPublish: boolean;
    data: CyclesFetchResponse; row: WorkloadItem; peers: WorkloadItem[]; cycle?: Cycle; term: Term; title: string; version: number;
    reload: () => void; onSaved: (placedIds: string[]) => void;
}) {
    const [selected, setSelected] = useState(() => cycle?.workloads.map(i => i.id) ?? (selectRow ? [row.id] : []));
    const { days: savedDays, fixedDuration, placedHours } = savedCycleDays(cycle);
    const savedTiming = cycle?.schedule ? { ...cycle.schedule, fixedDuration } : { date: "", startMinute: standardDayStart, hoursPerDay: row.hoursPerClass, overrides: [] };
    const [timing, setTiming] = useState<CycleTimingPlan>(savedTiming);
    const [browsedMonth, setBrowsedMonth] = useState<string>();
    const [inspected, setInspected] = useState("");
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState("");
    const [editing, setEditing] = useState(false);
    const [confirmRemoval, setConfirmRemoval] = useState(false);
    const locked = !!cycle?.confirmed;
    const editable = !locked && (!cycle || editing);
    const holidayNames = new Map(data.holidays.map(h => [h.date, h.name]));
    const holidays = new Set(holidayNames.keys());
    const active = peers.filter(i => selected.includes(i.id));
    const batches = cycleCalendarBatches(peers);
    const calendarQuery = usePlannerQuery(fetchCycleBusyDays, cycle?.confirmed ? undefined : { termId: term.id, batches: batches.map(b => b.ids) }, version);
    const busy = new Map<string, CycleBusyDay[]>();
    for (const [index, cells] of (calendarQuery?.data ?? []).entries()) {
        for (const cell of cells) {
            if (cycle && cell.cycleId === cycle.id) continue;
            const key = cell.date + "/" + batches[index].byGroup.get(cell.group);
            busy.set(key, [...(busy.get(key) ?? []), cell]);
        }
    }
    const groupBusy = (item: WorkloadItem, date: string) => busy.get(date + "/" + item.id) ?? [];
    const isBusy = (item: WorkloadItem, date: string) => busy.has(date + "/" + item.id);
    const calendarReady = !!calendarQuery?.data;
    const starts = editable && calendarReady ? availableCycleStarts(active, timing, holidays, isBusy, placedHours, cycle?.schedule) : [];
    const availableStarts = new Set(starts);
    const draft = cyclePlanAt(timing, inspected || timing.date || starts[0] || "", cycle?.schedule);
    const maxHours = cycleHoursLimit(draft);
    const month = browsedMonth ?? (draft.date || row.dateFrom).slice(0, 7);
    const planned = editable ? active.map(item => ({ item, ...cycleDates(item, placedHours + workloadRemaining(item), draft, holidays) })) : [];
    const blockedDate = planned.find(plan => plan.blockedDate)?.blockedDate;
    const rows = new Map(planned.flatMap(({ days }) => days.map(day => [day.date, day] as const)));
    const dates = [...rows.keys()].sort();
    const plannedDates = new Map(planned.map(({ item, days }) => [item.id, new Set(days.map(day => day.date))]));
    const hasConflicts = planned.some(({ item, days }) => days.some(day => isBusy(item, day.date)));
    const ready = availableStarts.has(draft.date);
    const range: string[] = [];
    for (let date = month + "-01"; date.slice(0, 7) === month; date = addDays(date, 1)) {
        if (!isSunday(date)) range.push(date);
    }
    const selectDate = (date: string) => {
        if (!availableStarts.has(date)) {
            setInspected(date);
            return;
        }
        setInspected("");
        setTiming(cyclePlanAt(timing, date, cycle?.schedule));
        setBrowsedMonth(undefined);
    };
    const toggle = (id: string) => {
        const next = selected.includes(id) ? selected.filter(i => i !== id) : [...selected, id];
        setSelected(next);
        setInspected("");
        setBrowsedMonth(undefined);
        if (!timing.date) return;
        const nextItems = peers.filter(item => next.includes(item.id));
        if (!canStartCycle(nextItems, timing, holidays, isBusy, placedHours)) setTiming(cyclePlanAt(timing, ""));
    };
    const updateDay = (date: string, fields: { startMinute?: number; hours?: number }) => {
        const previous = draft.overrides.find(o => o.date === date);
        const value = { ...previous, ...fields, date };
        const overrides = draft.overrides.filter(o => o.date !== date);
        if (value.startMinute !== undefined || value.hours !== undefined) overrides.push(value);
        setTiming({ ...draft, overrides });
    };
    const apply = async (remove: boolean) => {
        if (saving || (!remove && !ready)) return;
        setSaving(true); setError("");
        try {
            await schedulaClient.cyclePlan({ termId: term.id, cycle: cycle && ref(cycle),
                workload: cycle ? [] : active.map(ref), schedule: remove ? undefined : cycleScheduleInput(draft), remove });
            setConfirmRemoval(false);
            toast.success(remove ? "Цикл снят с расписания" : cycle ? "Дни цикла обновлены" : "Цикл передан на кафедру");
            if (!cycle) {
                setSelected([]);
                setTiming(savedTiming);
                setBrowsedMonth(undefined);
                setInspected("");
            }
            onSaved(cycle ? [] : active.map(item => item.id));
        } catch (cause) {
            setError(ConnectError.from(cause).rawMessage);
        } finally {
            setSaving(false);
        }
    };
    const groupChoices = peers.map(item => {
        const checked = selected.includes(item.id);
        const blocker = checked ? "" : cycleGroupBlocker(item, active);
        return { item, checked, blocker, disabled: saving || !!cycle || !!blocker, inputId: "cycle-group-" + item.id };
    });
    const removalWarning = removalAssignmentWarning(savedDays.map(({ event }) => event));
    const dayGroups = editable ? active.flatMap(item => item.audiences.map(a => ({ label: audienceName(a), workloadId: item.id }))) :
        savedDays[0]?.details.audiences.map(a => ({ label: audienceName(a), workloadId: undefined })) ?? [];
    return <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-4">
        <section className="stage-panel space-y-3">
            <div className="cycle-overview">
                <div><h2>{title}</h2><p className="text-sm text-muted-foreground">{[row.facultyName, departments.find(d => d.value === row.departmentId)?.label].filter(Boolean).join(" · ")}</p></div>
                {cycle && (!locked || canPublish) && <div className="cycle-actions">
                    {!locked && !editing && <Button variant="outline" onClick={() => setEditing(true)}>Изменить дни</Button>}
                    {editing && <Button variant="outline" disabled={saving} onClick={() => {
                        setTiming(savedTiming);
                        setInspected(""); setBrowsedMonth(undefined); setError(""); setEditing(false);
                    }}>Отменить изменения</Button>}
                    <Dialog open={confirmRemoval} onOpenChange={open => {
                        if (!saving) { setError(""); setConfirmRemoval(open); }
                    }}>
                        <DialogTrigger asChild><Button disabled={saving} variant="outline">Снять цикл</Button></DialogTrigger>
                        <DialogContent data-schedula><DialogHeader><DialogTitle>Снять весь цикл?</DialogTitle>
                            <DialogDescription>{locked ? "Все опубликованные дни цикла будут отменены с записью в истории." : "Из расписания будут сняты все дни цикла."} Часы вернутся в нагрузку.</DialogDescription>
                        </DialogHeader>
                            {removalWarning && <p role="alert" className="text-sm text-destructive">{removalWarning}</p>}
                            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
                            <DialogFooter><Button variant="outline" disabled={saving} onClick={() => { setError(""); setConfirmRemoval(false); }}>Отмена</Button>
                                <Button variant="destructive" disabled={saving} onClick={() => void apply(true)}>Снять весь цикл</Button></DialogFooter>
                        </DialogContent>
                    </Dialog>
                </div>}
            </div>
            {editable ? <div className="grid items-end gap-3 @min-[45rem]/planner:grid-cols-2">
                <label className="grid gap-1 text-sm">Начало по умолчанию<Input type="time" value={timeLabel(draft.startMinute)}
                    onChange={e => { if (e.target.value) setTiming({ ...timing, startMinute: readTime(e.target.value) }); }} /></label>
                <label className="grid gap-1 text-sm">{fixedDuration ? "Нагрузка" : "Длительность"} по умолчанию, ак. ч.<Input type="number" min={1} max={maxHours} value={draft.hoursPerDay || ""}
                    onChange={e => setTiming({ ...timing, hoursPerDay: Number(e.target.value) })} /></label>
            </div> : <p className="text-sm">{locked ? "Кафедра назначила ресурсы на все дни" : "Ожидает назначения ресурсов"}</p>}
            {editable && fixedDuration && <p className="rounded-xl bg-muted px-3 py-2 text-sm tabular-nums">Каждый день занимает {fixedDuration} мин. Можно назначить до {maxHours} ак. ч. в день.</p>}
            {editable && cycle?.days.some(d => d.event?.details?.instructorId || d.event?.room) &&
                <p className="text-sm text-muted-foreground">После изменения дней кафедра назначит ресурсы заново.</p>}
            {!confirmRemoval && error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </section>
        {editable && <section className="stage-panel space-y-3">
            <h2>Занятость групп</h2>
            {!cycle && <p>Нажмите на столбцы нужных групп.</p>}
            {starts.length > 0 ? <div className="max-w-60">
                <SchedulaDateField label="Дата старта" value={ready ? draft.date : ""} min={starts[0]} max={starts.at(-1)} disabled={saving}
                    isDateDisabled={date => !availableStarts.has(date)} onChange={selectDate} />
            </div> :
                calendarReady && active.length > 0 && <p role="status" className="text-sm text-muted-foreground">Для выбранных групп нет подходящих дат начала.</p>}
            <div className="flex flex-wrap items-center justify-between gap-2">
                <strong>{monthLabel.format(new Date(month + "-01T00:00:00Z"))}</strong>
                <div className="flex gap-1">
                    <Button size="icon" variant="outline" aria-label="Предыдущий месяц" disabled={month <= term.dateFrom.slice(0, 7)} onClick={() => setBrowsedMonth(shiftMonth(month, -1))}><ChevronLeftIcon /></Button>
                    <Button size="icon" variant="outline" aria-label="Следующий месяц" disabled={month >= term.dateTo.slice(0, 7)} onClick={() => setBrowsedMonth(shiftMonth(month, 1))}><ChevronRightIcon /></Button>
                </div>
            </div>
            {calendarQuery?.error && <CommonServiceError service="schedula" hint={calendarQuery.error} onRetry={reload} />}
            <div className="cycle-scroll" data-slot="table-container" role="region" aria-label="Занятость групп по датам" tabIndex={0}>
                <table className="cycle-table cycle-group-calendar"><thead><tr><th scope="col">Дата старта</th>
                    {groupChoices.map(({ item, checked, blocker, disabled, inputId }) =>
                        <th scope="col" key={item.id}><label className="cycle-group-choice">
                            <Checkbox id={inputId} checked={checked} disabled={disabled}
                                aria-label={workloadGroups(item)} aria-describedby={inputId + "-info"} onCheckedChange={() => toggle(item.id)} />
                            <span>{workloadGroups(item)}</span>
                            <small id={inputId + "-info"}>{checked && cycle ? "В цикле" : blocker || `Остаток ${workloadRemaining(item)} ак. ч.`}</small>
                        </label></th>
                    )}</tr></thead>
                    <tbody>{range.map(date => {
                        const available = availableStarts.has(date);
                        return <tr key={date}><th scope="row"><button type="button" className={available ? "cycle-date signal green" : "cycle-date"}
                            disabled={saving || !calendarReady || active.length === 0}
                            aria-pressed={date === draft.date} onClick={() => selectDate(date)}
                            aria-label={date + (available ? ", можно начать" : ", недоступно для начала")}>
                            {cycleDayLabel(date)}</button></th>
                            {groupChoices.map(({ item, disabled, inputId }) => {
                                const labels = new Set(groupBusy(item, date).map(day => day.title));
                                if (labels.size > 1) labels.delete("Пары");
                                const planned = plannedDates.get(item.id)?.has(date);
                                const blocker = holidayNames.get(date) ?? (date < item.dateFrom || date > item.dateTo ? "Вне периода нагрузки" : [...labels].join(" · "));
                                return <td key={item.id} className={blocker ? "signal red" : planned ? "cycle-planned" : undefined}>
                                    {blocker || (planned ? "День цикла" : calendarQuery?.data ? "Свободно" : "…")}
                                    {!disabled && <label className="cycle-group-cell-target" htmlFor={inputId} aria-hidden="true" />}
                                </td>;
                            })}</tr>;
                    })}</tbody></table>
            </div>
            {dayGroups.length > 0 && <p role="status" className="text-sm text-muted-foreground">Выбрано групп · {dayGroups.length}
                {inspected && !ready ? " · С этой даты разместить цикл не получится. Выберите доступную дату начала." :
                    draft.date && " · Первый день · " + cycleDayLabel(draft.date)}</p>}
        </section>}
        <section className="stage-panel space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2"><h2>Дни цикла</h2>
                {editable && <Button disabled={saving || !ready} onClick={() => void apply(false)}>{cycle ? "Сохранить расписание" : "Передать на кафедру"}</Button>}
            </div>
            {editable && draft.date && calendarReady && !ready && <p className="text-sm text-destructive">{blockedDate
                ? `Согласованный день ${cycleDayLabel(blockedDate)} недоступен. Выберите другую дату старта или перенесите этот день.`
                : hasConflicts ? "Есть занятые дни выбранных групп." : "Проверьте длительность дней и период нагрузки."}</p>}
            {(editable ? dates.length > 0 : savedDays.length > 0) && <div className="cycle-scroll" data-slot="table-container" role="region" aria-label="Дни цикла" tabIndex={0}>
                <table className="cycle-table cycle-days" style={{ minWidth: `calc(var(--day-date) + var(--day-details) + ${dayGroups.length} * var(--day-group))` }}>
                    <colgroup><col className="cycle-date-column" /><col className="cycle-details-column" />
                        {dayGroups.map(({ label }) => <col key={label} />)}</colgroup>
                    <thead><tr><th scope="col">Дата</th>
                    <th scope="col">{editable ? fixedDuration ? "Начало и нагрузка" : "Начало и длительность" : "Преподаватель и место"}</th>
                    {dayGroups.map(({ label }) => <th scope="col" key={label}>{label}</th>)}</tr></thead>
                    <tbody>{editable ? dates.map(date => {
                        const day = rows.get(date)!;
                        const override = draft.overrides.find(o => o.date === date);
                        return <tr key={date}><th scope="row"><time dateTime={date}>{cycleDayLabel(date)}</time></th>
                            <td className="cycle-day-timing"><div className="cycle-day-fields">
                                <label className="grid gap-1">Начало<Input type="time" value={timeLabel(day.start)}
                                    onChange={e => updateDay(date, { startMinute: e.target.value ? readTime(e.target.value) : undefined })} /></label>
                                <label className="grid gap-1">Ак. ч.<Input type="number" min={1} max={maxHours} value={day.hours || ""}
                                    onChange={e => updateDay(date, { hours: Number(e.target.value) })} /></label>
                            </div>
                                {override && <Button variant="ghost" size="xs" onClick={() => updateDay(date, { startMinute: undefined, hours: undefined })}>Сбросить день</Button>}
                            </td>
                            {dayGroups.map(({ label, workloadId }) => workloadId && plannedDates.get(workloadId)?.has(date) ?
                                <CycleGroupDay key={label} start={day.start} hours={day.hours} duration={fixedDuration} /> : <td key={label}>—</td>)}</tr>;
                    }) : savedDays.map(({ event, details, hours }) => <tr key={event.id}><th scope="row"><time dateTime={details.date}>
                        {cycleDayLabel(details.date)}</time></th>
                        <td className="cycle-day-resources"><strong>{event.instructorName || "Преподаватель не назначен"}</strong>
                            <span>{eventRoomsLabel(event) || "Аудитория не назначена"}</span></td>
                        {dayGroups.map(({ label }) => <CycleGroupDay key={label} start={details.startMinute} hours={hours} duration={details.durationMinutes} />)}</tr>)}</tbody>
                </table>
            </div>}
        </section>
    </div>;
}

function CycleGroupDay({ start, hours, duration }: { start?: number; hours: number; duration?: number }) {
    return <td className="cycle-planned"><strong className="font-mono text-brand">{eventTime(start, duration ?? hours * 45)}</strong><small>{hours} ак. ч.</small></td>;
}
