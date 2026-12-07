import { useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronDownIcon, XIcon } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { CommonFilterSelect } from "@/shared/components/filter";
import { Code, ConnectError } from "@connectrpc/connect";
import { toast } from "sonner";
import { EventStatus, EventType } from "@fesmu/contract/schedula/enum/schedule.enum_pb";
import type { Event } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import { CatalogProjection, type GroupDay, type WorkloadItem } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { CommonError, CommonServiceError } from "@/shared/components/state";
import { ROUTE } from "@/shared/config/path";
import { Dialog, DialogClose, DialogContent, DialogHeader, DialogOverlay, DialogPortal, DialogTitle } from "@/shared/ui/dialog";
import { schedulaClient } from "./schedula.api";
import { useSchedulaWorkload } from "./schedula.fn";
import { usePlannerQuery } from "./schedula-planner.fn";
import { audienceName, departments, eventTime, placementDateLabel, placementGapRows, readRhythm, weekdays, weekName, weeks, windowLength } from "./schedula-planner.utils";
import { dateLabel, eventTypes, readTime, scheduleDate, timeLabel, today, workloadDragType, workloadSearch } from "./schedula.utils";
import { SchedulaLecture } from "./schedula-lecture.ui";
import { selectedLectureRows, workloadRemaining } from "./schedula-lecture.utils";
import { selectedPlacementDates } from "./schedula-placement.utils";
import { SchedulaRemote } from "./schedula-remote.ui";
import { SchedulaSelect } from "./schedula-select.ui";

interface Props {
    allowed: number[];
    params: URLSearchParams;
    update: (values: Record<string, string | string[]>) => void;
    canEditCatalog: boolean;
    canPublish: boolean;
    openDepartment?: (id: string, department: number) => void;
}
type Drop = { id: string; weekday: number; start: number; token: string };

function filterOptions(values: string[]) {
    return [...new Set(values)].sort((a, b) => a.localeCompare(b, "ru", { numeric: true })).map(value => ({ value, label: value }));
}

