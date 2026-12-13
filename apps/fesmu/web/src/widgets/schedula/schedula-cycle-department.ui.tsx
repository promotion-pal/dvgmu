import { useRef, useState, type MouseEvent } from "react";
import { ConnectError } from "@connectrpc/connect";
import { toast } from "sonner";
import type { Event, Term } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import type { Cycle, CyclesFetchResponse, ResourceOption } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { CommonServiceError } from "@/shared/components/state";
import { Badge } from "@/shared/ui/badge";
import { Checkbox } from "@/shared/ui/checkbox";
import { Input } from "@/shared/ui/input";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { schedulaClient } from "./schedula.api";
import { usePlannerQuery } from "./schedula-planner.fn";
import { audienceName, roomCapacityLabel } from "./schedula-planner.utils";
import { eventTime, roomLabel } from "./schedula.utils";
import { assignCycleResource, commonCycleDates, cycleDayDates, jointCycleResources, sameCycleResources, peakCycleAttendance, type CycleResourceInput } from "./schedula-cycles.utils";
import { SchedulaTransferDialog } from "./schedula-transfer-request.ui";
import { SchedulaRoomAllocations } from "./schedula-room-allocations.ui";

type Kind = "teacher" | "rooms";
type Choice = { id: string; label: string; capacity?: number };
type Target = { kind: Kind; day?: string; suggestedRoom?: string };
type Assignment = { cycle: { id: string; revision: number }; resources: CycleResourceInput };
const dateFormat = new Intl.DateTimeFormat("ru-RU", { day: "2-digit", month: "2-digit", weekday: "short", timeZone: "UTC" });
const shortDateFormat = new Intl.DateTimeFormat("ru-RU", { day: "2-digit", month: "2-digit", timeZone: "UTC" });
const kindLabel = { teacher: "Преподаватель", rooms: "Аудитории" };
const toDate = (date: string) => dateFormat.format(new Date(date + "T00:00:00Z"));
const audiences = (cycle: Cycle) => cycle.days[0]?.event?.details?.audiences.map(audienceName).join(", ");

