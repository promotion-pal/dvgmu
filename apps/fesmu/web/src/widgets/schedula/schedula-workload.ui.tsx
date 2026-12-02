import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ConnectError } from "@connectrpc/connect";
import type { Term } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import { EventType } from "@fesmu/contract/schedula/enum/schedule.enum_pb";
import type { CatalogFetchResponse, WorkloadItem } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { CommonControlState, CommonServiceError } from "@/shared/components/state";
import { ROUTE } from "@/shared/config/path";
import { useSchedulaWorkload } from "./schedula.fn";
import { schedulaClient } from "./schedula.api";
import { SchedulaDateField } from "./schedula-date-field.ui";
import { SchedulaCoursePlans } from "./schedula-course-plans.ui";
import { SchedulaGroupFields } from "./schedula-group-fields.ui";
import { SchedulaSelect } from "./schedula-select.ui";
import { dateLabel, durationLabel, eventTypes, scheduleDate, today, workloadSearch } from "./schedula.utils";
import { WorkloadCompleteBadge } from "./schedula-workload-status.ui";
import { workloadRemaining } from "./schedula-lecture.utils";

const selectStyle = "h-9 w-full min-w-0 rounded-md border bg-background px-2 text-sm";
const maxHours = 2147483647;

function Field({ label, children }: { label: string; children: ReactNode }) {
    return <label className="grid min-w-0 gap-1 text-sm font-medium">{label}{children}</label>;
}

function classCount(hours: number, perClass: number) {
    const full = Math.floor(hours / perClass);
    const remainder = hours % perClass;
    return `Полных занятий: ${full}` + (remainder ? ` · ещё ${remainder} ак. ч. на неполное занятие` : "");
}

export function SchedulaWorkload() {
    const { search, state } = useLocation();
    const [result, setResult] = useState<{ catalog?: CatalogFetchResponse; error?: string }>();
    const [version, setVersion] = useState(0);
    useEffect(() => {
        const controller = new AbortController();
        schedulaClient.catalogFetch({ summaryOnly: true }, { signal: controller.signal }).then(
            (catalog) => { if (!controller.signal.aborted) setResult({ catalog }); },
            (cause: unknown) => { if (!controller.signal.aborted) setResult({ error: ConnectError.from(cause).rawMessage }); },
        );
        return () => controller.abort();
    }, [version]);
    const { catalog, error } = result ?? {};
    const params = new URLSearchParams(search);
    const date = scheduleDate(params.get("from") ?? params.get("to") ?? undefined) ?? today();
    const terms = catalog?.catalog?.terms ?? [];
    const term = terms.find((item) => item.id === params.get("workload"))
        ?? terms.find((item) => item.dateFrom <= date && date <= item.dateTo) ?? terms.at(-1);
    const selectedRowId = params.get("workloadItem");
    const returnItemId = selectedRowId ?? (state?.termId === term?.id ? state?.plannerItemId : undefined);

    return <main className="min-w-0 space-y-4">
        <header className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-2xl font-semibold tracking-tight">Реестр нагрузки</h1>
            <Button variant="outline" size="sm" asChild>
                <Link state={state?.termId === term?.id && state?.plannerItemId === returnItemId ? state : undefined}
                    to={{ pathname: ROUTE.SCHEDULA_PLANNER, search: workloadSearch(search, term?.id, returnItemId) }}>К шахматке</Link>
            </Button>
        </header>
        <CommonControlState isLoading={!result} isError={!!error} isEmpty={!term}
            error={<CommonServiceError service="schedula" hint={error} onRetry={() => { setResult(undefined); setVersion((v) => v + 1); }} />}
            empty={<p className="text-sm text-muted-foreground">Нет настроенных семестров.</p>}>
            {catalog && term && <WorkloadRegistry key={term.id} catalog={catalog} term={term} terms={terms} selectedRowId={selectedRowId} />}
        </CommonControlState>
    </main>;
}

