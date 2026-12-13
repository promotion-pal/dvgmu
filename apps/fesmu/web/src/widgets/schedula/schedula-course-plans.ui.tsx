import { departments, departmentSubjectOptions } from "./schedula-planner.utils";
import { useRef, useState, type FormEvent } from "react";
import { ConnectError } from "@connectrpc/connect";
import { toast } from "sonner";
import type { Term } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import { EventType, PeriodType } from "@fesmu/contract/schedula/enum/schedule.enum_pb";
import type { CatalogFetchResponse, CoursePlan, Faculty } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { Button } from "@/shared/ui/button";
import { Checkbox } from "@/shared/ui/checkbox";
import { Input } from "@/shared/ui/input";
import { CommonServiceError } from "@/shared/components/state";
import { schedulaClient } from "./schedula.api";
import { usePlannerQuery } from "./schedula-planner.fn";
import { SchedulaSelect } from "./schedula-select.ui";
import { SchedulaDeleteButton } from "./schedula-delete.ui";
import { SchedulaDateField } from "./schedula-date-field.ui";
import { dateLabel, eventTypes, periodTypes } from "./schedula.utils";
import { isCycleType, maxCycleHours } from "./schedula-cycles.utils";
import { PlxFileForm, type PlxDraft } from "./schedula-plx-file.ui";
import { conflictingElectiveLines, mergePlxLines, planDiscipline, plxPlanChanges, plxPlanLines, type PlanLine } from "./schedula-plx-plan.utils";

const courses = Array.from({ length: 6 }, (_, index) => ({ value: index + 1, label: `${index + 1} курс` }));
const field = "grid min-w-0 gap-1 text-sm";

