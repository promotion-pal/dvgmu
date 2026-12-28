import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ConnectError } from "@connectrpc/connect";
import { toast } from "sonner";
import type { Term } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import { EventType } from "@fesmu/contract/schedula/enum/schedule.enum_pb";
import { CatalogProjection, type CatalogFetchResponse, type WorkloadItem } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { Button } from "@/widgets/schedula/shared/ui/button";
import { Input } from "@/widgets/schedula/shared/ui/input";
import { ArrowLeftIcon, PlusIcon } from "lucide-react";
import { Link, useLocation, useMatch, useNavigate } from "react-router";
import { CommonControlState, CommonServiceError } from "@/widgets/schedula/shared/components/state";
import { CommonFilterSelect, CommonPagination, usePagination } from "@/widgets/schedula/shared/components/filter";
import { ROUTE } from "@/widgets/schedula/schedula-route";
import { departments, plannerPeriod } from "./schedula-planner.utils";
import { useCanOpenPlanner, usePlanningDesktop, useSchedulaWorkload } from "./schedula.fn";
import { SchedulaDesktopNotice } from "./schedula-desktop-notice.ui";
import { schedulaClient } from "./schedula.api";
import { SchedulaSubjects } from "./schedula-subjects.ui";
import { SchedulaCoursePlans } from "./schedula-course-plans.ui";
import { SchedulaDeleteButton } from "./schedula-delete.ui";
import { SchedulaGroupFields } from "./schedula-group-fields.ui";
import { SchedulaSelect } from "./schedula-select.ui";
import { SchedulaDateField } from "./schedula-date-field.ui";
import { dateLabel, durationLabel, eventTypeOptions, eventTypes, scheduleDate, today, workloadSearch } from "./schedula.utils";
import { termOnDate } from "./schedula-terms.utils";
import { WorkloadCompleteBadge, WorkloadFilter, WorkloadRemainingFilter } from "./schedula-workload-status.ui";
import { workloadRemaining } from "./schedula-lecture.utils";
import { isCycleType, maxCycleHours } from "./schedula-cycles.utils";

const maxHours = 2147483647;
const durationOption = (minutes: number, index: number) => ({ value: index + 1, label: `${index + 1} ак. ч. · ${durationLabel(minutes)}` });
const cycleDurations = Array.from({ length: maxCycleHours }, (_, index) => durationOption((index + 1) * 45, index));

function Field({ label, children }: { label: string; children: ReactNode }) {
    return <label className="grid min-w-0 gap-1 text-sm font-medium">{label}{children}</label>;
}

function classCount(hours: number, perClass: number) {
    const full = Math.floor(hours / perClass);
    const remainder = hours % perClass;
    return `Полных занятий: ${full}` + (remainder ? ` · ещё ${remainder} ак. ч. на неполное занятие` : "");
}