function WorkloadRegistry({ catalog, term, terms, selectedRowId }: { catalog: CatalogFetchResponse; term: Term; terms: Term[]; selectedRowId: string | null }) {
    const [plans, setPlans] = useState<{ id?: string }>();
    const [editor, setEditor] = useState<WorkloadItem | "new">();
    const [busy, setBusy] = useState(false);
    const { search } = useLocation();
    const navigate = useNavigate();
    const { state, complete, reload } = useSchedulaWorkload(term.id);
    const visibleItems = selectedRowId ? state?.items?.filter((item) => item.id === selectedRowId) : state?.items;
    const selectTerm = (termId: string) => navigate({ search: workloadSearch(search, termId) });
    if (plans) return <SchedulaCoursePlans term={term} catalog={catalog} initialId={plans.id} onBack={() => { setPlans(undefined); reload(); }} />;
    return <div className="space-y-4">
        {editor ? <>
            <h2 className="text-lg font-semibold">{editor === "new" ? "Новая позиция нагрузки" : "Изменить нагрузку"}</h2>
            <WorkloadForm initial={editor === "new" ? undefined : editor} term={term} catalog={catalog} busy={busy}
                setBusy={setBusy} onBack={() => { setEditor(undefined); reload(); }} />
        </> : <>
            <div className="flex flex-wrap items-end gap-2">
                <SchedulaSelect label="Семестр" value={term.id} onChange={selectTerm}
                    options={terms.map((item) => ({ value: item.id, label: item.name }))} />
                <Button variant="outline" onClick={() => setPlans({})}>Учебные планы</Button>
                {selectedRowId && <Button variant="outline" onClick={() => selectTerm(term.id)}>Все позиции семестра</Button>}
                {!catalog.catalog?.subjects.length ? <p>Нет настроенных дисциплин.</p> :
                    !catalog.instructors.length ? <p>В справочнике нет действующих преподавателей.</p> :
                        <Button onClick={() => setEditor("new")}>Добавить позицию</Button>}
            </div>
            {complete && <WorkloadCompleteBadge semester />}
            <CommonControlState isLoading={!state} isError={!!state?.error} isEmpty={!visibleItems?.length}
                error={<CommonServiceError service="schedula" hint={state?.error} onRetry={reload} />}
                empty={<p className="text-sm text-muted-foreground">{selectedRowId ? "Позиция не найдена в этом семестре." : "В этом семестре пока нет позиций нагрузки."}</p>}>
                <ul className="space-y-2">{visibleItems?.map((item) => {
                    const remaining = workloadRemaining(item);
                    return <li key={item.id} className="rounded-lg border p-3">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                            <div><h2 className="font-semibold">{catalog.catalog?.subjects.find((s) => s.id === item.subjectId)?.name ?? item.subjectId}</h2>
                                <p className="text-sm">{eventTypes[item.type]} · {catalog.instructors.find((t) => t.id === item.instructorId)?.name ?? item.instructorId}</p></div>
                            <div className="flex flex-wrap gap-2">
                                <Button size="sm" asChild><Link to={{ pathname: ROUTE.SCHEDULA_PLANNER, search: workloadSearch(search, term.id, item.id) }}>Открыть шахматку</Link></Button>
                                {item.coursePlanId ? <Button variant="outline" size="sm" onClick={() => setPlans({ id: item.coursePlanId })}>План курса</Button> :
                                    <Button variant="outline" size="sm" onClick={() => setEditor(item)}>Изменить</Button>}
                            </div>
                        </div>
                        {item.coursePlanId && <p className="mt-2 text-sm">{item.facultyName} · {item.audiences[0].course} курс{item.senior && " · старший курс"}</p>}
                        <p className="mt-2 text-sm">{item.audiences.map((a) => a.subgroup ? `${a.group} (подгр. ${a.subgroup})` : a.group).join(", ")} · {dateLabel(item.dateFrom)} – {dateLabel(item.dateTo)}</p>
                        <p className="text-sm">План {item.plannedHours} ак. ч. · По {item.hoursPerClass} ак. ч. за занятие · {durationLabel(item.durationMinutes)}</p>
                        <p className="text-sm">В черновиках {item.draftHours} ак. ч. · Опубликовано {item.publishedHours} ак. ч.</p>
                        <p className="mt-1 text-sm font-medium">{remaining === 0 ? <WorkloadCompleteBadge /> : <>Остаток {remaining} ак. ч. · {classCount(remaining, item.hoursPerClass)}</>}</p>
                    </li>;
                })}</ul>
            </CommonControlState>
        </>}
    </div>;
}

interface FormProps {
    catalog: CatalogFetchResponse;
    term: Term;
    initial?: WorkloadItem;
    busy: boolean;
    setBusy: (busy: boolean) => void;
    onBack: () => void;
}