export function SchedulaCycleDepartment({ data, term, departmentId, version, params, update, reload }: {
    data: CyclesFetchResponse; term: Term; departmentId: number; version: number; params: URLSearchParams;
    update: (values: Record<string, string>) => void; reload: () => void;
}) {
    const [selected, setSelected] = useState<string[]>([]);
    const [jointCycleId, setJointCycleId] = useState<string>();
    const [transfer, setTransfer] = useState<{ cycle: Cycle; event: Event; whole: boolean }>();
    const rows = [...data.cycles].sort((a, b) => Number(a.confirmed) - Number(b.confirmed) || (a.days[0]?.event?.details?.date ?? "").localeCompare(b.days[0]?.event?.details?.date ?? ""));
    const chosen = rows.find(c => c.id === params.get("cycle"));
    const row = chosen ?? rows[0];
    const joint = !!chosen && chosen.id === jointCycleId;
    const related = row ? rows.filter(c => c.id !== row.id && commonCycleDates([row, c]).length > 0) : [];
    const selectedCycles: Cycle[] = [];
    for (const id of joint ? selected : []) {
        const cycle = related.find(c => c.id === id);
        if (row && cycle && commonCycleDates([row, ...selectedCycles, cycle]).length > 0) selectedCycles.push(cycle);
    }
    const visible = joint ? rows.filter(c => c.id === row?.id || selectedCycles.includes(c) ||
        !!row && related.includes(c) && commonCycleDates([row, ...selectedCycles, c]).length > 0) : rows;
    const request = usePlannerQuery(schedulaClient.cyclesFetch, row ? { termId: term.id, departmentId, cycleId: row.id } : undefined, version);
    const focus = request?.data?.cycles.find(c => c.id === row?.id);
    const subjects = new Map(data.subjects.map(s => [s.id, s.name]));
    const title = (c: Cycle) => subjects.get(c.workload?.subjectId ?? "") ?? c.days[0]?.event?.subject?.name ?? "Цикл";
    const toggle = (id: string) => {
        const ids = selectedCycles.map(c => c.id);
        setSelected(ids.includes(id) ? ids.filter(i => i !== id) : [...ids, id]);
    };
    const refresh = () => { reload(); setSelected([]); };
    return <div className="stage-layout cycle-layout">
        <aside className="stage-panel">
            <h2>Циклы кафедры</h2>
            <div className="stage-palette">{visible.map(c => {
                const dates = cycleDayDates(c);
                const labels = dates.map(date => shortDateFormat.format(new Date(date + "T00:00:00Z")));
                const checked = c.id === row?.id || selectedCycles.includes(c);
                return <div key={c.id} className="cycle-list-row">
                    {joint && <Checkbox checked={checked} disabled={c.id === row?.id || !checked && selectedCycles.length >= 49}
                        onCheckedChange={() => toggle(c.id)} aria-label={`Выбрать цикл ${title(c)} ${audiences(c)}`} />}
                    <div className="stage-choice cycle-list-card">
                        <button type="button" className="grid min-w-0 content-center gap-[3px] text-left"
                            aria-pressed={c.id === row?.id} onClick={() => {
                                if (c.id !== chosen?.id) {
                                    setJointCycleId(undefined);
                                    setSelected([]);
                                    update({ cycle: c.id });
                                }
                            }}>
                            <strong>{title(c)}</strong>
                            <span>{audiences(c)}</span>
                            {labels.length > 0 && <small title={labels.join(", ")}>{labels.length === 1 ? labels[0] : `${labels[0]}–${labels.at(-1)}`}</small>}
                            {c.confirmed ? <small>Ресурсы назначены</small> : <Badge variant="destructive" className="h-auto max-w-full whitespace-normal text-left">Ресурсы не назначены</Badge>}
                        </button>
                        {c.id === chosen?.id && (joint || related.length > 0) &&
                            <Button type="button" size="xs" variant="outline" aria-pressed={joint}
                                onClick={() => { setJointCycleId(joint ? undefined : c.id); setSelected([]); }}>Совместить</Button>}
                    </div>
                </div>;
            })}</div>
            {rows.length === 0 && <p className="text-sm text-muted-foreground">Отдел расписания ещё не передал циклы.</p>}
        </aside>
        {request?.error ? <CommonServiceError service="schedula" hint={request.error} onRetry={reload} /> :
            focus && request?.data ? <AssignmentPanel key={focus.id + "/" + focus.revision} cycle={focus}
                data={request.data} version={version} retry={reload} departmentId={departmentId} title={title(focus)} selected={selectedCycles}
                onTransfer={(cycle, event, whole) => setTransfer({ cycle, event, whole })} reload={refresh} /> :
                row && <p role="status">Загружаем дни и ресурсы цикла…</p>}
        {transfer && <SchedulaTransferDialog event={transfer.event} departmentId={departmentId} seriesDates={cycleDayDates(transfer.cycle)} wholeCycle={transfer.whole}
            onClose={() => setTransfer(undefined)} onSubmitted={() => { setTransfer(undefined); refresh(); }} />}
    </div>;
}

function effective(resources: CycleResourceInput, kind: Kind, eventId?: string): string[] {
    const day = resources.overrides?.find(o => o.eventId === eventId);
    if (kind === "rooms") return day?.rooms?.ids ?? resources.roomIds ?? [];
    const teacher = day?.instructorId ?? resources.instructorId;
    return teacher ? [teacher] : [];
}

