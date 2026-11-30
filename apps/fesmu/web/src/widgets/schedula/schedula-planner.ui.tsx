import { useEffect, useState } from "react";
import { ConnectError } from "@connectrpc/connect";
import type { CatalogFetchResponse } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { CalendarRangeIcon, ListFilterIcon } from "lucide-react";
import { ROUTE } from "@/shared/config/path";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/shared/ui/dialog";
import { CommonFilterSelect } from "@/shared/components/filter";
import { CommonServiceError } from "@/shared/components/state";
import { schedulaClient } from "./schedula.api";
import { useSchedulaWorkload } from "./schedula.fn";
import { SchedulaPlacement, type WorkloadDrop } from "./schedula-placement.ui";
import { eventTypes, scheduleDate, today, workloadDragType, workloadSearch } from "./schedula.utils";

export function SchedulaPlanner() {
    const { search } = useLocation();
    const navigate = useNavigate();
    const params = new URLSearchParams(search);
    const [catalogState, setCatalogState] = useState<{ canEdit?: boolean; canPublish?: boolean; catalog?: CatalogFetchResponse; error?: string }>();
    const [version, setVersion] = useState(0);
    const [busy, setBusy] = useState(false);
    const [drop, setDrop] = useState<WorkloadDrop>();
    const [filterHost, setFilterHost] = useState<HTMLDivElement | null>(null);
    const [workloadFilters, setWorkloadFilters] = useState<{ termId?: string; subjectId?: string; instructorId?: string; group?: string }>({});
    const date = scheduleDate(params.get("from") ?? undefined) ?? today();
    useEffect(() => {
        const controller = new AbortController();
        const load = async () => {
            const { canEdit, canPublish } = await schedulaClient.scheduleFetch({ personal: true, filter: { dateFrom: date } }, { signal: controller.signal });
            const catalog = canEdit ? await schedulaClient.catalogFetch({}, { signal: controller.signal }) : undefined;
            if (!controller.signal.aborted) setCatalogState({ canEdit, canPublish, catalog });
        };
        load().catch((cause: unknown) => {
            if (!controller.signal.aborted) setCatalogState({ error: ConnectError.from(cause).rawMessage });
        });
        return () => controller.abort();
    }, [date, version]);
    const catalog = catalogState?.catalog;
    const terms = catalog?.catalog?.terms;
    const termParam = params.get("workload");
    const term = termParam ? terms?.find((t) => t.id === termParam) :
        terms?.find((t) => t.dateFrom <= date && date <= t.dateTo) ?? terms?.at(-1);
    const { state: workload, reload: reloadWorkload } = useSchedulaWorkload(term?.id);
    const requested = params.get("workloadItem");
    const items = workload?.items;
    const filters = workloadFilters.termId === term?.id ? workloadFilters : { termId: term?.id };
    const filterCount = [filters.subjectId, filters.instructorId, filters.group].filter(Boolean).length;
    const visibleItems = items?.filter((item) =>
        (!filters.subjectId || item.subjectId === filters.subjectId) &&
        (!filters.instructorId || item.instructorId === filters.instructorId) &&
        (!filters.group || item.audiences.some((audience) => audience.group === filters.group)));
    const selected = requested ? items?.find((i) => i.id === requested) :
        items?.find((i) => i.plannedHours - i.draftHours - i.publishedHours >= i.hoursPerClass) ?? items?.[0];
    useEffect(() => {
        if (term && selected && !requested) {
            navigate({ search: workloadSearch(search, term.id, selected.id) }, { replace: true });
        }
    }, [navigate, requested, search, selected, term]);

    const selectItem = (id: string, target?: WorkloadDrop) => {
        if (term && id !== requested && items?.some((i) => i.id === id)) {
            setDrop(target);
            navigate({ search: workloadSearch(search, term.id, id) }, { replace: true });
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
            <p className="text-xs text-muted-foreground">Выберите позицию и время или перетащите позицию в свободную ячейку.</p>
        </div>
        {visibleItems?.length ? <ul className="max-h-52 space-y-1 overflow-auto p-1 lg:max-h-[60dvh]">
            {visibleItems.map((i) => <li key={i.id}><button type="button" disabled={busy} aria-pressed={i.id === selected?.id}
                className="grid w-full gap-0.5 rounded-md border border-transparent px-3 py-2 text-left text-sm hover:bg-muted aria-pressed:border-primary/50 aria-pressed:bg-primary/10 dark:aria-pressed:bg-primary/20"
                draggable={!busy} onDragStart={(event) => {
                    event.dataTransfer.setData(workloadDragType, i.id);
                    event.dataTransfer.effectAllowed = "copy";
                }} onClick={() => selectItem(i.id)}>
                <strong>{catalog?.catalog?.subjects.find((s) => s.id === i.subjectId)?.name ?? i.subjectId}</strong>
                <span>{eventTypes[i.type]} · {i.audiences.map((a) => a.subgroup ? `${a.group} (подгр. ${a.subgroup})` : a.group).join(", ")}</span>
                <span className="text-muted-foreground">{catalog?.instructors.find((t) => t.id === i.instructorId)?.name ?? i.instructorId}</span>
                <span>По {i.hoursPerClass} ак. ч. · Остаток {i.plannedHours - i.draftHours - i.publishedHours} ак. ч.</span>
            </button></li>)}
        </ul> : <p role="status" className="px-3 py-2 text-sm text-muted-foreground">По выбранным фильтрам нет позиций нагрузки.</p>}
    </section>;
    return <main className="min-w-0 space-y-4">
        <header className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight"><CalendarRangeIcon className="size-5 text-primary" />Шахматка</h1>
            <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" asChild><Link to={{ pathname: ROUTE.SCHEDULA_WORKLOAD, search: workloadSearch(search, term?.id) }}>Реестр нагрузки</Link></Button>
                <Button variant="outline" size="sm" asChild><Link to={{ pathname: ROUTE.SCHEDULA, search: workloadSearch(search) }}>К календарю</Link></Button>
            </div>
        </header>
        {catalogState?.error ? <CommonServiceError service="schedula" hint={catalogState.error} onRetry={() => setVersion((v) => v + 1)} /> :
            catalogState?.canEdit === false ? <p>Для работы с шахматкой требуется право на редактирование расписания.</p> :
            !catalog ? <p role="status">Загружаем шахматку…</p> : <>
                {!(term && selected) && <div className="flex flex-wrap items-end gap-2">{termFilter}</div>}
                {!terms?.length ? <p>Нет настроенных семестров.</p> : !term ? <p>Выберите доступный семестр.</p> :
                    workload?.error ? <CommonServiceError service="schedula" hint={workload.error} onRetry={reloadWorkload} /> :
                    !items ? <p role="status">Загружаем нагрузку…</p> : !items.length ? <p>В этом семестре ещё нет нагрузки. Добавьте первую позицию в реестре.</p> :
                    <div className="grid min-w-0 items-start gap-x-4 gap-y-3 lg:grid-cols-[minmax(14rem,19rem)_minmax(0,1fr)]">
                        {selected && <div ref={setFilterHost} className="min-w-0 lg:col-span-2" />}
                        {workloadPanel}
                        {selected ? <SchedulaPlacement key={selected.id} item={selected} catalog={catalog} initialDate={date}
                            filters={termFilter} filterHost={filterHost}
                            drop={drop?.itemId === selected.id ? drop : undefined} onDropItem={(target) => selectItem(target.itemId, target)}
                            busy={busy} setBusy={setBusy} canPublish={!!catalogState?.canPublish} onSaved={reloadWorkload} /> :
                            <p>Позиция не найдена. Выберите другую позицию нагрузки.</p>}
                    </div>}
            </>}
    </main>;
}