function WorkloadForm({ catalog, term, initial, busy, setBusy, onBack }: FormProps) {
    const [groups, setGroups] = useState(() => initial?.audiences.map((a, key) => ({ ...a, key })) ?? [{ key: 0, group: "", subgroup: "", course: 1 }]);
    // Keep the same creation ID when a save succeeds but its response is lost.
    const [positionId] = useState(() => initial?.id ?? crypto.randomUUID());
    const nextKey = useRef(groups.length);
    const [plan, setPlan] = useState(initial?.plannedHours.toString() ?? "");
    const [perClass, setPerClass] = useState(initial?.hoursPerClass.toString() ?? "2");
    const [from, setFrom] = useState(initial?.dateFrom ?? term.dateFrom);
    const [until, setUntil] = useState(initial?.dateTo ?? term.dateTo);
    const [error, setError] = useState("");
    const submit = async (e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        if (busy) return;
        const data = new FormData(e.currentTarget);
        const text = (name: string) => String(data.get(name) ?? "").trim();
        setBusy(true);
        setError("");
        try {
            await schedulaClient.workloadSave({ item: {
                id: positionId, revision: initial?.revision, termId: term.id,
                subjectId: text("subject"), instructorId: text("instructor"), type: Number(text("type")) as EventType,
                dateFrom: from, dateTo: until, plannedHours: Number(plan), hoursPerClass: Number(perClass),
                equipment: text("equipment").split(",").map((s) => s.trim()).filter(Boolean),
                audiences: groups.map(({ key }) => ({ group: text("group-" + key), subgroup: text("subgroup-" + key), course: Number(text("course-" + key)) })),
            } });
            onBack();
        } catch (cause) {
            setError(ConnectError.from(cause).rawMessage);
        } finally {
            setBusy(false);
        }
    };

    return <form onSubmit={submit} className="space-y-4">
        <p className="text-sm text-muted-foreground">{term.name}</p>
        <fieldset disabled={busy} className="grid min-w-0 gap-3 sm:grid-cols-2">
            <SchedulaSelect label="Дисциплина" name="subject" defaultValue={initial?.subjectId || undefined} required disabled={busy} placeholder="Выберите дисциплину"
                options={(catalog.catalog?.subjects ?? []).map((subject) => ({ value: subject.id, label: subject.name }))} />
            <SchedulaSelect label="Вид занятия" name="type" defaultValue={initial?.type ?? EventType.LECTURE} disabled={busy}
                options={Object.entries(eventTypes).slice(1).map(([value, label]) => ({ value: Number(value) as EventType, label }))} />
            <SchedulaSelect label="Преподаватель" name="instructor" defaultValue={initial?.instructorId || undefined} required disabled={busy} placeholder="Выберите преподавателя"
                options={catalog.instructors.map((item) => ({ value: item.id, label: item.name }))} />
            <Field label="Оборудование через запятую"><Input name="equipment" defaultValue={initial?.equipment.join(", ")} /></Field>
            <SchedulaDateField label="Начало периода" min={term.dateFrom} max={term.dateTo} value={from} disabled={busy}
                onChange={(next) => { setFrom(next); if (until < next) setUntil(next); }} />
            <SchedulaDateField label="Конец периода" min={from} max={term.dateTo} value={until} disabled={busy} onChange={setUntil} />
        </fieldset>
        <fieldset disabled={busy} className="space-y-2">
            <legend className="mb-1 font-medium">Группы на занятии</legend>
            {groups.map((a) => <div key={a.key} className="grid gap-2 rounded-md border p-2 sm:grid-cols-[2fr_2fr_1fr_auto] sm:items-end">
                <SchedulaGroupFields groups={catalog.studentGroups} initial={a} suffix={`-${a.key}`} />
                {groups.length > 1 && <Button type="button" variant="ghost" onClick={() => setGroups(groups.filter((g) => g.key !== a.key))}>Убрать</Button>}
            </div>)}
            <Button type="button" variant="outline" size="sm" disabled={groups.length >= 50} onClick={() => setGroups([...groups, { key: nextKey.current++, group: "", subgroup: "", course: 1 }])}>Добавить группу</Button>
        </fieldset>
        <fieldset disabled={busy} className="grid min-w-0 gap-3 sm:grid-cols-2">
            <Field label="План, ак. ч."><Input type="number" required min={1} max={maxHours} value={plan} onChange={(e) => setPlan(e.target.value)} /></Field>
            <Field label="За занятие, ак. ч."><select required className={selectStyle} value={perClass} onChange={(e) => setPerClass(e.target.value)}>
                {!catalog.academicDurations[Number(perClass) - 1] && <option value={perClass} disabled>Выберите длительность</option>}
                {catalog.academicDurations.map((minutes, index) => <option key={minutes} value={index + 1}>{index + 1} ак. ч. · {durationLabel(minutes)}</option>)}
            </select></Field>
        </fieldset>
        {Number(plan) > 0 && Number(perClass) > 0 && <p aria-live="polite" className="text-sm">{classCount(Number(plan), Number(perClass))}</p>}
        {error && <p role="alert" className="text-destructive">{error}</p>}
        <div className="flex flex-wrap gap-2"><Button disabled={busy} type="submit">Сохранить</Button>
            <Button disabled={busy} type="button" variant="outline" onClick={onBack}>К реестру</Button></div>
    </form>;
}