function AssignmentPanel({ cycle, data, departmentId, title, selected, version, retry, onTransfer, reload }: {
    cycle: Cycle; data: CyclesFetchResponse; departmentId: number; title: string; selected: Cycle[];
    version: number; retry: () => void; onTransfer: (cycle: Cycle, event: Event, whole: boolean) => void; reload: () => void;
}) {
    const [edits, setEdits] = useState<Record<string, { selection: Target; ids?: string[] }[]>>({});
    const [target, setTarget] = useState<Target>();
    const pickerTrigger = useRef<HTMLButtonElement>(null);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState("");
    const [review, setReview] = useState<{ assignments: Assignment[]; confirmation: string; warnings: string[] }>();
    const teacherChoices = data.instructors.map(t => ({ id: t.id, label: t.name || t.id }));
    const roomChoices = data.rooms.map(r => ({ id: r.id, label: roomLabel(r), capacity: r.capacity }));
    const choices = (kind: Kind): Choice[] => kind === "teacher" ? teacherChoices : roomChoices;
    const label = (kind: Kind, ids: string[]) => ids.map(id => {
        const resource = choices(kind).find(t => t.id === id);
        const name = resource?.label ?? id;
        return kind === "rooms" ? name + " · " + roomCapacityLabel(resource?.capacity) : name;
    }).join(", ");
    const working = [cycle, ...selected].map(item => data.cycles.find(c => c.id === item.id) ?? item);
    const firstDay = working[0].days[0]?.event;
    const confirmed = working.filter(item => item.confirmed);
    const source = working.length > 1 && confirmed.length === 1 ? confirmed[0] : undefined;
    const withEdits = (item: Cycle, base: CycleResourceInput) => (edits[item.id] ?? []).reduce(
        (resources, edit) => assignCycleResource(resources, edit.selection, edit.ids), base);
    const resourcesById = new Map(working.map(item => [item.id, withEdits(item, jointCycleResources(item, source))]));
    const forCycle = (item: Cycle) => resourcesById.get(item.id)!;
    const changed = working.some(item => !sameCycleResources(forCycle(item), item.resources ?? {}));
    const targets = (selection: Target, item: Cycle) => !selection.day || item.days.some(d => d.event?.id === selection.day);
    const proposed = (selection?: Target, ids?: string[]) => working.map(item => ({
        cycle: { id: item.id, revision: item.revision },
        resources: selection && targets(selection, item) ? assignCycleResource(forCycle(item), selection, ids) : forCycle(item),
    }));
    const needOptions = (kind: Kind) => target ? target.kind === kind : working.some(item => !effective(forCycle(item), kind).length);
    const query = usePlannerQuery(schedulaClient.cycleAssign, {
        departmentId, assignments: proposed(), preview: true, assessResources: true,
        instructorOptionsForEvent: needOptions("teacher") ? target?.day ?? "" : undefined,
        roomOptionsForEvent: needOptions("rooms") ? target?.day ?? "" : undefined,
    }, version);
    const preview = query?.version === version ? query : undefined;
    const assessment = preview?.data?.days;
    const problems = (item: Cycle, day: string) => {
        const check = assessment?.[day];
        const resources = forCycle(item);
        return {
            teacher: check?.instructorProblem || (source && !effective(resources, "teacher", day).length ? "Не назначен преподаватель" : ""),
            rooms: check?.roomProblem || (source && !effective(resources, "rooms", day).length ? "Не назначены аудитории" : ""),
        };
    };
    const allProblems = working.flatMap(item => item.days.flatMap(({ event }) => event ? [problems(item, event.id)] : []));
    const blocked = allProblems.some(p => p.teacher || p.rooms);
    const choose = (event: MouseEvent<HTMLButtonElement>, next: Target) => {
        pickerTrigger.current = event.currentTarget;
        setTarget(next);
    };

    const affectedEvents = ({ kind, day }: Target) => working.flatMap(item => item.days.flatMap(({ event }) => {
        if (!event) return [];
        if (day) return event.id === day ? [event] : [];
        const override = forCycle(item).overrides?.find(o => o.eventId === event.id);
        const inherits = kind === "teacher" ? override?.instructorId === undefined : override?.rooms === undefined;
        return inherits ? [event] : [];
    }));
    const ratings = (kind: Kind, events: Event[]) => {
        const byDate = new Map<string, ResourceOption[][]>();
        for (const event of events) {
            const date = event.details?.date;
            if (!date) continue;
            const assessments = byDate.get(date) ?? [];
            const options = assessment?.[event.id];
            assessments.push((kind === "teacher" ? options?.instructors : options?.rooms) ?? []);
            byDate.set(date, assessments);
        }
        return scoreChoices(choices(kind), [...byDate.values()]);
    };
    const currentIds = ({ kind, day }: Target) => {
        const item = day ? working.find(c => c.days.some(d => d.event?.id === day)) : working[0];
        const first = effective(item ? forCycle(item) : {}, kind, day);
        const matches = !!day || working.every(item => {
            const ids = effective(forCycle(item), kind);
            return ids.length === first.length && first.every(id => ids.includes(id));
        });
        return { ids: matches ? first : [], mixed: !matches };
    };
    const applyChoice = (selection: Target, ids?: string[]) => {
        const updates = working.filter(item => targets(selection, item));
        setEdits(current => ({ ...current, ...Object.fromEntries(updates.map(item => [
            item.id, [...(current[item.id] ?? []).filter(e => e.selection.kind !== selection.kind || e.selection.day !== selection.day), { selection, ids }],
        ])) }));
        setError("");
        setTarget(undefined);
    };
    const save = async (assignments: Assignment[], confirmation?: string) => {
        setSaving(true); setError("");
        try {
            const response = await schedulaClient.cycleAssign({ departmentId, assignments, preview: confirmation === undefined, confirmation });
            if (confirmation === undefined && response.warnings.length) {
                setReview({ assignments, confirmation: response.confirmation, warnings: response.warnings });
                return;
            }
            if (confirmation === undefined) await schedulaClient.cycleAssign({ departmentId, assignments });
            setReview(undefined);
            setEdits({});
            toast.success("Назначения сохранены");
            reload();
        } catch (cause) {
            setReview(undefined);
            setError(ConnectError.from(cause).rawMessage);
        } finally {
            setSaving(false);
        }
    };
    const targetEvents = target ? affectedEvents(target) : [];
    return <section className="stage-panel min-w-0 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
            <div><h2>{title}</h2><p className="text-sm text-muted-foreground">{audiences(cycle)}</p></div>
            <div className="flex flex-wrap gap-2">
                {firstDay && <Button variant="outline" onClick={() => onTransfer(cycle, firstDay, true)}>Перенос цикла</Button>}
                <Button disabled={saving || !changed || !preview?.data || blocked} onClick={() => void save(proposed())}>Сохранить назначения</Button>
            </div>
        </div>
        {selected.length > 0 && <p role="status">Выбрано циклов · {working.length}</p>}
        {source && <p className="text-sm text-muted-foreground">Для совместного проведения подставлены ресурсы размещённого цикла. Отдельные назначения на дни сохранены.</p>}
        {!preview && <p role="status">Проверяем назначения…</p>}
        {preview?.error && <CommonServiceError service="schedula" hint={preview.error} onRetry={retry} />}
        <div className="grid gap-3 sm:grid-cols-2 sm:gap-y-1">{(["teacher", "rooms"] as const).map(kind => {
            const selection = { kind };
            const { ids, mixed } = currentIds(selection);
            const events = affectedEvents(selection);
            const options = ratings(kind, events);
            const required = peakCycleAttendance(events, assessment);
            const suggestion = options.find(option => option.available > 0 && (kind === "teacher" ||
                option.capacity !== undefined && required !== undefined && option.capacity >= required));
            return <div className="grid content-start gap-1 sm:row-span-2 sm:grid-rows-subgrid" key={kind}>
                <ResourceButton label={kind === "teacher" ? "Преподаватель по умолчанию" : "Аудитории по умолчанию"}
                    problem={allProblems.find(p => p[kind])?.[kind]} value={mixed ? "Разные назначения" : label(kind, ids)} onClick={e => choose(e, selection)} disabled={saving} />
                {!ids.length && !mixed && suggestion && <Button variant="ghost" size="sm" disabled={saving}
                    className={`signal ${suggestion.available === suggestion.total && !suggestion.warnings.length ? "green" : "yellow"} h-auto justify-start whitespace-normal text-left`}
                    onClick={e => {
                        if (kind === "rooms") choose(e, { ...selection, suggestedRoom: suggestion.id });
                        else applyChoice(selection, [suggestion.id]);
                    }}>
                    Предложение · {suggestion.label}
                    {kind === "rooms" ? ` · ${roomCapacityLabel(suggestion.capacity)} · ${suggestion.available} из ${suggestion.total} дат` :
                        suggestion.status && ` · ${suggestion.status}`}
                </Button>}
            </div>;
        })}</div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <h3 className="font-semibold">Дни цикла</h3>
        <div className="cycle-scroll" role="region" aria-label="Дни цикла" tabIndex={0}>
            <table className="cycle-table cycle-days"><thead><tr><th scope="col">Дата</th><th scope="col">Преподаватель</th><th scope="col">Аудитории</th>
                <th scope="col" className="cycle-transfer-cell" aria-label="Перенос" /></tr></thead>
                <tbody>{working.flatMap(item => item.days.map(day => {
                    const e = day.event;
                    if (!e?.details) return null;
                    const resources = forCycle(item);
                    const teacher = effective(resources, "teacher", e.id);
                    const rooms = effective(resources, "rooms", e.id);
                    const problem = problems(item, e.id);
                    const signal = !assessment ? "" : !teacher.length || !rooms.length || problem.teacher || problem.rooms ? "red" :
                        assessment[e.id]?.warnings.length ? "yellow" : "green";
                    const override = resources.overrides?.find(o => o.eventId === e.id);
                    return <tr key={e.id}>
                        <th scope="row"><time dateTime={e.details.date} title={problem.teacher || problem.rooms || assessment?.[e.id]?.warnings.join(" · ") || undefined}
                            className={"cycle-date signal " + signal}>
                            {toDate(e.details.date)}</time>{working.length > 1 && <small className="block">{audiences(item)}</small>}<small className="block text-muted-foreground">{eventTime(e.details.startMinute, e.details.durationMinutes)}</small></th>
                        <td><ResourceButton label="Преподаватель" problem={problem.teacher} value={label("teacher", teacher)}
                            inherited={override?.instructorId === undefined} onClick={event => choose(event, { kind: "teacher", day: e.id })} disabled={saving} /></td>
                        <td><ResourceButton label="Аудитории" problem={problem.rooms} value={label("rooms", rooms)}
                            inherited={override?.rooms === undefined} onClick={event => choose(event, { kind: "rooms", day: e.id })} disabled={saving} /></td>
                        <td className="cycle-transfer-cell"><Button size="sm" variant="outline" onClick={() => onTransfer(item, e, false)}
                            aria-label={"Перенос дня " + toDate(e.details.date)}>Перенос</Button></td>
                    </tr>;
                }))}</tbody></table>
        </div>
        {target && <ResourcePicker key={[target.kind, target.day].join("/")} kind={target.kind} day={target.day}
            checking={!assessment} checkError={preview?.error} rated={ratings(target.kind, targetEvents)} current={target.suggestedRoom ? [target.suggestedRoom] : currentIds(target).ids}
            required={peakCycleAttendance(targetEvents, assessment)}
            affectedEvents={targetEvents} joint={working.length > 1}
            previewRooms={ids => ({ departmentId, assignments: proposed(target, ids), preview: true, assessResources: true })}
            onChoose={ids => applyChoice(target, ids)}
            onClose={() => setTarget(undefined)} restoreFocus={() => pickerTrigger.current?.focus()} />}
        {review && <Dialog open onOpenChange={open => { if (!open && !saving) setReview(undefined); }}>
            <DialogContent data-schedula><DialogHeader><DialogTitle>Подтвердите назначения</DialogTitle>
                <DialogDescription>Проверьте предупреждения перед сохранением.</DialogDescription></DialogHeader>
                <ul className="grid max-h-60 list-disc gap-1 overflow-y-auto ps-5 text-sm">{review.warnings.map(w => <li key={w}>{w}</li>)}</ul>
                <DialogFooter><Button variant="outline" disabled={saving} onClick={() => setReview(undefined)}>Вернуться</Button>
                    <Button disabled={saving} onClick={() => void save(review.assignments, review.confirmation)}>Подтвердить</Button></DialogFooter>
            </DialogContent>
        </Dialog>}
    </section>;
}

