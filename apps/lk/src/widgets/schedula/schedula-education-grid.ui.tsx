import { useEffect, useRef, useState } from "react";
import { ArrowLeftRightIcon, ArrowUpRightIcon, ChevronDownIcon } from "lucide-react";
import { Button } from "@/widgets/schedula/shared/ui/button";
import type { Event } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import type { GroupDay, WorkloadItem } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { schedulaClient } from "./schedula.api";
import { matchedWorkload, workloadCandidates, type EducationBlock } from "./schedula-education-blocks.utils";
import { educationCells, educationStarts, subjectColor, type EducationFlow } from "./schedula-education-grid.utils";
import { teachingDayEnd } from "./schedula-placement.utils";
import { usePlannerQuery } from "./schedula-planner.fn";
import { audienceName, eventTime, weekdayOf, weekdays, weekName, windowLength } from "./schedula-planner.utils";
import { dateLabel, eventRoomsLabel, eventTypes, timeLabel, workloadDragType } from "./schedula.utils";
import "./schedula-education-grid.css";

async function additionalWorkloads(ids: string[], options: { signal: AbortSignal }) {
    return Promise.allSettled(ids.map(eventId => schedulaClient.eventWorkloadFetch({ eventId }, options)));
}

function BookedCell({ block, start, groups, selected, version, onOpen }: {
    block: EducationBlock; start: number; groups: string[]; selected: WorkloadItem[]; version: number;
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
    const summary = block.dates.size === 1 ? dateLabel(info.date) : "Дат " + block.dates.size;
    const tone = matched.length ? " signal purple" : warnings.length ? " signal red" : "";
    const audience = info.audiences.filter(a => groups.includes(a.group)).map(audienceName).join(", ");
    const rooms = new Set(block.series.flatMap(series => series.map(e => eventRoomsLabel(e))));
    const room = rooms.size === 1 ? eventRoomsLabel(event) : "Разные аудитории";
    return <button className={"stage-booked" + tone} style={subjectColor(info.subjectId)}
        title={[event.subject?.name, eventTypes[info.type], eventTime(event), audience, block.series.length === 1 && weekName(event.recurrence), summary, room].filter(Boolean).join(" · ")}
        onClick={e => onOpen(e.currentTarget)}>
        {info.startMinute !== start && <span className="stage-flow-time">с {timeLabel(info.startMinute!)}</span>}
        <strong>{event.subject?.name}</strong>
        {!!matched.length && <small className="font-semibold">{matched.length === selected.length ? "Занятие уже в расписании" :
            "Уже в расписании для " + matched.flatMap(row => row.audiences.map(audienceName)).join(", ")}</small>}
        {failed && <small>Не удалось проверить нагрузку</small>}
        {warnings.map(w => <small key={w}>⚠ {w}</small>)}
        <small>{summary}{room && " · " + room}</small>
        <span className="sr-only"><small>{audience} · {eventTypes[info.type]} · {eventTime(event)}</small></span>
    </button>;
}

export interface FlowBoard {
    flows: EducationFlow[];
    overview: boolean;
    events: Event[];
    openFlow: (flow: EducationFlow) => void;
    scale: number;
}

interface Props extends FlowBoard {
    days: GroupDay[];
    selected: WorkloadItem[];
    customStart?: number;
    version: number;
    remaining: number;
    onOpen: (block: EducationBlock, trigger: HTMLButtonElement) => void;
    onPlace: (weekday: number, start: number, trigger: HTMLButtonElement) => void;
    onDrop: (id: string, targets: string[], weekday: number, start: number) => void;
}

function WeekdayNavigation({ grid, courses, expand }: {
    grid: React.RefObject<HTMLDivElement | null>; courses: number[]; expand: (key: string) => void;
}) {
    const [course, setCourse] = useState(courses[0]);
    const [weekday, setWeekday] = useState(1);
    const [overflows, setOverflows] = useState(false);
    useEffect(() => {
        const container = grid.current!;
        const tables = Array.from(container.querySelectorAll("table"));
        const track = () => {
            const top = container.getBoundingClientRect().top + container.clientTop;
            const table = tables.findLast(t => t.getBoundingClientRect().top <= top + 2) ?? tables[0];
            if (!table) return;
            const line = top + table.tHead!.offsetHeight + 4;
            const atEnd = container.scrollTop > 0 && container.scrollHeight - container.clientHeight - container.scrollTop < 2;
            const current = atEnd ? table.tBodies.length : Array.from(table.tBodies).filter(day => day.getBoundingClientRect().top <= line).length;
            setCourse(Number(table.dataset.course));
            setWeekday(Math.max(1, current));
        };
        const resize = new ResizeObserver(() => {
            setOverflows(container.scrollWidth > container.clientWidth);
            track();
        });
        resize.observe(container);
        for (const table of tables) resize.observe(table);
        container.addEventListener("scroll", track);
        return () => {
            resize.disconnect();
            container.removeEventListener("scroll", track);
        };
    }, [grid, courses]);

    const jump = (target: number, day: number) => {
        expand(target + "-" + day);
        requestAnimationFrame(() => {
            const container = grid.current;
            const table = container?.querySelector<HTMLTableElement>(`table[data-course="${target}"]`);
            if (!container || !table) return;
            if (target !== course) container.scrollLeft = 0;
            container.scrollTop += table.tBodies[day - 1].getBoundingClientRect().top - container.getBoundingClientRect().top
                - container.clientTop - table.tHead!.offsetHeight;
        });
    };
    return <nav className="stage-flow-days" aria-label="Переход по дням недели">
        {courses.length > 1 && <select aria-label="Перейти к курсу" value={course} onChange={e => jump(Number(e.target.value), 1)}>
            {courses.map(c => <option key={c} value={c}>{c} курс</option>)}
        </select>}
        {weekdays.slice(1).map((name, i) => <Button key={name} type="button" title={name} aria-label={name}
            className="dark:aria-[current=location]:border-brand" size="icon" variant={weekday === i + 1 ? "default" : "ghost"}
            aria-current={weekday === i + 1 ? "location" : undefined} onClick={() => jump(course, i + 1)}>
            {["Пн", "Вт", "Ср", "Чт", "Пт", "Сб"][i]}
        </Button>)}
        {overflows && <span className="flex items-center gap-2 text-sm text-muted-foreground">
            <ArrowLeftRightIcon className="size-4 shrink-0" aria-hidden />Сетку можно прокручивать по горизонтали
        </span>}
    </nav>;
}

export function EducationGrid({ flows, overview, events, days, selected, version, remaining, customStart, onOpen, onPlace, onDrop, openFlow, scale }: Props) {
    const [closed, setClosed] = useState<string[]>([]);
    const grid = useRef<HTMLDivElement>(null);
    const expand = (key: string) => setClosed(prev => prev.includes(key) ? prev.filter(k => k !== key) : prev);
    const courses = [...new Set(flows.map(flow => flow.course))];
    const active = new Set(selected.flatMap(item => item.audiences.map(a => a.group)));
    const visible = new Set(flows.flatMap(f => f.groups));
    const byId = new Map(events.filter(e => e.details!.audiences.some(a => visible.has(a.group))).map(e => [e.id, e]));
    for (const day of days) for (const event of day.events) byId.set(event.id, event);
    const byDay = weekdays.map(() => [] as Event[]);
    for (const event of byId.values()) byDay[weekdayOf(event.details!.date)].push(event);
    const minimum = Math.min(...days.flatMap(day => day.slots.filter(s => !s.blocker &&
        (educationStarts.includes(s.start) || day.bestStart === s.start || customStart === s.start)).map(s => s.idle)));
    const slot = (day: GroupDay, start: number, label: string, column?: { group: string; index: number }) => {
        const s = day.slots.find(s => s.start === start);
        const tone = !s ? "" : s.blocker ? "red" : s.idle === minimum ? "green" : "yellow";
        const unplaced = remaining - (s?.availableCount ?? 0) * selected[0].hoursPerClass;
        const detail = s?.blocker || (s && "Окна " + windowLength(s.idle) + (unplaced > 0 ? " · останется " + unplaced + " ак. ч." : ""));
        return <button key={start} data-start={start} className={tone ? "stage-flow-slot signal " + tone : "stage-flow-slot"} title={detail}
            style={column && { gridColumn: column.index + 1 }}
            aria-label={[weekdays[day.weekday], label === "+" ? "Поставить" : label, column?.group, timeLabel(start), detail].filter(Boolean).join(" · ")}
            onClick={e => onPlace(day.weekday, start, e.currentTarget)}>
            <span>{label} <span className="font-mono">{timeLabel(start)}</span></span>
            {s && !s.blocker && <small>Окна {windowLength(s.idle)}{s.availableCount !== undefined && ` · дат ${s.availableCount}/${day.dates.length}`}</small>}
            {s?.blocker && <small>Недоступно</small>}
        </button>;
    };
    return <>
        <div ref={grid} role="region" className={"stage-flow-scroll" + (overview ? " is-overview" : "")} tabIndex={0} aria-label={overview ? "Общая сетка" : "Сетка потока"}>
        {courses.map(course => {
            const bands = flows.filter(flow => flow.course === course);
            const groups = bands.flatMap(f => f.groups);
            const edges = new Set(bands.map(f => f.groups[0]));
            const width = scale ? (overview ? 6.25 : 7) * scale / 100 : 3.5;
            return <table key={course} data-course={course} className={scale ? "stage-flow-table" : "stage-flow-table is-fit"}
                aria-label={`${course} курс`} style={{ minWidth: `${4.75 + groups.length * width}rem`, fontSize: `${Math.max(.875, .875 * scale / 100)}rem` }}>
                <colgroup><col style={{ width: "4.75rem" }} /></colgroup>
                {bands.map(flow => <colgroup key={flow.id} span={flow.groups.length} />)}
                <thead><tr><th scope="col">{course} курс</th>{bands.map(flow => <th key={flow.id} scope="colgroup" colSpan={flow.groups.length} className="stage-flow-edge">
                    <button onClick={() => openFlow(flow)} title={`Открыть ${flow.faculty} · ${course} курс · ${flow.number} поток`}>
                        {flow.faculty} · {flow.number} поток {overview && <ArrowUpRightIcon className="inline size-3" />}
                    </button></th>)}</tr>
                    <tr><th scope="col">Время</th>{groups.map(group => <th key={group} scope="col" className={edges.has(group) ? "stage-flow-edge" : ""}
                        data-selected={active.has(group)}>{group}</th>)}</tr>
                </thead>
                {weekdays.slice(1).map((name, i) => {
                    const weekday = i + 1;
                    const key = course + "-" + weekday;
                    const expanded = !closed.includes(key);
                    const day = days.find(d => d.weekday === weekday);
                    const canPlace = day && groups.some(g => active.has(g));
                    const lessons = byDay[weekday].filter(e => e.details!.audiences.some(a => (!a.course || a.course === course) && groups.includes(a.group)));
                    return <tbody key={key}>
                        <tr className="stage-flow-day"><th colSpan={groups.length + 1} scope="rowgroup">
                            <div><button aria-expanded={expanded} onClick={() => expanded ? setClosed([...closed, key]) : expand(key)}>
                                <ChevronDownIcon className={expanded ? "size-4" : "size-4 -rotate-90"} />{name}
                            </button>
                            {canPlace && expanded && day.bestStart !== undefined && slot(day, day.bestStart, "Автовыбор")}
                            {canPlace && expanded && customStart !== undefined && customStart !== day.bestStart && slot(day, customStart, "Своё время")}</div>
                        </th></tr>
                        {expanded && educationCells(lessons, groups).map((cells, r) => {
                            const start = educationStarts[r];
                            return <tr key={start}><th scope="row">{timeLabel(start)}<small>{timeLabel(start + 100)}</small></th>
                                {cells.map(({ col, width, height, lessons }) => {
                                    const group = groups[col];
                                    const targets = groups.slice(col, col + width);
                                    const selectedTargets = overview ? [] : targets.filter(g => active.has(g));
                                    const column = width > 1 && selectedTargets.length === 1
                                        ? { group: selectedTargets[0], index: targets.indexOf(selectedTargets[0]) } : undefined;
                                    const slots = day && selectedTargets.length > 0 && Array.from({ length: height }, (_, k) =>
                                        slot(day, educationStarts[r + k], "+", column));
                                    return <td key={group} colSpan={width} rowSpan={height} className={edges.has(group) ? "stage-flow-edge" : ""}
                                        onDragOver={e => { if (!overview && e.dataTransfer.types.includes(workloadDragType)) e.preventDefault(); }}
                                        onDrop={e => {
                                            e.preventDefault();
                                            const id = e.dataTransfer.getData(workloadDragType);
                                            if (!id || overview) return;
                                            const button = (e.target as Element).closest<HTMLButtonElement>("button[data-start]");
                                            if (button) return onDrop(id, selectedTargets, weekday, Number(button.dataset.start));
                                            if (width === 1) return onDrop(id, targets, weekday, start);
                                            const rect = e.currentTarget.getBoundingClientRect();
                                            const index = Math.floor((e.clientX - rect.left) * width / rect.width);
                                            onDrop(id, [targets[Math.max(0, Math.min(index, width - 1))]], weekday, start);
                                        }}>
                                        {lessons.map(block => <BookedCell key={block.first.id} block={block} start={start} groups={groups}
                                            selected={selected} version={version} onOpen={trigger => onOpen(block, trigger)} />)}
                                        {slots && column ? <div className="mt-0.5 grid gap-x-[5px]" style={{ gridTemplateColumns: `repeat(${width}, minmax(0, 1fr))` }}>
                                            {slots}
                                        </div> : slots}
                                    </td>;
                                })}</tr>;
                        })}
                    </tbody>;
                })}
                {!overview && <tfoot><tr><th className="font-mono">{timeLabel(teachingDayEnd)}</th><td colSpan={groups.length}>Конец учебного дня</td></tr></tfoot>}
            </table>;
        })}
        </div>
        <WeekdayNavigation grid={grid} courses={courses} expand={expand} />
    </>;
}