export function SchedulaEducation({ allowed, params, update, canPublish, canEditCatalog, openDepartment }: Props) {
    const [version, setVersion] = useState(0);
    const catalog = usePlannerQuery(schedulaClient.catalogFetch, { summaryOnly: true, projection: CatalogProjection.PLANNER }, version);
    const terms = catalog?.data?.catalog?.terms ?? [];
    const referenceDate = scheduleDate(params.get("from") ?? undefined) ?? today();
    const term = terms.find(t => t.id === params.get("workload")) ??
        terms.find(t => t.dateFrom <= referenceDate && referenceDate <= t.dateTo) ?? terms.at(-1);
    const { state, loading, version: workloadVersion, reload } = useSchedulaWorkload(term?.id);
    const [subject, setSubject] = useState("");
    const [collapsed, setCollapsed] = useState("");
    const groupsId = useId();
    const [faculty, setFaculty] = useState("");
    const [course, setCourse] = useState("");
    const [groupFilter, setGroupFilter] = useState("");
    const [drop, setDrop] = useState<Drop>();
    const subjects = new Map(catalog?.data?.catalog?.subjects.map(s => [s.id, s]));
    const label = (item: WorkloadItem) => subjects.get(item.subjectId)?.name ?? item.subjectId;
    const departmentFor = (item: WorkloadItem) => item.departmentId || subjects.get(item.subjectId)?.departmentId || 0;
    const workloadKey = (item: WorkloadItem) => item.type === EventType.LECTURE ? JSON.stringify([item.subjectId, departmentFor(item)]) : item.id;
    const items = state?.items ?? [];
    const facultyRows = items.filter(i => !faculty || i.facultyName === faculty);
    const courseRows = facultyRows.filter(i => !course || i.audiences.some(a => a.course === Number(course)));
    const rows = courseRows.filter(i => (!subject || i.subjectId === subject) &&
        (!groupFilter || i.audiences.some(a => a.group === groupFilter && (!course || a.course === Number(course)))));
    const palette = new Map<string, WorkloadItem>();
    for (const row of rows) {
        const key = workloadKey(row);
        if (!palette.has(key)) palette.set(key, row);
    }
    const requested = items.find(i => i.id === params.get("workloadItem"));
    const selected = requested && palette.has(workloadKey(requested)) ? requested : rows[0];
    const lecture = selected?.type === EventType.LECTURE;
    const choices = lecture ? items.filter(i => workloadKey(i) === workloadKey(selected)) : [];
    const selectedRows = !selected ? [] : !lecture ? [selected] :
        selectedLectureRows(choices, selected, selected === requested ? params.get("stream") : null);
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
    const selectTerm = (id?: string) => {
        if (!id) return;
        setFaculty(""); setCourse(""); setSubject(""); setGroupFilter(""); setDrop(undefined);
        update({ workload: id, workloadItem: "", stream: "", gridGroup: "", seriesFrom: "" });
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
                {canEditCatalog && <Link to={ROUTE.SCHEDULA_TERMS}>Семестры и праздники</Link>}
                <SchedulaRemote initialDate={params.get("from") ?? today()} canPublish={canPublish} onSaved={reload} />
                <Link state={{ termId: term?.id, plannerItemId: selected?.id }} to={{ pathname: ROUTE.SCHEDULA_WORKLOAD, search: workloadSearch(params.toString(), term?.id) }}>Реестр нагрузки</Link>
            </div></div>
        {catalog?.error || state?.error ? <CommonServiceError service="schedula" hint={catalog?.error ?? state?.error}
            onRetry={catalog?.error ? () => setVersion(v => v + 1) : reload} /> :
            !catalog?.data ? <p role="status">Загружаем справочники…</p> : !term ? <p>Нет настроенных семестров.</p> :
            <div className="stage-layout"><aside className="stage-panel">
                <h2>Нагрузка семестра</h2>
                <div className="mt-2 grid gap-2">
                    <CommonFilterSelect compact searchable label="Семестр" value={term.id} options={terms.map(t => ({ value: t.id, label: t.name }))} onChange={selectTerm} />
                    {items.some(i => i.facultyName) && <CommonFilterSelect compact searchable label="Факультет" value={faculty || undefined} allLabel="Все факультеты"
                        options={filterOptions(items.map(i => i.facultyName).filter(Boolean))}
                        onChange={value => { setFaculty(value ?? ""); setCourse(""); setGroupFilter(""); }} />}
                    <CommonFilterSelect compact searchable label="Курс" value={course || undefined} allLabel="Все курсы"
                        options={filterOptions(facultyRows.flatMap(i => i.audiences.map(a => String(a.course))))}
                        onChange={value => { setCourse(value ?? ""); setGroupFilter(""); }} />
                    <CommonFilterSelect compact searchable label="Дисциплина" value={subject || undefined} allLabel="Все дисциплины"
                        options={[...new Map(items.map(i => [i.subjectId, { value: i.subjectId, label: label(i) }])).values()].sort((a, b) => a.label.localeCompare(b.label, "ru"))}
                        onChange={value => setSubject(value ?? "")} />
                    <CommonFilterSelect compact searchable label="Группа" value={groupFilter || undefined} allLabel="Все группы"
                        options={filterOptions(courseRows.flatMap(i => i.audiences.filter(a => !course || a.course === Number(course)).map(a => a.group)))}
                        onChange={value => setGroupFilter(value ?? "")} />
                </div>
                <div className="stage-palette">{Array.from(palette, ([key, i]) => {
                    const active = selected && workloadKey(selected) === key;
                    const isLecture = i.type === EventType.LECTURE;
                    const expanded = isLecture && active && collapsed !== key;
                    const dragItem = active && gridItem ? gridItem : i;
                    return <div key={key}><button type="button" className="stage-choice w-full" aria-pressed={active}
                        aria-expanded={isLecture ? !!expanded : undefined} aria-controls={expanded ? groupsId : undefined}
                        draggable={(!isLecture || !!active && selectedRows.length > 0) && workloadRemaining(dragItem) >= dragItem.hoursPerClass}
                        onDragStart={e => e.dataTransfer.setData(workloadDragType, dragItem.id)}
                        onClick={() => { setDrop(undefined); if (isLecture && active) setCollapsed(expanded ? key : ""); else select(i); }}>
                        <small>{eventTypes[i.type]}{!isLecture && ` · ${i.hoursPerClass} ак. ч.`}</small>
                        <strong className="flex items-center justify-between gap-2">{label(i)}{isLecture && <ChevronDownIcon aria-hidden className={expanded ? "size-4 shrink-0 rotate-180" : "size-4 shrink-0"} />}</strong>
                        {!isLecture && <><span>{i.audiences.map(audienceName).join(", ")}</span><small>Остаток {workloadRemaining(i)} из {i.plannedHours} ак. ч.</small></>}
                    </button>{expanded && <div id={groupsId}><SchedulaLecture lecture={i} choices={choices} selected={selectedRows} date={startDate}
                        onSelect={next => {
                            setDrop(undefined);
                            update({ workloadItem: next[0]?.id ?? selected.id, stream: next.map(row => row.id).join(",") });
                        }} /></div>}</div>;
                })}</div>
            </aside>{gridItem && selected ? <GroupGrid key={[gridItem.id, selectedRows.map(i => i.id).join(","), drop?.token, groupFilter].join("/")}
                item={gridItem} members={members} hasSelection={!!selectedRows.length} upper={upper} date={startDate} selectedDate={date} termStart={term.dateFrom}
                title={label(gridItem)} params={params} update={update} department={departmentFor(gridItem)} firstGroup={groupFilter}
                drop={drop?.id === gridItem.id ? drop : undefined} onDrop={onDrop}
                loadingWorkload={loading} workloadVersion={workloadVersion} reloadWorkload={reload}
                onSaved={() => { setDrop(undefined); reload(); }} openDepartment={openDepartment} allowed={allowed} /> :
                <p role="status">{state ? "Нет позиций нагрузки по выбранным условиям." : "Загружаем нагрузку…"}</p>}</div>}
    </>;
}

function groupBlocks(day: GroupDay) {
    const blocks = new Map<string, Event[]>();
    for (const e of day.events) {
        const key = [e.seriesId || e.id, e.details!.startMinute, e.details!.durationMinutes, e.status].join("/");
        const block = blocks.get(key) ?? [];
        block.push(e);
        blocks.set(key, block);
    }
    const sorted = [...blocks.values()].sort(([a], [b]) => a.details!.startMinute! - b.details!.startMinute! || b.details!.durationMinutes - a.details!.durationMinutes);
    const lanes: Event[][][] = [];
    for (const block of sorted) {
        const lane = lanes.find(l => {
            const last = l.at(-1)![0].details!;
            return last.startMinute! + last.durationMinutes <= block[0].details!.startMinute!;
        });
        if (lane) lane.push(block); else lanes.push([block]);
    }
    return lanes;
}

function GroupGrid({ item, members, hasSelection, upper, date, selectedDate, termStart, title, firstGroup, department, drop, onDrop, onSaved, openDepartment, allowed, params, update, loadingWorkload, workloadVersion, reloadWorkload }: {
    params: URLSearchParams; update: Props["update"];
    allowed: number[];
    item: WorkloadItem; members: WorkloadItem[]; hasSelection: boolean; upper: string; date: string; selectedDate: string; termStart: string;
    title: string; firstGroup: string; department: number;
    loadingWorkload: boolean; workloadVersion: number; reloadWorkload: () => void;
    drop?: Drop; onDrop: (id: string, weekday: number, start: number) => void; onSaved: () => void; openDepartment: Props["openDepartment"];
}) {
    const audiences = members.flatMap(i => i.audiences);
    const groups = [...new Set(audiences.map(a => a.group))];
    const gridGroup = params.get("gridGroup") || firstGroup || groups[0];
    const group = groups.includes(gridGroup) ? gridGroup : groups[0];
    const [attendance, setAttendance] = useState("");
    const expectedAttendance = Number(attendance);
    const validAttendance = attendance === "" || (/^\d+$/.test(attendance) && expectedAttendance >= 1 && expectedAttendance <= 2147483647);
    const gridAvailable = !!department && date <= upper && validAttendance;
    const canPlace = gridAvailable && hasSelection;
    const rhythm = readRhythm(params.get("weeks"));
    const [meetingPoint, setMeetingPoint] = useState("");
    const [custom, setCustom] = useState("");
    const [preview, setPreview] = useState<{ weekday: number; start: number; id: string; dates?: string[] } | undefined>(canPlace && drop ? { weekday: drop.weekday, start: drop.start, id: drop.token } : undefined);
    const [detail, setDetail] = useState<Event[]>();
    const [confirmRemoval, setConfirmRemoval] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const departmentName = departments.find(d => d.value === department)?.label;
    const day = {
        workloadId: item.id, revision: item.revision, departmentId: department, expectedAttendance,
        date, repeat: { dateTo: upper, recurrence: rhythm, weekday: 0 },
        additionalWorkloads: members.slice(1).map(i => ({ id: i.id, revision: i.revision })),
    };
    const grid = usePlannerQuery(schedulaClient.groupWeekFetch, !loadingWorkload && gridAvailable ? {
        day, group, allowPartial: true, customStart: custom ? readTime(custom) : undefined,
    } : undefined, workloadVersion);
    const previewData = usePlannerQuery(schedulaClient.groupWeekFetch, !loadingWorkload && preview && canPlace ? {
        day: { ...day, repeat: { ...day.repeat, weekday: preview.weekday } }, group, allowPartial: true, previewStart: preview.start,
    } : undefined, workloadVersion);
    const previewResult = previewData?.version === workloadVersion ? previewData.data : undefined;
    const previewDay = previewResult?.days.find(d => d.weekday === preview?.weekday);
    const slot = previewDay?.slots[0];
    const blocker = previewData?.error || slot?.blocker;
    const gridRemaining = grid?.data?.remainingHours ?? Math.min(...members.map(workloadRemaining));
    const remaining = previewResult?.remainingHours ?? gridRemaining;
    const days = grid?.data?.days ?? [];
    const previewDates = previewDay?.dates ?? days.find(d => d.weekday === preview?.weekday)?.dates ?? [];
    const partial = previewResult?.remainingHours !== undefined;
    const limit = Math.max(0, Math.floor(remaining / item.hoursPerClass));
    const selectedDates = selectedPlacementDates(previewDates, slot?.dateBlockers ?? {}, limit, preview?.dates);
    const hoursLeft = remaining - selectedDates.length * item.hoursPerClass;
    const toggleDate = (date: string, checked: boolean) => {
        if (!preview) return;
        setPreview({ ...preview, id: crypto.randomUUID(), dates: checked ? [...selectedDates, date] : selectedDates.filter(d => d !== date) });
    };
    const minimum = Math.min(...days.flatMap(d => d.slots.filter(s => !s.blocker).map(s => s.idle)));
    const starts = days[0]?.slots.map(s => s.start) ?? [];
    const layout = days.map(d => {
        const lanes = groupBlocks(d);
        const parallel = d.slots.some(s => !s.blocker && d.events.some(e =>
            e.details!.startMinute! <= s.start && s.start < e.details!.startMinute! + e.details!.durationMinutes)) ||
            d.events.some(e => !e.details!.audiences.some(a => audiences.some(b => a.group === b.group && (!a.subgroup || !b.subgroup || a.subgroup === b.subgroup))));
        return { lanes, parallel, columns: Math.max(1, lanes.length + Number(parallel)) };
    });
    const show = (weekday: number, start: number) => { setError(""); setPreview({ weekday, start, id: crypto.randomUUID() }); };
    const clearDialog = () => { setPreview(undefined); setDetail(undefined); setConfirmRemoval(false); setError(""); };
    const close = () => { if (!busy) clearDialog(); };
    const apply = async () => {
        setBusy(true); setError("");
        try {
            if (preview && previewDay) {
                await schedulaClient.workloadPlace({ day: { ...day, meetingPoint, department: departmentName, repeat: { ...day.repeat, weekday: preview.weekday } },
                    startMinute: preview.start, requestId: preview.id, selectedDates });
                toast.success("Пара передана кафедре");
            } else if (detail) {
                await schedulaClient.workloadUnplace({ eventId: detail[0].id, revision: detail[0].revision, series: true });
                toast.success("Черновики серии сняты, часы возвращены в реестр");
            }
            clearDialog(); onSaved();
        } catch (cause) {
            const failure = ConnectError.from(cause);
            setError(failure.rawMessage);
            if ([Code.Aborted, Code.FailedPrecondition, Code.NotFound].includes(failure.code)) {
                if (detail) {
                    clearDialog();
                    toast.error(failure.rawMessage);
                }
                reloadWorkload();
            }
        }
        finally { setBusy(false); }
    };
    const slotCell = (d: GroupDay, start?: number, span = 1, suggested = false) => {
        const s = d.slots.find(c => c.start === start);
        const unplacedHours = gridRemaining - (s?.availableCount ?? 0) * item.hoursPerClass;
        const tone = !s || s.blocker ? "red" : s.idle === minimum ? "green" : "yellow";
        return <td colSpan={span} className={'signal ' + tone} key={'slot-' + d.weekday} onDragOver={e => e.preventDefault()}
            onDrop={e => { e.preventDefault(); if (start !== undefined) {
                    const id = e.dataTransfer.getData(workloadDragType);
                    if (id === item.id && canPlace) show(d.weekday, start); else onDrop(id, d.weekday, start);
                } }}>
            {s ? <button disabled={!canPlace} onClick={() => show(d.weekday, s.start)} title={s.blocker || 'Окна ' + windowLength(s.idle)}>
                <strong>{s.blocker ? 'Недоступно' : suggested ? timeLabel(s.start) : 'до ' + timeLabel(s.start + item.durationMinutes)}</strong>
                <small>{s.blocker ? s.blocker.split(' · ').slice(-2).join(' · ') : 'Окна ' + windowLength(s.idle)}</small>
                {!s.blocker && grid?.data?.remainingHours !== undefined && <small>Свободных дат: {s.availableCount} из {d.dates.length}
                    {unplacedHours > 0 && ` · останется ${unplacedHours} ак. ч.`}</small>}
            </button> : "Нет слота"}</td>;
    };
    return <section className="stage-panel stage-grid"><h2>{title}</h2><p>{eventTypes[item.type]}{hasSelection && ` · ${audiences.map(audienceName).join(", ")}`} · {item.hoursPerClass} ак. ч. · {item.durationMinutes} мин</p>
        {!hasSelection && <p role="status">Для размещения выберите группы лекции в нагрузке семестра.</p>}
        <div className="stage-tools"><fieldset><legend>Поставить занятие</legend>{weeks.map(w => <label key={w.value}><input type="radio" name="repeat" checked={rhythm === w.value} onChange={() => update({ weeks: String(w.value) })} /> {w.label}</label>)}</fieldset>
            {groups.length > 1 && <SchedulaSelect label="Сетка группы" value={group} onChange={gridGroup => update({ gridGroup })}
                options={groups.map(g => ({ value: g, label: g }))} />}
            {item.type === EventType.CLINICAL_CYCLE && <label>Точка сбора<input value={meetingPoint} onChange={e => setMeetingPoint(e.target.value)} placeholder="Из карточки площадки" /></label>}
            <label>Своё время начала<input type="time" min="08:30" max="22:15" value={custom} onChange={e => setCustom(e.target.value)} /></label>
            <label>Число участников<input inputMode="numeric" placeholder="Автоматически" value={attendance}
                aria-invalid={!validAttendance} onChange={e => setAttendance(e.target.value)} /></label>
            <label>С даты<input type="date" max={upper} value={selectedDate} onChange={e => update({ seriesFrom: e.target.value })} /></label></div>
        <div className="stage-legend"><strong>Простой группы {group}</strong><span className="signal green">Минимум окон</span><span className="signal yellow">Больше окон</span><span className="signal red">Недоступно</span></div>
        {!department ? <p role="status">Закрепите дисциплину за кафедрой в справочнике, чтобы поставить занятие.</p> :
            date > upper ? <p role="status">С выбранной даты занятий по этой нагрузке нет.</p> :
            !validAttendance ? <p role="alert">Введите целое число от 1 до 2 147 483 647 или очистите поле для автоматического расчёта.</p> :
            grid?.error ? <CommonError title="Не удалось рассчитать сетку" description={grid.error} onRetry={reloadWorkload} /> : !grid?.data ? <p role="status">Рассчитываем сетку…</p> :
            <div className="stage-scroll" tabIndex={0} aria-label="Сетка группы на неделю"><table className="stage-week" style={{ minWidth: 90 + layout.reduce((sum, d) => sum + Math.max(145, d.columns * 96), 0) }}>
                <colgroup><col style={{ width: 90 }} />{layout.map((d, i) => <col key={i} span={d.columns} />)}</colgroup><thead><tr><th>Время</th>{days.map((d, i) => <th key={d.weekday} colSpan={layout[i].columns}>{weekdays[d.weekday]}</th>)}</tr></thead>
                <tbody><tr><th>Автовыбор</th>{days.map((d, i) => slotCell(d, d.bestStart, layout[i].columns, true))}</tr>
                    {starts.map((start, row) => <tr key={start}><th>{timeLabel(start)}</th>{days.flatMap((d, i) => {
                        const { lanes, columns, parallel } = layout[i];
                        const active = lanes.map(lane => lane.find(([e]) => e.details!.startMinute! <= start && start < e.details!.startMinute! + e.details!.durationMinutes));
                        if (!active.some(Boolean)) return [slotCell(d, start, columns)];
                        const occupied = active.map((block, j) => {
                            if (!block) return <td key={d.weekday + "-" + j} />;
                            const e = block[0], info = e.details!;
                            if (row && info.startMinute !== start) return null;
                            const end = info.startMinute! + info.durationMinutes;
                            const warnings = [...new Set(block.flatMap(v => v.assignmentWarnings))];
                            return <td className={"stage-booked" + (warnings.length ? " signal red" : "")} key={d.weekday + "-" + j} rowSpan={starts.slice(row).filter(t => t < end).length}><button onClick={() => {setError("");setDetail(block);}}>
                                <strong>{e.subject?.name}</strong>{warnings.map(w => <small key={w}>⚠ {w}</small>)}<small>{eventTypes[info.type]} · {eventTime(e)}</small><small>{info.audiences.filter(a => a.group === group).map(audienceName).join(", ")} · {weekName(e.recurrence) ?? dateLabel(info.date)}</small></button></td>;
                        });
                        return parallel ? [...occupied, slotCell(d, start)] : occupied;
                    })}</tr>)}</tbody><tfoot><tr><th>22:15</th><td colSpan={layout.reduce((sum, l) => sum + l.columns, 0)}>Конец учебного дня</td></tr></tfoot></table></div>}
        {preview && canPlace && <PlacementPreview title={blocker ? "Время недоступно" : "Поставить занятие в сетку"}
            busy={busy} onClose={close} canApply={selectedDates.length > 0} onApply={slot && !blocker ? apply : undefined}>
            <div><h3>{title}</h3><p className="stage-placement-muted">{audiences.map(audienceName).join(", ")}</p></div>
            <dl className="stage-placement-meta">
                <div><dt>Вид занятия</dt><dd>{eventTypes[item.type]}</dd></div>
                <div><dt>Повтор</dt><dd>{weekName(rhythm)}</dd></div>
                {!partial && previewDates.length > 0 && <div><dt>Даты</dt><dd>{previewDates.map(placementDateLabel).join(" · ")}</dd></div>}
                <div><dt>Время</dt><dd>{timeLabel(preview.start)}–{timeLabel(preview.start + item.durationMinutes)}</dd></div>
                <div><dt>Кафедра</dt><dd>{departmentName}</dd></div>
                {expectedAttendance > 0 && <div><dt>Число участников</dt><dd>{expectedAttendance}</dd></div>}
            </dl>
            {partial && slot && (!blocker || Object.keys(slot.dateBlockers).length > 0) && <fieldset className="grid gap-1">
                <legend>Даты занятий</legend>
                <p className="stage-placement-muted">Свободных дат: {slot.availableCount} из {previewDates.length}. По остатку нагрузки можно выбрать до {limit}.</p>
                {previewDates.map(date => {
                    const reason = slot.dateBlockers[date];
                    const checked = selectedDates.includes(date) && !blocker;
                    return <label key={date} className="flex items-baseline gap-2">
                        <input type="checkbox" checked={checked} disabled={busy || !!reason || (!checked && selectedDates.length >= limit)}
                            onChange={e => toggleDate(date, e.target.checked)} />
                        <span>{placementDateLabel(date)}{reason && ` · ${reason}`}</span></label>;
                })}
            </fieldset>}
            {previewData?.error ? <CommonError title="Не удалось проверить даты" description={previewData.error} onRetry={reloadWorkload} /> :
                blocker ? <p role="alert">{blocker.replace(/^\d{4}-\d{2}-\d{2}(?= · )/, placementDateLabel)}</p> :
                !slot ? <p role="status" className="stage-placement-muted">Проверяем даты…</p> : <>
                <table className="stage-placement-gaps"><caption>Окна между соседними парами</caption>
                    <thead><tr><th scope="col">Недели / дата</th><th scope="col">Группа</th><th scope="col">До пары</th><th scope="col">После пары</th></tr></thead>
                    <tbody>{placementGapRows(slot.gaps.filter(gap => selectedDates.includes(gap.date)), termStart).map(({ label, gap }) => <tr key={JSON.stringify([gap.audience, label])}>
                        <td>{label}</td><td>{gap.audience}</td><td>{gap.before === undefined ? "—" : windowLength(gap.before)}</td>
                        <td>{gap.after === undefined ? "—" : windowLength(gap.after)}</td>
                    </tr>)}</tbody>
                </table>
                <dl className="stage-placement-meta"><div><dt>Часы серии</dt><dd>{selectedDates.length} × {item.hoursPerClass} = {selectedDates.length * item.hoursPerClass} ак. ч.</dd></div></dl>
                <p aria-live="polite">В реестре останется {hoursLeft} ак. ч.
                    {hoursLeft >= item.hoursPerClass && " Можно продолжить размещение в другое время."}
                    {hoursLeft > 0 && hoursLeft < item.hoursPerClass && " Этого меньше, чем нужно на одно занятие."}</p>
            </>}
            {error && <p role="alert">{error}</p>}
        </PlacementPreview>}
        {detail && <Dialog open onOpenChange={open => {if (!open) close();}}><DialogContent className="max-h-[90dvh] overflow-y-auto" aria-describedby={undefined}>
            <DialogHeader><DialogTitle>{confirmRemoval ? "Снять серию с сетки?" : detail[0].subject?.name}</DialogTitle></DialogHeader>
            <p>{eventTime(detail[0])} · {detail[0].details!.audiences.map(audienceName).join(", ")} · {weekName(detail[0].recurrence)}</p>
            <p>{detail.map(e => dateLabel(e.details!.date)).join(" · ")}</p>
            {detail[0].departmentId > 0 && detail[0].status === EventStatus.DRAFT && <>
                {confirmRemoval && <p>Будут сняты все оставшиеся черновики серии, включая даты за пределами выбранного периода. Аудитории и преподаватели освободятся.</p>}
                <button className="stage-button" disabled={busy} onClick={() => confirmRemoval ? void apply() : setConfirmRemoval(true)}>{confirmRemoval ? "Снять всю серию" : "Снять с сетки"}</button>
                {openDepartment && allowed.includes(detail[0].departmentId) && <button className="stage-button" onClick={() => openDepartment(detail[0].seriesId || detail[0].id, detail[0].departmentId)}>Открыть на кафедре</button>}</>}
            <Link to={{ pathname: ROUTE.SCHEDULA, search: new URLSearchParams({ from: detail[0].details!.date, to: detail[0].details!.date, view: "all" }).toString(), hash: new URLSearchParams({ event: detail[0].id }).toString() }}>Открыть в календаре</Link>
            {error && <p role="alert">{error}</p>}</DialogContent></Dialog>}
    </section>;
}

function PlacementPreview({ title, children, busy, canApply, onClose, onApply }: {
    title: string; children: React.ReactNode; busy: boolean; canApply: boolean; onClose: () => void; onApply?: () => void;
}) {
    const returnFocus = useRef<HTMLElement | null>(null);
    return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
        <DialogPortal>
            <DialogOverlay className="stage-placement-overlay" />
            <DialogPrimitive.Content className="stage-placement-dialog" aria-describedby={undefined}
                onOpenAutoFocus={() => { returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; }}
                onCloseAutoFocus={() => { returnFocus.current?.focus({ preventScroll: true }); }}>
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