function ResourceButton({ label, value, problem, inherited, onClick, disabled }: {
    label: string; value: string; problem?: string; inherited?: boolean; onClick: (event: MouseEvent<HTMLButtonElement>) => void; disabled: boolean;
}) {
    return <button type="button" className={"stage-choice w-full" + (problem ? " signal red" : "")} aria-label={[label, value || "выбрать", problem].filter(Boolean).join(" · ")}
        aria-haspopup="dialog" disabled={disabled} onClick={onClick}>
        <small>{label}{inherited && value ? " по умолчанию" : ""}</small><strong>{value || "Выбрать"}</strong>
        {problem && <small className="whitespace-pre-line">{problem}</small>}
    </button>;
}

function scoreChoices(choices: Choice[], days: ResourceOption[][][]) {
    return choices.map(choice => {
        const byDate = days.map(assessments => assessments.map(options => options.find(o => o.id === choice.id)));
        const options = byDate.flat().filter(o => o !== undefined);
        const free = options.filter(o => !o.blocker);
        const availableDates = byDate.filter(assessments => assessments.every(o => o && !o.blocker));
        const available = availableDates.length;
        const shared = availableDates.filter(assessments => assessments.some(o => o?.warning)).length;
        const unavailable = byDate.filter(assessments => assessments.some(o => o?.blocker)).length;
        const status = [
            shared > 0 && `Одновременно занят на другой паре в ${shared} из ${days.length} дат`,
            unavailable > 0 && `Недоступен в ${unavailable} из ${days.length} дат`,
        ].filter(Boolean).join(" · ");
        const warnings = [...new Set(options.flatMap(o => [o.blocker, o.warning]).flatMap(message => message.split("\n")).filter(Boolean))];
        const gap = free.reduce((n, o) => n + o.gaps.reduce((sum, g) => sum + (g.before ?? 0) + (g.after ?? 0), 0), 0);
        return { ...choice, available, total: days.length, gap, status, warnings };
    }).sort((a, b) => b.available - a.available || a.warnings.length - b.warnings.length || a.gap - b.gap || a.label.localeCompare(b.label, "ru"));
}