export function SchedulaWorkload() {
    const planningDesktop = usePlanningDesktop();
    const canOpenPlanner = useCanOpenPlanner();
    const { search } = useLocation();
    const subjectsPage = !!useMatch(ROUTE.SCHEDULA_SUBJECTS);
    const projection = subjectsPage ? CatalogProjection.SUBJECTS : CatalogProjection.WORKLOAD;
    const [loaded, setResult] = useState<{ projection: CatalogProjection; catalog?: CatalogFetchResponse; error?: string }>();
    const [version, setVersion] = useState(0);
    useEffect(() => {
        if (!planningDesktop) return;
        const controller = new AbortController();
        schedulaClient.catalogFetch({ summaryOnly: true, projection }, { signal: controller.signal }).then(
            (catalog) => { if (!controller.signal.aborted) setResult({ projection, catalog }); },
            (cause: unknown) => { if (!controller.signal.aborted) setResult({ projection, error: ConnectError.from(cause).rawMessage }); },
        );
        return () => controller.abort();
    }, [planningDesktop, projection, version]);
    const result = loaded?.projection === projection ? loaded : undefined;
    const { catalog, error } = result ?? {};
    const params = new URLSearchParams(search);
    const date = scheduleDate(params.get("from") ?? params.get("to") ?? undefined) ?? today();
    const terms = catalog?.catalog?.terms ?? [];
    const requestedTerm = params.get("workload");
    const term = terms.find(item => item.id === requestedTerm) ?? termOnDate(terms, date) ?? terms.at(-1);
    const termId = term?.id ?? requestedTerm ?? undefined;
    const selectedRowId = params.get("workloadItem");
    params.delete("remainingOnly");
    const refreshCatalog = () => setVersion((value) => value + 1);
    return <div data-schedula className="min-w-0 space-y-5">
        <header className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-2xl font-semibold tracking-tight">{subjectsPage ? "Дисциплины кафедр" : "Реестр нагрузки"}</h1>
            {canOpenPlanner && (
                <Button variant="outline" asChild>
                    <Link to={{ pathname: ROUTE.SCHEDULA_PLANNER, search: workloadSearch(params.toString(), termId, selectedRowId ?? undefined) }}><ArrowLeftIcon />К шахматке</Link>
                </Button>
            )}
        </header>
        {!planningDesktop ? <SchedulaDesktopNotice /> : <CommonControlState isLoading={!result} isError={!!error} isEmpty={!subjectsPage && !term}
            error={<CommonServiceError service="schedula" hint={error} onRetry={() => { setResult(undefined); refreshCatalog(); }} />}
            empty={<p className="text-sm text-muted-foreground">Нет настроенных учебных годов.</p>}>
            {catalog && (subjectsPage ? <SchedulaSubjects subjects={catalog.catalog?.subjects ?? []} onSaved={refreshCatalog} /> :
                term && <WorkloadRegistry key={term.id} catalog={catalog} term={term} terms={terms} selectedRowId={selectedRowId} refreshCatalog={refreshCatalog} />)}
        </CommonControlState>}
    </div>;
}

