import { useEffect, useId, useMemo, useState } from "react";
import { ConnectError } from "@connectrpc/connect";
import type { CatalogFetchResponse, WorkloadItem } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { EventType } from "@fesmu/contract/schedula/enum/schedule.enum_pb";
import { SchedulaLecture } from "./schedula-lecture.ui";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { CalendarRangeIcon, ChevronDownIcon, ListFilterIcon } from "lucide-react";
import { ROUTE } from "@/shared/config/path";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/shared/ui/dialog";
import { CommonFilterSelect } from "@/shared/components/filter";
import { CommonServiceError } from "@/shared/components/state";
import { schedulaClient } from "./schedula.api";
import { useSchedulaWorkload } from "./schedula.fn";
import { SchedulaPlacement, type WorkloadDrop } from "./schedula-placement.ui";
import { SchedulaRemote } from "./schedula-remote.ui";
import { eventTypes, scheduleDate, today, workloadDragType, workloadSearch } from "./schedula.utils";
import { workloadRemaining } from "./schedula-lecture.utils";
import { WorkloadCompleteBadge } from "./schedula-workload-status.ui";

const workloadKey = (item: WorkloadItem) => item.type === EventType.LECTURE
    ? JSON.stringify([item.subjectId, item.instructorId]) : item.id;

type WorkloadFilters = { termId?: string; subjectId?: string; instructorId?: string; group?: string; level?: string };

function workloadRows(items: WorkloadItem[], { subjectId, instructorId, group, level }: WorkloadFilters) {
    const balances = new Map<string, number>();
    const rows = new Map<string, WorkloadItem>();
    for (const item of items) {
        const key = workloadKey(item);
        balances.set(key, (balances.get(key) ?? 0) + workloadRemaining(item));
        if ((subjectId && item.subjectId !== subjectId) ||
            (instructorId && item.instructorId !== instructorId) ||
            (level && (!item.coursePlanId || item.senior !== (level === "senior"))) ||
            (group && !item.audiences.some((audience) => audience.group === group))) continue;
        if (!rows.has(key)) rows.set(key, item);
    }
    return Array.from(rows, ([key, item]) => ({ key, item, remaining: balances.get(key)! }))
        .sort((a, b) => Number(b.remaining > 0) - Number(a.remaining > 0));
}