export function SchedulaCoursePlans({ catalog, term, initialPlanId, onBack, refreshCatalog }: {
    catalog: CatalogFetchResponse; term: Term; initialPlanId?: string; onBack: () => void; refreshCatalog: () => void;
}) {
    const [version, setVersion] = useState(0);
    const [planId, setPlanId] = useState(initialPlanId);
    const [facultyId, setFacultyId] = useState<string>();
    const [editingFaculty, setEditingFaculty] = useState(false);
    const [openingPlx, setOpeningPlx] = useState(false);
    const [plxDraft, setPlxDraft] = useState<PlxDraft>();
    const heading = useRef<HTMLHeadingElement>(null);
    const result = usePlannerQuery(schedulaClient.coursePlanFetch, { termId: term.id }, version);
    const { data, error: loadError } = result?.version === version ? result : {};
    const reload = () => setVersion(v => v + 1);
    const plan = data?.plans.find((p) => plxDraft ? p.facultyId === facultyId && p.course === plxDraft.plan.course : p.id === planId);
    const faculty = data?.faculties.find((f) => f.id === (plan?.facultyId ?? facultyId)) ?? data?.faculties[0];
    const freeCourses = courses.filter(({ value }) => !data?.plans.some((p) => p.facultyId === faculty?.id && p.course === value));
    const editingPlan = !!faculty && data?.canManage && (plxDraft || plan || planId === "new");
    const closePlan = () => { setFacultyId(plan?.facultyId ?? faculty?.id); setPlanId(undefined); setPlxDraft(undefined); };
    return <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 ref={heading} tabIndex={-1} className="text-lg font-semibold">Учебные планы · {term.name}</h2>
            {!editingPlan && !editingFaculty && !openingPlx && <Button variant="outline" size="sm" onClick={onBack}>К реестру</Button>}</div>
        {loadError ? <CommonServiceError service="schedula" hint={loadError} onRetry={reload} /> : !data ? <p role="status">Загружаем учебные планы…</p> :
            editingFaculty ? <FacultyForm faculty={facultyId ? faculty : undefined} onCancel={() => setEditingFaculty(false)}
                onSaved={(id) => { setFacultyId(id); setEditingFaculty(false); reload(); }} /> :
            openingPlx && faculty && data.canManage ? <PlxFileForm term={term} facultyName={faculty.name}
                onSelect={(draft) => { setFacultyId(faculty.id); setPlxDraft(draft); setOpeningPlx(false); }}
                onClose={() => setOpeningPlx(false)} /> :
            editingPlan && faculty ? <PlanForm key={plxDraft ? "plx" : planId} plan={plan} plxDraft={plxDraft}
                faculty={faculty} catalog={catalog} term={term} courseOptions={plan ? courses : freeCourses}
                onClose={closePlan} onSaved={() => { closePlan(); reload(); refreshCatalog(); }} /> : <>
                <div className="flex flex-wrap items-end gap-2">
                    {!!data.faculties.length && <SchedulaSelect label="Факультет" value={faculty?.id} options={data.faculties.map((f) => ({ value: f.id, label: f.name }))}
                        onChange={(id) => { setFacultyId(id); setPlanId(undefined); }} />}
                    {data.canManage && <><Button variant="outline" onClick={() => { setPlanId(undefined); setFacultyId(undefined); setEditingFaculty(true); }}>Добавить факультет</Button>
                        {faculty && <><Button variant="outline" onClick={() => { setFacultyId(faculty.id); setEditingFaculty(true); }}>Настроить факультет</Button>
                            <Button variant="outline" onClick={() => setOpeningPlx(true)}>Загрузить PLX</Button></>}</>}
                </div>
                {faculty ? <>
                    {data.plans.filter((p) => p.facultyId === faculty.id).map((p) => <article key={p.id} className="@container space-y-2 rounded-lg border p-3">
                        <div className="grid items-center gap-2 @md:grid-cols-[1fr_auto]"><h3 className="font-semibold">{p.course} курс</h3>
                            {data.canManage && <div className="grid gap-2 @xs:grid-cols-2">
                                <Button size="sm" variant="outline" onClick={() => setPlanId(p.id)}>Изменить план</Button>
                                <SchedulaDeleteButton label="Удалить план" description={`${faculty.name} · ${p.course} курс. Нагрузка плана тоже будет удалена.`}
                                    onDelete={() => schedulaClient.coursePlanDelete({ planId: p.id, revision: p.revision })}
                                    onDeleted={() => { reload(); refreshCatalog(); toast.success("Учебный план удалён"); }}
                                    focusAfterDelete={heading} />
                            </div>}</div>
                        <p className="text-sm">Обучение с {dateLabel(p.dateFrom)} по {dateLabel(p.dateTo)} · {p.groups.length ? `Группы: ${p.groups.join(", ")}` : "Группы пока не назначены"}</p>
                        <ul className="space-y-1 text-sm">{p.disciplines.map((d) => <li key={d.id}>{catalog.catalog?.subjects.find((s) => s.id === d.subjectId)?.name}
                            {" · "}{eventTypes[d.type]}{d.subgroup && ` · подгруппа ${d.subgroup}`} · {d.plannedHours} ак. ч. на группу · по {d.hoursPerClass} за занятие</li>)}</ul>
                        <p className="text-sm text-muted-foreground">КУГ · {p.calendar.map((span) => `${periodTypes[span.type]} ${dateLabel(span.dateFrom)} – ${dateLabel(span.dateTo)}`).join(" · ")}</p>
                    </article>)}
                    {!data.plans.some((p) => p.facultyId === faculty.id) && <p className="text-sm text-muted-foreground">На этот семестр пока нет планов факультета.</p>}
                    {data.canManage && freeCourses.length > 0 && <Button onClick={() => setPlanId("new")}>Добавить план курса</Button>}
                </> : <p className="text-sm text-muted-foreground">Факультеты пока не заведены.</p>}
            </>}
    </section>;
}

function FacultyForm({ faculty, onSaved, onCancel }: { faculty?: Faculty; onSaved: (id: string) => void; onCancel: () => void }) {
    const [id] = useState(() => faculty?.id ?? crypto.randomUUID());
    const [error, setError] = useState("");
    const [busy, setBusy] = useState(false);
    const submit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        setError(""); setBusy(true);
        try {
            await schedulaClient.facultySave({ faculty: { id, revision: faculty?.revision, name: String(form.get("name")) } });
            onSaved(id);
        } catch (cause) { setError(ConnectError.from(cause).rawMessage); }
        finally { setBusy(false); }
    };
    return <form className="space-y-3" onSubmit={submit}>
        <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
            <label className={field}>Название факультета<Input name="name" required maxLength={128} defaultValue={faculty?.name} placeholder="Лечебное дело" /></label>
        </fieldset>
        {error && <p role="alert" className="text-destructive">{error}</p>}
        <div className="flex gap-2"><Button disabled={busy}>Сохранить факультет</Button><Button type="button" disabled={busy} variant="outline" onClick={onCancel}>Отмена</Button></div>
    </form>;
}

const newDiscipline = (): PlanLine => ({ id: crypto.randomUUID(), subjectId: "", departmentId: 0, type: EventType.CLASS, subgroup: "", plannedHours: "", hoursPerClass: "2" });