export function WorkloadRegistry({ catalog, term, terms, selectedRowId, refreshCatalog }: { catalog: CatalogFetchResponse; term: Term; terms: Term[]; selectedRowId: string | null; refreshCatalog: () => void }) {
    const [openPlan, setOpenPlan] = useState<string>();
    const [editor, setEditor] = useState<WorkloadItem | "new">();
    const { search } = useLocation();
    const navigate = useNavigate();
    const { state, loading, reload } = useSchedulaWorkload(term.id);
    const plansButton = useRef<HTMLButtonElement>(null);
    const plannerParams = new URLSearchParams(search);
    const includePlans = !selectedRowId && plannerParams.get("includePlans") === "1";
    const remainingOnly = !selectedRowId && plannerParams.get("remainingOnly") === "1";
    for (const key of ["includePlans", "remainingOnly", "stream", "tab", "stage", "board", "gridFaculty", "gridCourse", "gridFlow", "gridType"]) {
        plannerParams.delete(key);
    }
    const setFilter = (key: "includePlans" | "remainingOnly", checked: boolean) => {
        const params = new URLSearchParams(search);
        if (checked) params.set(key, "1");
        else params.delete(key);
        navigate({ search: params.toString() });
    };
    const { semester, includesWorkload } = plannerPeriod([term], plannerParams);
    const plannerSearch = (item: WorkloadItem) => {
        const params = new URLSearchParams(isCycleType(item.type) ? "tab=cycles" : plannerParams);
        if (semester) params.set("semester", String(includesWorkload(item) ? semester : 3 - semester));
        return workloadSearch(params.toString(), term.id, item.id, true);
    };
    const hasPlanItems = state?.items?.some(item => item.coursePlanId);
    const rows = state?.items?.filter(item => includePlans || !item.coursePlanId) ?? [];
    const complete = rows.length > 0 && rows.every((item) => workloadRemaining(item) === 0);
    const cycleRank = (item: WorkloadItem) => isCycleType(item.type) ? (workloadRemaining(item) > 0 ? -1 : 1) : 0;
    const visibleItems = selectedRowId ? rows.filter((item) => item.id === selectedRowId) :
        (remainingOnly ? rows.filter(item => workloadRemaining(item) > 0) : rows).toSorted((a, b) => cycleRank(a) - cycleRank(b));
    const { pageItems, paginationProps } = usePagination(visibleItems, { resetKey: search });
    const hasDepartmentSubjects = catalog.catalog?.subjects.some((subject) => subject.departmentId);
    const selectTerm = (termId: string) => {
        const params = new URLSearchParams(workloadSearch(search, termId));
        params.delete("workloadFaculty");
        if (termId !== term.id) params.delete("semester");
        navigate({ search: params.toString() });
    };
    const emptyMessage = selectedRowId ? "Позиция не найдена в реестре." :
        remainingOnly && rows.length ? "Непроставленной нагрузки нет." :
        hasPlanItems && !includePlans ? "Ручной нагрузки нет. Включите «Показывать нагрузку из учебных планов»." :
        term.academicYear ? "В реестре пока нет нагрузки на этот учебный год." : "В реестре пока нет нагрузки на этот семестр.";
    if (openPlan !== undefined) return <SchedulaCoursePlans initialPlanId={openPlan || undefined} term={term} catalog={catalog} refreshCatalog={refreshCatalog} onBack={() => { setOpenPlan(undefined); reload(); }} />;
    if (editor) return <WorkloadForm initial={editor === "new" ? undefined : editor} term={term} terms={terms} catalog={catalog}
        onBack={() => setEditor(undefined)} onSaved={(savedTerm, addedPositions) => {
            setEditor(undefined);
            if (savedTerm !== term.id || (addedPositions && selectedRowId)) selectTerm(savedTerm);
            if (savedTerm === term.id) reload();
            refreshCatalog();
        }} />;
    const subjects = new Map(catalog.catalog?.subjects.map(subject => [subject.id, subject]));
    return <div className="space-y-4">
        <div className="portal-filters flex flex-wrap items-end justify-between gap-3">
            <CommonFilterSelect searchable className="w-40" label="Учебный год" value={term.id} onChange={id => { if (id) selectTerm(id); }}
                options={terms.map((item) => ({ value: item.id, label: item.name }))} />
            <div className="flex flex-wrap gap-2">
                {selectedRowId && <Button variant="outline" onClick={() => selectTerm(term.id)}>Все позиции реестра</Button>}
                <Button ref={plansButton} variant="outline" onClick={() => setOpenPlan("")}>Учебные планы</Button>
                <Button onClick={() => setEditor("new")} disabled={!hasDepartmentSubjects}><PlusIcon />Добавить нагрузку</Button>
            </div>
        </div>
        {!selectedRowId && <div role="group" aria-label="Фильтры нагрузки" className="flex flex-wrap gap-2">
            {hasPlanItems && <WorkloadFilter checked={includePlans} onChange={checked => setFilter("includePlans", checked)}>
                Показывать нагрузку из учебных планов
            </WorkloadFilter>}
            <WorkloadRemainingFilter checked={remainingOnly} onChange={checked => setFilter("remainingOnly", checked)} />
        </div>}
        {!hasDepartmentSubjects && <p className="text-sm text-muted-foreground">Закрепите дисциплину за кафедрой, чтобы создать нагрузку.</p>}
        {complete && !remainingOnly && <WorkloadCompleteBadge semester />}
        <CommonControlState isLoading={loading} isError={!!state?.error} isEmpty={!visibleItems.length}
            error={<CommonServiceError service="schedula" hint={state?.error} onRetry={reload} />}
            empty={<p role="status" className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground">{emptyMessage}</p>}>
            <ul className="@container divide-y rounded-2xl border bg-card">{pageItems.map((item) => {
                const remaining = workloadRemaining(item);
                const subject = subjects.get(item.subjectId);
                const groups = item.audiences.map((a) => a.subgroup ? `${a.group} (подгр. ${a.subgroup})` : a.group).join(", ");
                const departmentId = item.departmentId || subject?.departmentId;
                const department = departments.find(d => d.value === departmentId)?.label ?? "Кафедра не указана";
                return <li key={item.id} className="grid gap-3 p-4 text-sm @3xl:grid-cols-[minmax(0,1fr)_auto] @3xl:items-center">
                    <div className="grid min-w-0 gap-1">
                        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                            <h2 className="text-base font-semibold wrap-anywhere">{subject?.name ?? item.subjectId}</h2>
                            <span className="text-xs text-muted-foreground">{eventTypes[item.type]}</span>
                            {!!term.academicYear && <span className="text-xs text-muted-foreground">
                                {!!item.semester && `${item.semester}-й семестр · `}{dateLabel(item.dateFrom, true)} — {dateLabel(item.dateTo, true)}
                            </span>}
                        </div>
                        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-xs text-muted-foreground">
                            <span className="text-sm text-foreground wrap-anywhere">{groups}</span>
                            <span className="wrap-anywhere">{department}</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs tabular-nums text-muted-foreground">
                            <span>План {item.plannedHours} ак. ч.</span>
                            <span>Черновики {item.draftHours}</span>
                            <span>Опубликовано {item.publishedHours}</span>
                            {remaining === 0 ? <WorkloadCompleteBadge /> : <span className="font-semibold text-brand">Остаток {remaining} ак. ч.</span>}
                            <span>По {item.hoursPerClass} ак. ч. · {durationLabel(item.durationMinutes)}</span>
                        </div>
                    </div>
                    <div className="grid grid-cols-[minmax(0,1fr)_2rem] gap-1.5 @sm:grid-cols-[7.5rem_10.5rem_2rem]">
                        {item.coursePlanId ?
                            <Button variant="outline" size="sm" onClick={() => setOpenPlan(item.coursePlanId)}>План курса</Button> :
                            <Button variant="outline" size="sm" onClick={() => setEditor(item)}>Изменить</Button>}
                        <Button size="sm" className="row-start-2 col-span-2 @sm:col-span-1 @sm:row-start-auto" asChild><Link to={{ pathname: ROUTE.SCHEDULA_PLANNER, search: plannerSearch(item) }}>
                            {isCycleType(item.type) ? "Открыть циклы" : "Открыть шахматку"}</Link></Button>
                        {!item.coursePlanId && <SchedulaDeleteButton compact label="Удалить нагрузку"
                            description={[subject?.name ?? item.subjectId, eventTypes[item.type], groups].filter(Boolean).join(" · ")}
                            onDelete={() => schedulaClient.workloadDelete({ itemId: item.id, revision: item.revision })}
                            onDeleted={() => {
                                if (selectedRowId === item.id) navigate({ search: workloadSearch(search, term.id) }, { replace: true });
                                reload();
                                refreshCatalog();
                                toast.success("Позиция нагрузки удалена");
                            }}
                            focusAfterDelete={plansButton} />}
                    </div>
                </li>;
            })}</ul>
            <div className="[&_nav>div]:flex-wrap [&_nav>div]:justify-center"><CommonPagination {...paginationProps} /></div>
        </CommonControlState>
    </div>;
}

interface FormProps {
    catalog: CatalogFetchResponse;
    term: Term;
    terms: Term[];
    initial?: WorkloadItem;
    onBack: () => void;
    onSaved: (termId: string, addedPositions: boolean) => void;
}

interface WorkloadLine {
    id: string;
    type: EventType;
    hours: string;
    perClass: number;
}

function WorkloadForm({ catalog, term, terms, initial, onBack, onSaved }: FormProps) {
    const subjects = catalog.catalog?.subjects ?? [];
    const [selectedTerm, setSelectedTerm] = useState(term);
    const [dateFrom, setDateFrom] = useState(initial?.dateFrom || term.dateFrom);
    const [dateTo, setDateTo] = useState(initial?.dateTo || term.dateTo);
    const termId = selectedTerm.id;
    const [subjectId, setSubjectId] = useState(initial?.subjectId);
    const departmentId = subjects.find((subject) => subject.id === subjectId)?.departmentId ?? 0;
    const departmentName = departments.find(({ value }) => value === departmentId)?.label;
    const availableSubjects = subjects.filter((subject) => subject.departmentId || subject.id === initial?.subjectId);
    const [groups, setGroups] = useState(() => initial?.audiences.map((a, key) => ({ ...a, key })) ?? [{ key: 0, group: "", subgroup: "", course: 1 }]);
    const nextKey = useRef(groups.length);
    const [lines, setLines] = useState<WorkloadLine[]>(() => [{ id: initial?.id ?? crypto.randomUUID(),
        type: initial?.type ?? EventType.LECTURE, hours: initial?.plannedHours.toString() ?? "", perClass: initial?.hoursPerClass ?? 2 }]);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const nextType = eventTypeOptions.find(({ value }) => !lines.some((line) => line.type === value));
    const clinical = lines.some(line => line.type === EventType.CLINICAL_CYCLE);
    const canSave = !!subjectId && departmentId > 0;
    const durationOptions = catalog.academicDurations.map(durationOption);
    const setLine = (id: string, patch: Partial<WorkloadLine>) => setLines((items) => items.map((item) => item.id === id ? { ...item, ...patch } : item));

    const submit = async (e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        if (busy || !canSave) return;
        const data = new FormData(e.currentTarget);
        const text = (name: string) => String(data.get(name) ?? "").trim();
        const common = {
            termId, departmentId, subjectId,
            ...(selectedTerm.academicYear ? { dateFrom, dateTo } : {}),
            equipment: text("equipment").split(",").map((s) => s.trim()).filter(Boolean),
            audiences: groups.map(({ key }) => ({ group: text("group-" + key), subgroup: text("subgroup-" + key), course: Number(text("course-" + key)) })),
        };
        const items = lines.map(({ id, type, hours, perClass }) => ({
            ...common, id, type, plannedHours: Number(hours), hoursPerClass: perClass, revision: id === initial?.id ? initial.revision : undefined,
        }));
        setBusy(true);
        setError("");
        try {
            await schedulaClient.workloadSave(items.length === 1 ? { item: items[0] } : { items });
            onSaved(termId, !initial || items.length > 1);
        } catch (cause) {
            setError(ConnectError.from(cause).rawMessage);
        } finally {
            setBusy(false);
        }
    };

    return <form onSubmit={submit} className="max-w-4xl space-y-4">
        <h2 className="text-lg font-semibold">{initial ? "Изменить нагрузку" : "Новая нагрузка"}</h2>
        <fieldset disabled={busy} className="grid min-w-0 gap-4 rounded-xl border bg-card p-4 sm:grid-cols-2">
            {initial ? <div className="space-y-1 text-sm"><p className="text-muted-foreground">{term.academicYear ? "Учебный год" : "Семестр"}</p><p className="font-medium">{term.name}</p></div> :
                <SchedulaSelect label="Учебный год" value={termId} disabled={busy} options={terms.map(({ id, name }) => ({ value: id, label: name }))}
                    onChange={value => {
                        const next = terms.find(t => t.id === value);
                        if (!next) return;
                        setSelectedTerm(next);
                        setDateFrom(next.dateFrom);
                        setDateTo(next.dateTo);
                    }} />}
            <SchedulaSelect label="Дисциплина" value={subjectId} onChange={setSubjectId} required disabled={busy}
                placeholder="Выберите дисциплину" options={availableSubjects.map((subject) => ({ value: subject.id, label: subject.name }))} />
            {!!selectedTerm.academicYear && <>
                <SchedulaDateField label="Начало нагрузки" required value={dateFrom} disabled={busy}
                    min={selectedTerm.dateFrom} max={dateTo} onChange={setDateFrom} />
                <SchedulaDateField label="Окончание нагрузки" required value={dateTo} disabled={busy}
                    min={dateFrom} max={selectedTerm.dateTo} onChange={setDateTo} />
            </>}
            <div className="space-y-1 text-sm">
                <p className="text-muted-foreground">Кафедра</p>
                <p className="font-medium" aria-live="polite">{departmentName ?? (departmentId || (subjectId ? "Не указана" : "По выбранной дисциплине"))}</p>
                {subjectId && !departmentId && <p className="text-xs text-muted-foreground">Закрепите дисциплину за кафедрой, чтобы сохранить нагрузку.</p>}
            </div>
            <Field label="Оборудование через запятую"><Input name="equipment" defaultValue={initial?.equipment.join(", ")} /></Field>
        </fieldset>
        <fieldset disabled={busy} className="min-w-0 space-y-2 rounded-xl border bg-card p-4">
            <legend className="px-1 text-sm font-medium">Группы на занятиях</legend>
            {clinical && <p className="text-sm text-muted-foreground">Для клинического цикла выберите подгруппу каждой группы.</p>}
            {groups.map((a) => <div key={a.key} className="grid gap-2 sm:grid-cols-[2fr_2fr_1fr_auto] sm:items-end">
                <SchedulaGroupFields groups={catalog.studentGroups} initial={a} suffix={`-${a.key}`} requireSubgroup={clinical} />
                {groups.length > 1 && <Button type="button" variant="ghost" onClick={() => setGroups(groups.filter((g) => g.key !== a.key))}>Убрать группу</Button>}
            </div>)}
            <Button type="button" variant="outline" size="sm" disabled={groups.length >= 50} onClick={() => setGroups([...groups, { key: nextKey.current++, group: "", subgroup: "", course: 1 }])}><PlusIcon />Добавить группу</Button>
        </fieldset>
        <fieldset disabled={busy} className="min-w-0 space-y-3 rounded-xl border bg-card p-4">
            <legend className="px-1 text-sm font-medium">Виды занятий и часы</legend>
            {lines.map(({ id, type, hours, perClass }) => <div key={id} className="space-y-1 rounded-lg bg-muted/40 p-3">
                <div className="grid min-w-0 gap-2 sm:grid-cols-[2fr_1fr_2fr_auto] sm:items-end">
                    <SchedulaSelect label="Вид занятия" value={type} disabled={busy} onChange={(value) => {
                        const limit = isCycleType(value) ? cycleDurations.length : durationOptions.length;
                        setLine(id, { type: value, perClass: Math.min(perClass, limit) });
                    }}
                        options={eventTypeOptions.filter(({ value }) => !lines.some((other) => other.id !== id && other.type === value))} />
                    <Field label="План, ак. ч."><Input type="number" required min={1} max={maxHours} value={hours} onChange={(e) => setLine(id, { hours: e.target.value })} /></Field>
                    <SchedulaSelect label={isCycleType(type) ? "На день цикла" : "За занятие"} value={perClass} disabled={busy}
                        onChange={(value) => setLine(id, { perClass: value })} options={isCycleType(type) ? cycleDurations : durationOptions} />
                    {lines.length > 1 && id !== initial?.id && <Button type="button" variant="ghost" onClick={() => setLines(lines.filter((line) => line.id !== id))}>Убрать вид</Button>}
                </div>
                {Number(hours) > 0 && <p className="text-xs text-muted-foreground">{classCount(Number(hours), perClass)}</p>}
            </div>)}
            <div className="flex flex-wrap items-center justify-between gap-2">
                {nextType && <Button type="button" variant="outline" size="sm" disabled={!!subjectId && !departmentId} onClick={() => setLines([...lines, {
                    id: crypto.randomUUID(), type: nextType.value, hours: "", perClass: 2,
                }])}><PlusIcon />Добавить вид занятия</Button>}
                {lines.length > 1 && <p className="ml-auto text-sm font-medium tabular-nums" aria-live="polite">Всего {lines.reduce((sum, line) => sum + Number(line.hours), 0)} ак. ч.</p>}
            </div>
        </fieldset>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="flex flex-wrap gap-2">
            <Button disabled={busy || !canSave} type="submit">{busy ? "Сохраняем…" : "Сохранить"}</Button>
            <Button disabled={busy} type="button" variant="outline" onClick={onBack}>К реестру</Button>
        </div>
    </form>;
}