export function SchedulaPlanner() {
    const { search, state, key } = useLocation();
    const plannerEntry: string = state?.plannerEntry ?? key;
    const returnSubject: string | undefined = state?.subjectId;
    const navigate = useNavigate();
    const params = new URLSearchParams(search);
    const [catalogState, setCatalogState] = useState<{ canEdit?: boolean; canEditCatalog?: boolean; canPublish?: boolean; catalog?: CatalogFetchResponse; error?: string }>();
    const [version, setVersion] = useState(0);
    const [remoteVersion, setRemoteVersion] = useState(0);
    const [busy, setBusy] = useState(false);
    const [formVersion, setFormVersion] = useState(0);
    const [drop, setDrop] = useState<WorkloadDrop>();
    const [filterHost, setFilterHost] = useState<HTMLDivElement | null>(null);
    const [groupsHost, setGroupsHost] = useState<HTMLDivElement | null>(null);
    const [lectureCollapsed, setLectureCollapsed] = useState(false);
    const groupsId = useId();
    const [workloadFilters, setWorkloadFilters] = useState<WorkloadFilters>({});
    const date = scheduleDate(params.get("from") ?? undefined) ?? today();
    useEffect(() => {
        const controller = new AbortController();
        const load = async () => {
            const { canEdit, canPublish, canEditCatalog } = await schedulaClient.scheduleFetch({ capabilitiesOnly: true, personal: true }, { signal: controller.signal });
            const catalog = canEdit ? await schedulaClient.catalogFetch({ summaryOnly: true }, { signal: controller.signal }) : undefined;
            if (!controller.signal.aborted) setCatalogState({ canEdit, canPublish, canEditCatalog, catalog });
        };
        load().catch((cause: unknown) => {
            if (!controller.signal.aborted) setCatalogState({ error: ConnectError.from(cause).rawMessage });
        });
        return () => controller.abort();
    }, [version]);
    const catalog = catalogState?.catalog;
    const terms = catalog?.catalog?.terms;
    const termParam = params.get("workload");
    const term = termParam ? terms?.find((t) => t.id === termParam) :
        terms?.find((t) => t.dateFrom <= date && date <= t.dateTo) ?? terms?.at(-1);
    const { state: workload, complete, reload: reloadWorkload } = useSchedulaWorkload(term?.id);
    const requested = params.get("workloadItem");
    const items = workload?.items;
    const filters = workloadFilters.termId === term?.id ? workloadFilters : { termId: term?.id };
    const filterCount = [filters.subjectId, filters.instructorId, filters.group, filters.level].filter(Boolean).length;
    const displayItems = items ? workloadRows(items, filters) : [];
    const requestedRow = items?.find((i) => i.id === requested);
    const returnInstructor: string | undefined = state?.instructorId;
    const selected = returnSubject && returnInstructor && state?.termId === term?.id &&
        (requestedRow?.subjectId !== returnSubject || requestedRow?.instructorId !== returnInstructor || requestedRow?.type !== EventType.LECTURE)
        ? items?.find(row => row.type === EventType.LECTURE && row.subjectId === returnSubject && row.instructorId === returnInstructor)
        : requestedRow;
    const lectureSubject = selected?.type === EventType.LECTURE ? selected.subjectId : undefined;
    const lectureChoices = useMemo(() => (items ?? []).filter(row =>
        row.type === EventType.LECTURE && row.subjectId === lectureSubject && row.instructorId === selected?.instructorId), [items, lectureSubject, selected?.instructorId]);

    const selectItem = (id: string, target?: WorkloadDrop) => {
        if (term && items?.some((i) => i.id === id)) {
            setFormVersion(v => v + 1);
            setLectureCollapsed(false);
            setDrop(target);
            navigate({ search: workloadSearch(search, term.id, id) }, { replace: true, state: { plannerEntry } });
        }
    };
    const termFilter = <CommonFilterSelect compact searchable label="Семестр" value={term?.id} disabled={busy || !terms?.length}
        className="w-40 max-w-full" options={(terms ?? []).map((t) => ({ value: t.id, label: t.name }))}
        onChange={(value) => { if (value) navigate({ search: workloadSearch(search, value) }); }} />;
    const workloadFilter = items && <Dialog>
        <DialogTrigger asChild>
            <Button type="button" size="sm" variant="outline" className="text-xs" disabled={busy}>
                <ListFilterIcon />Фильтры нагрузки{filterCount > 0 && ` (${filterCount})`}
            </Button>
        </DialogTrigger>
        <DialogContent aria-describedby={undefined}>
            <DialogHeader><DialogTitle>Фильтры нагрузки семестра</DialogTitle></DialogHeader>
            <div className="grid gap-3">
                <CommonFilterSelect compact searchable label="Дисциплина" value={filters.subjectId} allLabel="Все дисциплины"
                    options={Array.from(new Set(items.map((item) => item.subjectId)), (id) =>
                        ({ value: id, label: catalog?.catalog?.subjects.find((subject) => subject.id === id)?.name ?? id }))}
                    onChange={(subjectId) => setWorkloadFilters({ ...filters, subjectId })} />
                <CommonFilterSelect compact searchable label="Преподаватель" value={filters.instructorId} allLabel="Все преподаватели"
                    options={Array.from(new Set(items.map((item) => item.instructorId)), (id) =>
                        ({ value: id, label: catalog?.instructors.find((instructor) => instructor.id === id)?.name ?? id }))}
                    onChange={(instructorId) => setWorkloadFilters({ ...filters, instructorId })} />
                {items.some((item) => item.coursePlanId) && <CommonFilterSelect compact label="Курсы учебного плана" allLabel="Все курсы" value={filters.level}
                    options={[{ value: "junior", label: "Младшие курсы" }, { value: "senior", label: "Старшие курсы" }]}
                    onChange={(level) => setWorkloadFilters({ ...filters, level })} />}
                <CommonFilterSelect compact searchable label="Группа" value={filters.group} allLabel="Все группы"
                    options={Array.from(new Set(items.flatMap((item) => item.audiences.map((audience) => audience.group))), (group) => ({ value: group, label: group }))}
                    onChange={(group) => setWorkloadFilters({ ...filters, group })} />
            </div>
            <DialogFooter>
                <Button type="button" variant="outline" size="sm" disabled={!filterCount} onClick={() => setWorkloadFilters({ termId: term?.id })}>Сбросить</Button>
                <DialogClose asChild><Button type="button" size="sm">Готово</Button></DialogClose>
            </DialogFooter>
        </DialogContent>
    </Dialog>;
    const workloadPanel = <section aria-label="Нагрузка семестра" className="min-w-0 rounded-lg border">
        <div className="space-y-1 border-b px-3 py-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-semibold">Нагрузка семестра</h2>
                {workloadFilter}
            </div>
            {complete && <WorkloadCompleteBadge semester />}
            <p className="text-xs text-muted-foreground">Выберите позицию и время или перетащите позицию в свободную ячейку.</p>
        </div>
        {displayItems.length ? <ul className="max-h-52 space-y-1 overflow-auto p-1 lg:max-h-[60dvh]">
            {displayItems.map(({ key, item: i, remaining }) => {
                const lecture = i.type === EventType.LECTURE;
                const active = !!selected && key === workloadKey(selected);
                const expanded = lecture && active && !lectureCollapsed;
                const subject = catalog?.catalog?.subjects.find((s) => s.id === i.subjectId)?.name ?? i.subjectId;
                return <li key={key}><button type="button" disabled={busy} aria-pressed={active} aria-expanded={lecture ? expanded : undefined}
                    aria-controls={expanded ? groupsId : undefined}
                    className="grid w-full gap-0.5 rounded-md border border-transparent px-3 py-2 text-left text-sm hover:bg-muted aria-pressed:border-primary/50 aria-pressed:bg-primary/10 dark:aria-pressed:bg-primary/20"
                    draggable={!busy} onDragStart={(event) => {
                        event.dataTransfer.setData(workloadDragType, i.id);
                        event.dataTransfer.effectAllowed = "copy";
                    }} onClick={() => { if (lecture && active) setLectureCollapsed(v => !v); else selectItem(i.id); }}>
                    <strong className="flex items-start justify-between gap-2">
                        {lecture ? `Лекция · ${subject}` : subject}
                        {lecture && <ChevronDownIcon aria-hidden="true" className={expanded ? "size-4 shrink-0 rotate-180" : "size-4 shrink-0"} />}
                    </strong>
                    {!lecture && <span>{eventTypes[i.type]} · {i.audiences.map((a) => a.subgroup ? `${a.group} (подгр. ${a.subgroup})` : a.group).join(", ")}</span>}
                    <span className="text-muted-foreground">{lecture && "Лектор · "}{catalog?.instructors.find((t) => t.id === i.instructorId)?.name ?? i.instructorId}</span>
                    {!lecture && i.coursePlanId && <span>{i.facultyName} · {i.audiences[0].course} курс{i.senior && " · старший курс"}</span>}
                    {!lecture && <span>По {i.hoursPerClass} ак. ч.{remaining !== 0 && ` · Остаток ${remaining} ак. ч.`}</span>}
                    {lecture && remaining !== 0 && <span>Остаток {remaining} ак. ч.</span>}
                    {remaining === 0 && <WorkloadCompleteBadge />}
                </button>{expanded && <div id={groupsId} ref={setGroupsHost} className="mx-1 border-x border-b px-2 py-2" />}</li>;
            })}
        </ul> : <p role="status" className="px-3 py-2 text-sm text-muted-foreground">По выбранным фильтрам нет позиций нагрузки.</p>}
    </section>;
    return <main className="min-w-0 space-y-4">
        <header className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight"><CalendarRangeIcon className="size-5 text-primary" />Шахматка</h1>
            <div className="flex flex-wrap gap-2">
                {catalogState?.canEdit && <SchedulaRemote initialDate={date} canPublish={!!catalogState.canPublish}
                    disabled={busy} onSaved={() => setRemoteVersion((value) => value + 1)} />}
                {(catalogState?.canEdit || catalogState?.canEditCatalog) && <Button variant="outline" size="sm" asChild><Link to={ROUTE.FACILITIES}>Аудиторный фонд</Link></Button>}
                {catalogState?.canEditCatalog && <Button variant="outline" size="sm" asChild>
                    <Link to={{ pathname: ROUTE.SCHEDULA_TERMS, search: workloadSearch(search, term?.id, requested ?? undefined) }}>Семестры и праздники</Link>
                </Button>}
                <Button variant="outline" size="sm" asChild><Link state={{ plannerItemId: selected?.id, termId: term?.id, plannerEntry, subjectId: lectureSubject, instructorId: selected?.instructorId }} to={{ pathname: ROUTE.SCHEDULA_WORKLOAD, search: workloadSearch(search, term?.id) }}>Реестр нагрузки</Link></Button>
                <Button variant="outline" size="sm" asChild><Link to={{ pathname: ROUTE.SCHEDULA, search: workloadSearch(search) }}>К календарю</Link></Button>
            </div>
        </header>
        {catalogState?.error ? <CommonServiceError service="schedula" hint={catalogState.error} onRetry={() => setVersion((v) => v + 1)} /> :
            catalogState?.canEdit === false ? <p>Для работы с шахматкой требуется право на редактирование расписания.</p> :
            !catalog ? <p role="status">Загружаем шахматку…</p> : <>
                {(!(term && selected) || selected.type === EventType.LECTURE) && <div className="flex flex-wrap items-end gap-2">{termFilter}</div>}
                {!terms?.length ? <p>Нет настроенных семестров.</p> : !term ? <p>Выберите доступный семестр.</p> :
                    workload?.error ? <CommonServiceError service="schedula" hint={workload.error} onRetry={reloadWorkload} /> :
                    !items ? <p role="status">Загружаем нагрузку…</p> : !items.length ? <p>В этом семестре ещё нет нагрузки. Добавьте первую позицию в реестре.</p> :
                    <div className="grid min-w-0 items-start gap-x-4 gap-y-3 lg:grid-cols-[minmax(14rem,19rem)_minmax(0,1fr)]">
                        {selected && <div ref={setFilterHost} className="min-w-0 lg:col-span-2" />}
                        {workloadPanel}
                        {selected?.type === EventType.LECTURE ? <SchedulaLecture key={JSON.stringify([plannerEntry, term.id, selected.subjectId, selected.instructorId, formVersion])}
                            choices={lectureChoices} groupsHost={groupsHost} plannerEntry={plannerEntry} lecture={selected}
                            catalog={catalog} initialDate={date} remoteVersion={remoteVersion} filters={undefined} filterHost={filterHost} drop={drop?.itemId === selected.id ? drop : undefined}
                            onDropItem={target => selectItem(target.itemId, target)} busy={busy} setBusy={setBusy} canPublish={!!catalogState?.canPublish} onSaved={reloadWorkload} /> :
                        selected ? <SchedulaPlacement key={selected.id} item={selected} catalog={catalog} initialDate={date} remoteVersion={remoteVersion}
                            filters={termFilter} filterHost={filterHost}
                            drop={drop?.itemId === selected.id ? drop : undefined} onDropItem={(target) => selectItem(target.itemId, target)}
                            busy={busy} setBusy={setBusy} canPublish={!!catalogState?.canPublish} onSaved={reloadWorkload} /> :
                            <p className="text-sm text-muted-foreground">{requested ? "Позиция не найдена. " : ""}Выберите позицию в нагрузке семестра.</p>}
                    </div>}
            </>}
    </main>;
}