function ResourcePicker({ kind, day, checking, checkError, rated, current, required, affectedEvents, joint, previewRooms, onChoose, onClose, restoreFocus }: {
    kind: Kind; day?: string; checking: boolean; checkError?: string; rated: ReturnType<typeof scoreChoices>; current: string[]; onChoose: (ids?: string[]) => void;
    required?: number; affectedEvents: Event[]; joint: boolean;
    previewRooms: (ids: string[]) => { departmentId: number; assignments: Assignment[]; preview: true; assessResources: true };
    onClose: () => void; restoreFocus: () => void;
}) {
    const [picked, setPicked] = useState(current);
    const [search, setSearch] = useState("");
    const best = rated[0];
    const capacity = rated.reduce((total, option) => total + (picked.includes(option.id) ? option.capacity ?? 0 : 0), 0);
    const preview = usePlannerQuery(schedulaClient.cycleAssign, kind === "rooms" && picked.length > 0 ? previewRooms(picked) : undefined);
    const roomProblems = [...new Set(affectedEvents.map(e => preview?.data?.days[e.id]?.roomProblem).filter(Boolean))];
    const allocations = affectedEvents.flatMap(e => {
        const rooms = preview?.data?.days[e.id]?.roomAllocations;
        return rooms?.length && e.details ? [{ key: e.id, date: e.details.date, rooms,
            audience: joint ? e.details.audiences.map(audienceName).join(", ") : undefined }] : [];
    });
    const singleRoom = required !== undefined ? rated.find(r =>
        picked.includes(r.id) && r.total > 0 && r.available === r.total && (r.capacity ?? 0) >= required) : undefined;
    return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
        <DialogContent data-schedula className="max-h-[90dvh] overflow-y-auto sm:max-w-lg" onCloseAutoFocus={event => { event.preventDefault(); restoreFocus(); }}>
            <DialogHeader><DialogTitle>{kindLabel[kind]}</DialogTitle><DialogDescription>
                {day ? "Назначение на выбранный день." : "Общий выбор применяется к дням без отдельного назначения."}
            </DialogDescription></DialogHeader>
            {kind === "rooms" && <p className="text-sm text-muted-foreground">Доступность в списке указана для одной аудитории. Выбранные аудитории проверяются вместе.</p>}
            <Input aria-label="Поиск ресурса" placeholder="Поиск"
                value={search} onChange={e => setSearch(e.target.value)} />
            <div className="grid max-h-66 gap-1 overflow-y-auto pe-1">
                {checking && <p role="status">{checkError || "Проверяем доступность ресурсов…"}</p>}
                {!checking && rated.filter(r => r.label.toLowerCase().includes(search.toLowerCase())).map(r => {
                    const signal = !r.total ? "" : !r.available ? " signal red" :
                        r.available < r.total || r.warnings.length || day && r.gap > best.gap ? " signal yellow" : " signal green";
                    const content = <><strong>{r.label}</strong>
                        {kind === "rooms" && <small>{roomCapacityLabel(r.capacity)}</small>}
                        {kind === "teacher" && <small>{r.status || (r.available ? "Можно назначить на этот цикл" : "Нет доступных дат для назначения")}</small>}
                        {r.warnings.length > 0 && <small className="whitespace-pre-line">{r.warnings.join("\n")}</small>}</>;
                    return kind === "teacher" ? <button type="button" className={"stage-choice" + signal} key={r.id}
                        aria-pressed={picked.includes(r.id)} disabled={!r.available} onClick={() => onChoose([r.id])}>{content}</button>
                        : <label key={r.id} className={"stage-choice" + signal}><span className="flex items-start gap-2">
                            <Checkbox checked={picked.includes(r.id)} onCheckedChange={() => setPicked(picked.includes(r.id) ? picked.filter(id => id !== r.id) : [...picked, r.id])} />
                            <span className="grid gap-1">{content}</span></span></label>;
                })}
            </div>
            {kind === "rooms" && <div className="space-y-1 text-sm" aria-live="polite">
                <p>{required === undefined ? "Численность групп не указана" : `Требуется мест · ${required}`}
                    {picked.length > 0 && ` · Вместимость выбранных · ${capacity}`}</p>
                {preview?.data && !roomProblems.length && <p>Выбранные аудитории подходят.</p>}
                {roomProblems.map(problem => <p role="alert" key={problem} className="text-destructive">{problem}</p>)}
                {preview?.error && <p role="alert" className="text-destructive">{preview.error}</p>}
                {!!preview?.data?.warnings.length && <ul className="list-disc ps-4 text-muted-foreground">
                    {preview.data.warnings.map(w => <li key={w}>{w}</li>)}</ul>}
            </div>}
            {kind === "rooms" && picked.length > 1 && <SchedulaRoomAllocations allocations={allocations} singleRoom={singleRoom}
                onKeepRoom={id => setPicked([id])} />}
            <DialogFooter>
                <Button variant="ghost" onClick={() => onChoose([])}>Без назначения</Button>
                {day && <Button variant="outline" onClick={() => onChoose()}>По умолчанию</Button>}
                {kind === "rooms" && <Button disabled={picked.length === 0 || !preview?.data || roomProblems.length > 0}
                    onClick={() => onChoose(picked)}>Выбрать</Button>}
            </DialogFooter>
        </DialogContent>
    </Dialog>;
}