function PlanForm({ plan, plxDraft, faculty, catalog, term, courseOptions, onClose, onSaved }: {
    plan?: CoursePlan; plxDraft?: PlxDraft; faculty: Faculty; catalog: CatalogFetchResponse; term: Term; courseOptions: typeof courses;
    onClose: () => void; onSaved: () => void;
}) {
    const [id] = useState(() => plan?.id ?? crypto.randomUUID());
    const [course, setCourse] = useState(plan?.course ?? plxDraft?.plan.course ?? courseOptions[0].value);
    const [from, setFrom] = useState(plan?.dateFrom ?? (plxDraft?.semester.dateFrom && plxDraft.semester.dateFrom >= term.dateFrom ? plxDraft.semester.dateFrom : term.dateFrom));
    const [to, setTo] = useState(plan?.dateTo ?? (plxDraft?.semester.dateTo && plxDraft.semester.dateTo <= term.dateTo ? plxDraft.semester.dateTo : term.dateTo));
    const [groups, setGroups] = useState(() => plan?.groups.map((group) => ({ key: crypto.randomUUID(), group })) ?? []);
    const subjects = catalog.catalog?.subjects ?? [];
    const [lines, setLines] = useState(() => {
        const current: PlanLine[] = (plan?.disciplines ?? []).map(d => ({
            id: d.id, subjectId: d.subjectId, type: d.type, subgroup: d.subgroup, instructorId: d.instructorId,
            departmentId: d.departmentId || subjects.find((subject) => subject.id === d.subjectId)?.departmentId || 0,
            plannedHours: String(d.plannedHours), hoursPerClass: String(d.hoursPerClass),
        }));
        return plxDraft ? plxPlanLines(current, plxDraft.hours, subjects, departments, plxDraft.semester.optional) : plan ? current : [newDiscipline()];
    });
    const [calendar, setCalendar] = useState<{ key: string; type: PeriodType; dateFrom: string; dateTo: string }[]>(() => (plan?.calendar ?? [{ type: PeriodType.CLASSES, dateFrom: from, dateTo: to }]).map((p) => ({ ...p, key: crypto.randomUUID() })));
    const [error, setError] = useState("");
    const [busy, setBusy] = useState(false);
    const [verified, setVerified] = useState("");
    const setLine = (id: string, values: Partial<PlanLine>) => setLines(lines.map((line) => line.id === id ? { ...line, ...values } : line));
    const setPeriod = (key: string, values: Partial<(typeof calendar)[number]>) => setCalendar(calendar.map((p) => p.key === key ? { ...p, ...values } : p));
    const merged = plxDraft ? mergePlxLines(lines) : { lines, error: "" };
    const input = {
        id, revision: plan?.revision ?? 0, termId: term.id, facultyId: faculty.id, course, dateFrom: from, dateTo: to,
        groups: groups.map((g) => g.group.trim()),
        calendar: calendar.map(({ type, dateFrom, dateTo }) => ({ type, dateFrom, dateTo })),
        disciplines: merged.lines.map(planDiscipline),
    };
    const previewKey = plxDraft ? JSON.stringify(input) : "";
    const confirmedPreview = !!verified && verified === previewKey;
    const changes = plxDraft && plxPlanChanges(plan, input);
    const electiveConflicts = plxDraft ? conflictingElectiveLines(lines, plxDraft.semester.optional, subjects) : new Set<string>();
    const knownGroups = new Set([...catalog.studentGroups.filter(g => g.courses.includes(course)).map(g => g.group), ...(plan?.groups ?? [])]);
    const submit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (plxDraft) {
            if (merged.error) { setError(merged.error); return; }
            if (electiveConflicts.size) { setError("В плане есть ручные строки другого варианта электива. Проверьте отмеченные строки."); return; }
            if (!input.groups.length || input.groups.some(group => !knownGroups.has(group))) {
                setError("Выберите группы курса из справочника или сохраните группы действующего плана.");
                return;
            }
            if (merged.lines.some(line => !line.subjectId || !line.departmentId || line.type === EventType.UNSPECIFIED ||
                subjects.find(subject => subject.id === line.subjectId)?.departmentId !== line.departmentId)) {
                setError("Укажите вид занятий и сопоставьте дисциплины с закреплёнными кафедрами в справочнике.");
                return;
            }
        }
        setBusy(true); setError("");
        const request = { plan: { ...input, disciplines: input.disciplines.map(row => ({ ...row, instructorId: "" })) } };
        try {
            if (plxDraft && !confirmedPreview) {
                await schedulaClient.coursePlanPreview(request);
                setVerified(previewKey);
                return;
            }
            if (!changes || !changes.same) await schedulaClient.coursePlanSave(request);
            onSaved();
        } catch (cause) {
            setVerified("");
            setError(ConnectError.from(cause).rawMessage);
        }
        finally { setBusy(false); }
    };
    return <form className="space-y-4" onSubmit={submit}>
        <h3 className="font-semibold">{faculty.name} · {course} курс</h3>
        {plxDraft && <aside className="space-y-1 rounded-lg border p-3 text-sm">
            <p>{plxDraft.fileName} · {plxDraft.semester.semester}-й семестр PLX</p>
            <p>Период в файле с {dateLabel(plxDraft.semester.dateFrom)} {plxDraft.semester.dateTo ? `по ${dateLabel(plxDraft.semester.dateTo)}` : "без даты окончания"}. Проверьте даты и КУГ, прежде чем подтвердить импорт.</p>
            <p>Сопоставьте дисциплины, проверьте набор групп и укажите длительность занятий и дневных циклов в академических часах.</p>
            {!!changes && changes.removed > 0 && <p>Будет удалено строк действующего плана: {changes.removed}. Проверьте выбранные варианты элективов.</p>}
        </aside>}
        <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-3">
            <SchedulaSelect label="Курс" options={courseOptions} value={course} onChange={setCourse} disabled={busy || !!plan || !!plxDraft} />
            <SchedulaDateField label="Начало обучения" value={from} min={term.dateFrom} max={to} disabled={busy}
                onChange={(date) => { setFrom(date); setPeriod(calendar[0].key, { dateFrom: date }); }} />
            <SchedulaDateField label="Окончание обучения" value={to} min={from} max={term.dateTo} disabled={busy}
                onChange={(date) => { setTo(date); setPeriod(calendar[calendar.length - 1].key, { dateTo: date }); }} />
        </fieldset>
        <fieldset disabled={busy} className="space-y-2">
            <legend className="mb-1 font-medium">Группы курса</legend>
            <datalist id="plan-groups">{catalog.studentGroups.filter((g) => g.courses.includes(course)).map((g) => <option key={g.group} value={g.group} />)}</datalist>
            {groups.map((g) => <div key={g.key} className="flex items-end gap-2">
                <label className={field}>Группа<Input required maxLength={128} list="plan-groups" placeholder="401" value={g.group}
                    onChange={(e) => setGroups(groups.map((row) => row.key === g.key ? { ...row, group: e.target.value } : row))} /></label>
                <Button type="button" variant="ghost" onClick={() => setGroups(groups.filter((row) => row.key !== g.key))}>Убрать группу</Button></div>)}
            <Button type="button" variant="outline" size="sm" onClick={() => setGroups([...groups, { key: crypto.randomUUID(), group: "" }])}>Добавить группу</Button>
        </fieldset>
        <fieldset disabled={busy} className="space-y-2"><legend className="mb-1 font-medium">Нагрузка каждой группы</legend>
            {lines.map((d) => <div key={d.id} className="grid gap-2 rounded-lg border p-3 sm:grid-cols-3">
                {d.source && <p className="text-sm text-muted-foreground sm:col-span-3">
                    PLX · Блок {d.source.code} · {d.source.name} · {d.source.kinds.join(", ")} · {d.source.department || "Кафедра в файле не указана"}
                    {d.source.departmentNumber && d.source.departmentAbbreviation && ` (${d.source.departmentNumber}-${d.source.departmentAbbreviation})`}
                    {d.source.requiresChoice && " · подтвердите вид занятия"}
                </p>}
                {electiveConflicts.has(d.id) && <p className="text-sm text-destructive sm:col-span-3">Ручная строка другого варианта электива. Проверьте, какую нагрузку сохранить.</p>}
                <SchedulaSelect required label="Кафедра" placeholder="Выберите кафедру" options={departments}
                    value={d.departmentId || undefined} disabled={busy} onChange={(departmentId) => setLine(d.id, { departmentId, subjectId: "", instructorId: "" })} />
                <SchedulaSelect key={d.departmentId} required label="Дисциплина" placeholder="Выберите дисциплину"
                    options={departmentSubjectOptions(plxDraft ? subjects.filter(subject => !!subject.departmentId) : subjects, d.departmentId)}
                    value={d.subjectId || undefined} disabled={busy || !d.departmentId} onChange={(subjectId) =>
                        setLine(d.id, { subjectId, instructorId: subjectId === d.subjectId ? d.instructorId : "" })} />
                <SchedulaSelect required label="Вид занятия" placeholder="Выберите вид занятия"
                    options={Object.entries(eventTypes).slice(1).map(([v, label]) => ({ value: Number(v) as EventType, label }))}
                    value={d.type || undefined} disabled={busy} onChange={(type) => setLine(d.id, { type })} />
                <label className={field}>Подгруппа<Input value={d.subgroup} required={d.type === EventType.CLINICAL_CYCLE} maxLength={128}
                    placeholder={d.type === EventType.CLINICAL_CYCLE ? "Укажите подгруппу" : "Вся группа"} onChange={(e) => setLine(d.id, { subgroup: e.target.value })} /></label>
                <label className={field}>План на группу, ак. ч.<Input required type="number" min={1} max={2147483647} value={d.plannedHours} onChange={(e) => setLine(d.id, { plannedHours: e.target.value })} /></label>
                <label className={field}>{isCycleType(d.type) ? "На день цикла, ак. ч." : "За занятие, ак. ч."}
                    <Input required type="number" min={1} max={isCycleType(d.type) ? maxCycleHours : catalog.academicDurations.length}
                        value={d.hoursPerClass} onChange={(e) => setLine(d.id, { hoursPerClass: e.target.value })} /></label>
                {lines.length > 1 && <Button type="button" className="self-end" variant="ghost" onClick={() => setLines(lines.filter((row) => row.id !== d.id))}>Убрать строку</Button>}
            </div>)}
            <Button type="button" variant="outline" size="sm" onClick={() => setLines([...lines, newDiscipline()])}>Добавить дисциплину</Button>
        </fieldset>
        <fieldset disabled={busy} className="space-y-2"><legend className="mb-1 font-medium">Календарный учебный график (КУГ)</legend>
            {calendar.map((p) => <div key={p.key} className="grid gap-2 rounded-lg border p-3 sm:grid-cols-3">
                <SchedulaSelect label="Вид периода" value={p.type} disabled={busy} onChange={(type) => setPeriod(p.key, { type })}
                    options={Object.entries(periodTypes).slice(1).map(([v, label]) => ({ value: Number(v) as PeriodType, label }))} />
                <SchedulaDateField label="Начало периода" min={from} max={p.dateTo >= from && p.dateTo < to ? p.dateTo : to} value={p.dateFrom} disabled={busy} onChange={(dateFrom) => setPeriod(p.key, { dateFrom })} />
                <SchedulaDateField label="Конец периода" min={p.dateFrom > from && p.dateFrom <= to ? p.dateFrom : from} max={to} value={p.dateTo} disabled={busy} onChange={(dateTo) => setPeriod(p.key, { dateTo })} />
                {calendar.length > 1 && <Button type="button" variant="ghost" onClick={() => setCalendar(calendar.filter((row) => row.key !== p.key))}>Убрать период</Button>}
            </div>)}
            <Button type="button" variant="outline" size="sm" onClick={() => setCalendar([...calendar, { key: crypto.randomUUID(), type: PeriodType.EXAMS, dateFrom: "", dateTo: to }])}>Добавить период КУГ</Button>
        </fieldset>
        {plxDraft && !plan && <label className="flex items-start gap-2 text-sm">
            <Checkbox required disabled={busy} className="mt-0.5" />
            Календарный учебный график и состав групп сверены.
        </label>}
        {error && <p role="alert" className="text-destructive">{error}</p>}
        {confirmedPreview && changes && <div role="status" className="rounded-lg border p-3 text-sm">
            {changes.same ? "План уже содержит эти данные." :
                `Проверка пройдена. Добавить строк: ${changes.added}, изменить: ${changes.changed}, удалить: ${changes.removed}.`}
            {(changes.dateChanged || changes.groupsChanged) && " Также изменятся даты, КУГ или состав групп."}
        </div>}
        <div className="flex flex-wrap gap-2">
            <Button disabled={busy}>{plxDraft ? (confirmedPreview ? changes && changes.same ? "Закрыть" : "Подтвердить импорт" : "Проверить изменения") : "Сохранить план"}</Button>
            <Button type="button" disabled={busy} variant="outline" onClick={onClose}>Отмена</Button>
        </div>
    </form>;
}
