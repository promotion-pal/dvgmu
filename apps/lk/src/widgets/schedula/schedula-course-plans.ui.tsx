import { useRef, useState, type FormEvent } from "react";
import { ConnectError } from "@connectrpc/connect";
import { toast } from "sonner";
import type { Term } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import { EventType, PeriodType } from "@fesmu/contract/schedula/enum/schedule.enum_pb";
import type { CatalogFetchResponse, CoursePlan, Faculty, PlxDepartmentMapping } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { Button } from "@/widgets/schedula/shared/ui/button";
import { Checkbox } from "@/widgets/schedula/shared/ui/checkbox";
import { Input } from "@/widgets/schedula/shared/ui/input";
import { CommonServiceError } from "@/widgets/schedula/shared/components/state";
import { schedulaClient } from "./schedula.api";
import { TEACHING_DEPARTMENT_OPTIONS as departments } from "@/widgets/schedula/shared/config/departments";
import { departmentSubjectOptions } from "./schedula-planner.utils";
import { usePlannerQuery } from "./schedula-planner.fn";
import { SchedulaSelect } from "./schedula-select.ui";
import { SchedulaDeleteButton } from "./schedula-delete.ui";
import { SchedulaDateField } from "./schedula-date-field.ui";
import { dateLabel, eventTypeOptions, eventTypes, periodTypes } from "./schedula.utils";
import { isCycleType, maxCycleHours } from "./schedula-cycles.utils";
import { PlxDepartmentChoice, PlxDepartmentMappings } from "./schedula-plx-departments.ui";
import { defaultCycleFromCourse } from "./schedula-plx.utils";
import { PlxFileForm, type PlxDraft } from "./schedula-plx-file.ui";
import {
    catalogDepartments, conflictingElectiveLines, freePlanSemesters, planDates, mergePlxLines, planDiscipline, plxDepartmentGroups,
    plxPlanChanges, plxPlanLines, selectPlanDepartment, type PlanLine,
} from "./schedula-plx-plan.utils";

const courses = Array.from({ length: 6 }, (_, index) => ({ value: index + 1, label: `${index + 1} курс` }));
const periodTypeOptions = Object.entries(periodTypes).slice(1).map(([value, label]) => ({ value: Number(value) as PeriodType, label }));
const field = "grid min-w-0 gap-1 text-sm";

export function SchedulaCoursePlans({ catalog, term, initialPlanId, onBack, refreshCatalog }: {
    catalog: CatalogFetchResponse; term: Term; initialPlanId?: string; onBack: () => void; refreshCatalog: () => void;
}) {
    const [version, setVersion] = useState(0);
    const [planId, setPlanId] = useState(initialPlanId);
    const [facultyId, setFacultyId] = useState<string>();
    const [editingFaculty, setEditingFaculty] = useState(false);
    const [openingPlx, setOpeningPlx] = useState(false);
    const [plxDrafts, setPlxDrafts] = useState<PlxDraft[]>();
    const heading = useRef<HTMLHeadingElement>(null);
    const result = usePlannerQuery(schedulaClient.coursePlanFetch, { termId: term.id }, version);
    const { data, error: loadError } = result?.version === version ? result : {};
    const reload = () => setVersion(v => v + 1);
    const plan = data?.plans.find((p) => p.id === planId);
    const faculty = data?.faculties.find((f) => f.id === (plan?.facultyId ?? facultyId)) ?? data?.faculties[0];
    const subjectNames = new Map(catalog.catalog?.subjects.map(subject => [subject.id, subject.name]));
    const plans = data?.plans.filter(p => p.facultyId === faculty?.id) ?? [];
    const freeCourses = courses.filter(({ value }) => freePlanSemesters(!!term.academicYear, plans, value).length);
    const editingPlan = !!faculty && data?.canManage && (plxDrafts || plan || planId === "new");
    const closePlan = () => { setFacultyId(plan?.facultyId ?? faculty?.id); setPlanId(undefined); setPlxDrafts(undefined); };
    return <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 ref={heading} tabIndex={-1} className="text-lg font-semibold">Учебные планы · {term.name}</h2>
            {!editingPlan && !editingFaculty && !openingPlx && <Button variant="outline" size="sm" onClick={onBack}>К реестру</Button>}</div>
        {loadError ? <CommonServiceError service="schedula" hint={loadError} onRetry={reload} /> : !data ? <p role="status">Загружаем учебные планы…</p> :
            editingFaculty ? <FacultyForm term={term} faculty={facultyId ? faculty : undefined} onCancel={() => setEditingFaculty(false)}
                onSaved={(id) => { setFacultyId(id); setEditingFaculty(false); reload(); }} /> :
            openingPlx && faculty && data.canManage ? <PlxFileForm term={term} facultyName={faculty.name} cycleFromCourse={faculty.cycleFromCourse || defaultCycleFromCourse}
                onSelect={(draft) => { setFacultyId(faculty.id); setPlxDrafts(draft); setOpeningPlx(false); }}
                onClose={() => setOpeningPlx(false)} /> :
            editingPlan && faculty ? <PlanForm key={plxDrafts ? "plx" : planId} plan={plan} plans={plans} plxDrafts={plxDrafts}
                faculty={faculty} catalog={catalog} term={term} mappings={data.plxDepartments} courseOptions={plan || plxDrafts ? courses : freeCourses}
                onClose={() => { closePlan(); if (plxDrafts) reload(); }} onSaved={() => { closePlan(); reload(); refreshCatalog(); }} /> : <>
                <div className="flex flex-wrap items-end gap-2">
                    {!!data.faculties.length && <SchedulaSelect label="Факультет" value={faculty?.id} options={data.faculties.map((f) => ({ value: f.id, label: f.name }))}
                        onChange={(id) => { setFacultyId(id); setPlanId(undefined); }} />}
                    {data.canManage && <><Button variant="outline" onClick={() => { setPlanId(undefined); setFacultyId(undefined); setEditingFaculty(true); }}>Добавить факультет</Button>
                        {faculty && <><Button variant="outline" onClick={() => { setFacultyId(faculty.id); setEditingFaculty(true); }}>Настроить факультет</Button>
                            <Button variant="outline" onClick={() => setOpeningPlx(true)}>Загрузить PLX</Button></>}</>}
                </div>
                {data.canManage && !!data.plxDepartments.length && <PlxDepartmentMappings mappings={data.plxDepartments} onSaved={reload} />}
                {faculty ? <>
                    {plans.map((p) => <article key={p.id} className="@container space-y-2 rounded-lg border p-3">
                        <div className="grid items-center gap-2 @md:grid-cols-[1fr_auto]"><h3 className="font-semibold">{p.course} курс{!!p.semester && ` · ${p.semester}-й семестр`}</h3>
                            {data.canManage && <div className="grid gap-2 @xs:grid-cols-2">
                                <Button size="sm" variant="outline" onClick={() => setPlanId(p.id)}>Изменить план</Button>
                                <SchedulaDeleteButton label="Удалить план" description={`${faculty.name} · ${p.course} курс${p.semester ? ` · ${p.semester}-й семестр` : ""}. Нагрузка плана тоже будет удалена.`}
                                    onDelete={() => schedulaClient.coursePlanDelete({ planId: p.id, revision: p.revision })}
                                    onDeleted={() => { reload(); refreshCatalog(); toast.success("Учебный план удалён"); }}
                                    focusAfterDelete={heading} />
                            </div>}</div>
                        <p className="text-sm">Обучение с {dateLabel(p.dateFrom)} по {dateLabel(p.dateTo)} · {p.groups.length ? `Группы: ${p.groups.join(", ")}` : "Группы пока не назначены"}</p>
                        <ul className="space-y-1 text-sm">{p.disciplines.map((d) => <li key={d.id}>{subjectNames.get(d.subjectId)}
                            {" · "}{eventTypes[d.type]}{d.subgroup && ` · подгруппа ${d.subgroup}`} · {d.plannedHours} ак. ч. на группу · по {d.hoursPerClass} за занятие</li>)}</ul>
                        <p className="text-sm text-muted-foreground">КУГ · {p.calendar.map((span) => `${periodTypes[span.type]} ${dateLabel(span.dateFrom)} – ${dateLabel(span.dateTo)}`).join(" · ")}</p>
                    </article>)}
                    {!plans.length && <p className="text-sm text-muted-foreground">В выбранном периоде пока нет планов факультета.</p>}
                    {data.canManage && freeCourses.length > 0 && <Button onClick={() => setPlanId("new")}>Добавить план курса</Button>}
                </> : <p className="text-sm text-muted-foreground">Факультеты пока не заведены.</p>}
            </>}
    </section>;
}

function FacultyForm({ term, faculty, onSaved, onCancel }: { term: Term; faculty?: Faculty; onSaved: (id: string) => void; onCancel: () => void }) {
    const [id] = useState(() => faculty?.id ?? crypto.randomUUID());
    const [error, setError] = useState("");
    const [busy, setBusy] = useState(false);
    const submit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        setError(""); setBusy(true);
        try {
            await schedulaClient.facultySave({
                termId: term.academicYear ? term.id : undefined,
                faculty: { id, revision: faculty?.revision, name: String(form.get("name")),
                    cycleFromCourse: term.academicYear ? Number(form.get("cycleFromCourse")) : undefined },
            });
            onSaved(id);
        } catch (cause) { setError(ConnectError.from(cause).rawMessage); }
        finally { setBusy(false); }
    };
    return <form className="space-y-3" onSubmit={submit}>
        <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
            <label className={field}>Название факультета<Input name="name" required maxLength={128} defaultValue={faculty?.name} placeholder="Лечебное дело" /></label>
            {!!term.academicYear && <SchedulaSelect label="Первый старший курс" name="cycleFromCourse" required options={courses}
                defaultValue={faculty?.cycleFromCourse || defaultCycleFromCourse} disabled={busy} />}
        </fieldset>
        {!!term.academicYear && <p className="text-sm text-muted-foreground">В обоих семестрах {term.name} при импорте PLX практические занятия блока Б1
            с выбранного курса станут циклами. В сохранённых строках вид занятия останется прежним.</p>}
        {error && <p role="alert" className="text-destructive">{error}</p>}
        <div className="flex gap-2"><Button disabled={busy}>Сохранить факультет</Button><Button type="button" disabled={busy} variant="outline" onClick={onCancel}>Отмена</Button></div>
    </form>;
}

const newDiscipline = (): PlanLine => ({ id: crypto.randomUUID(), subjectId: "", departmentId: 0, type: EventType.CLASS, subgroup: "", plannedHours: "", hoursPerClass: "2" });

function planEditor(catalog: CatalogFetchResponse, term: Term, semester: number, plan?: CoursePlan, plxDraft?: PlxDraft, other?: CoursePlan, mappings?: PlxDepartmentMapping[]) {
    const subjects = catalog.catalog?.subjects ?? [];
    const current: PlanLine[] = (plan?.disciplines ?? []).map(d => ({
        id: d.id, subjectId: d.subjectId, type: d.type, subgroup: d.subgroup, instructorId: d.instructorId,
        departmentId: d.departmentId || subjects.find((subject) => subject.id === d.subjectId)?.departmentId || 0,
        plannedHours: String(d.plannedHours), hoursPerClass: String(d.hoursPerClass),
    }));
    const { dateFrom, dateTo } = plan ?? planDates(term, semester, plxDraft?.semester, other);
    const periods = plan?.calendar ?? [{ type: PeriodType.CLASSES, dateFrom, dateTo }];
    return {
        plan, plxDraft, semester, dateFrom, dateTo, id: plan?.id ?? crypto.randomUUID(),
        groups: (plan?.groups ?? []).map(group => ({ key: crypto.randomUUID(), group })),
        lines: plxDraft ? plxPlanLines(current, plxDraft.hours, subjects, departments, plxDraft.semester.optional, mappings) : plan ? current : [newDiscipline()],
        calendar: periods.map(({ type, dateFrom, dateTo }) => ({ type, dateFrom, dateTo, key: crypto.randomUUID() })),
    };
}

type Editor = ReturnType<typeof planEditor>;

function preparePlan(editor: Editor, catalog: CatalogFetchResponse, termId: string, facultyId: string, course: number) {
    const { plan, plxDraft, id, semester, groups, calendar, lines } = editor;
    const subjects = catalog.catalog?.subjects ?? [];
    const merged = plxDraft ? mergePlxLines(lines, plan?.disciplines) : { lines, error: "" };
    const input = {
        id, revision: plan?.revision ?? 0, termId, facultyId, course, semester,
        dateFrom: editor.dateFrom, dateTo: editor.dateTo,
        groups: groups.map((g) => g.group.trim()),
        calendar: calendar.map(({ type, dateFrom, dateTo }) => ({ type, dateFrom, dateTo })),
        disciplines: merged.lines.map(planDiscipline),
    };
    const changes = plxDraft && plxPlanChanges(plan, input);
    const electiveConflicts = plxDraft ? conflictingElectiveLines(lines, plxDraft.semester.optional, subjects) : new Set<string>();
    let error = merged.error;
    if (plxDraft && !error) {
        const knownGroups = new Set([...catalog.studentGroups.filter(g => g.courses.includes(course)).map(g => g.group), ...(plan?.groups ?? [])]);
        const departmentIds = new Map(subjects.map(subject => [subject.id, subject.departmentId]));
        if (electiveConflicts.size) error = "В плане есть ручные строки другого варианта электива. Проверьте отмеченные строки.";
        else if (!input.groups.length || input.groups.some(group => !knownGroups.has(group))) {
            error = "Выберите группы курса из справочника или сохраните группы действующего плана.";
        } else if (merged.lines.some(line => !line.subjectId || !line.departmentId || line.type === EventType.UNSPECIFIED ||
            departmentIds.get(line.subjectId) !== line.departmentId)) {
            error = "Укажите вид занятий и сопоставьте дисциплины с закреплёнными кафедрами в справочнике.";
        }
    }
    const payload = { ...input, disciplines: input.disciplines.map(row => ({ ...row, instructorId: "" })) };
    return { payload, changes, electiveConflicts, error };
}

function PlanForm({ plan, plans, plxDrafts, faculty, catalog, term, mappings, courseOptions, onClose, onSaved }: {
    plan?: CoursePlan; plans: CoursePlan[]; plxDrafts?: PlxDraft[]; faculty: Faculty; catalog: CatalogFetchResponse; term: Term; mappings: PlxDepartmentMapping[]; courseOptions: typeof courses;
    onClose: () => void; onSaved: () => void;
}) {
    const [course, setCourse] = useState(plan?.course ?? plxDrafts?.[0].plan.course ?? courseOptions[0].value);
    const available = (course: number) => freePlanSemesters(!!term.academicYear, plans, course);
    const [editors, setEditors] = useState(() => plxDrafts ? plxDrafts.map(draft => {
        const semester = term.academicYear ? draft.semester.semester : 0;
        const existing = plans.find(p => p.course === course && p.semester === semester);
        return planEditor(catalog, term, semester, existing, draft, undefined, mappings);
    }) : [planEditor(catalog, term, plan?.semester ?? available(course)[0], plan, undefined, plans.find(p => p.course === course))]);
    const [error, setError] = useState("");
    const [busy, setBusy] = useState(false);
    const [verified, setVerified] = useState("");
    const subjects = catalog.catalog?.subjects ?? [];
    const suggestions = plxDrafts ? plxDepartmentGroups(editors.flatMap(editor => editor.lines), subjects, departments) : [];
    const applyDepartment = (lines: Set<PlanLine>, departmentId: number, pinned: boolean) => {
        setEditors(rows => rows.map(editor => ({
            ...editor, lines: editor.lines.map(line => lines.has(line) ? {
                ...selectPlanDepartment(line, departmentId, subjects), pinnedDepartmentId: pinned ? departmentId : undefined,
            } : line),
        })));
    };
    const prepared = editors.map(editor => preparePlan(editor, catalog, term.id, faculty.id, course));
    const request = { plan: prepared[0].payload, secondPlan: prepared[1]?.payload };
    const previewKey = plxDrafts ? JSON.stringify(request) : "";
    const confirmedPreview = !!verified && verified === previewKey;
    const unchanged = prepared.every(item => item.changes?.same);
    const selectSemester = (semester: number, nextCourse = course) => {
        const current = editors[0];
        const previous = planDates(term, current.semester, undefined, plans.find(p => p.course === course));
        const first = current.calendar[0];
        const adjusting = current.calendar.length === 1 && first.dateFrom === previous.dateFrom && first.dateTo === previous.dateTo;
        const dates = planDates(term, semester, undefined, plans.find(p => p.course === nextCourse));
        setCourse(nextCourse);
        setEditors([{ ...current, semester, ...(adjusting && { ...dates, calendar: [{ ...first, ...dates }] }) }]);
    };
    const submit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const invalid = prepared.find(item => item.error);
        if (invalid) {
            setError((invalid.payload.semester ? `${invalid.payload.semester}-й семестр. ` : "") + invalid.error);
            return;
        }
        if (request.secondPlan && request.plan.dateTo >= request.secondPlan.dateFrom) {
            setError("Второй семестр должен начинаться после окончания первого.");
            return;
        }
        setBusy(true); setError("");
        try {
            if (plxDrafts && !confirmedPreview) {
                await schedulaClient.coursePlanPreview(request);
                setVerified(previewKey);
                return;
            }
            if (!unchanged) await schedulaClient.coursePlanSave(request);
            onSaved();
        } catch (cause) {
            setVerified("");
            setError(ConnectError.from(cause).rawMessage);
        }
        finally { setBusy(false); }
    };
    return <form className="space-y-4" onSubmit={submit}>
        <h3 className="font-semibold">{faculty.name} · {course} курс</h3>
        {!plan && !plxDrafts && <div className="grid gap-3 sm:grid-cols-2">
            <SchedulaSelect label="Курс" options={courseOptions} value={course} disabled={busy}
                onChange={next => selectSemester(available(next).includes(editors[0].semester) ? editors[0].semester : available(next)[0], next)} />
            {!!term.academicYear && <SchedulaSelect label="Семестр" disabled={busy} value={editors[0].semester} onChange={selectSemester}
                options={available(course).map(value => ({ value, label: `${value}-й семестр` }))} />}
        </div>}
        {!!suggestions.length && <fieldset disabled={busy} className="space-y-2 rounded-lg border p-3 text-sm">
            <legend className="px-1 font-medium">Предложения по кафедрам</legend>
            <p className="text-muted-foreground">Выбор заполнит пустые строки кафедры {editors.length > 1 ? "в обоих семестрах" : "в этом семестре"}.
                С флажком соответствие сразу сохранится для всех пользователей, даже если отменить импорт.</p>
            {suggestions.map(group => <PlxDepartmentChoice key={group.key} group={group} busy={busy} setBusy={setBusy}
                onApply={(departmentId, pinned) => applyDepartment(group.lines, departmentId, pinned)} />)}
        </fieldset>}
        {editors.map((editor, index) => <SemesterFields key={editor.id} editor={editor} catalog={catalog} course={course} term={term}
            prepared={prepared[index]} busy={busy} firstGroups={index ? editors[0].groups : undefined}
            update={patch => setEditors(rows => rows.map(row => row.id === editor.id ? { ...row, ...patch } : row))} />)}
        {error && <p role="alert" className="text-destructive">{error}</p>}
        {confirmedPreview && <div role="status" className="space-y-2 rounded-lg border p-3 text-sm">
            {prepared.map(({ payload, changes }) => changes && <p key={payload.id}>
                {!!payload.semester && `${payload.semester}-й семестр · `}
                {changes.same ? "План уже содержит эти данные." :
                    `Проверка пройдена. Добавить строк: ${changes.added}, изменить: ${changes.changed}, удалить: ${changes.removed}.`}
                {(changes.dateChanged || changes.groupsChanged) && " Также изменятся даты, КУГ или состав групп."}
            </p>)}
        </div>}
        <div className="flex flex-wrap gap-2">
            <Button disabled={busy}>{plxDrafts ? (confirmedPreview ? unchanged ? "Закрыть" : "Подтвердить импорт" : "Проверить изменения") : "Сохранить план"}</Button>
            <Button type="button" disabled={busy} variant="outline" onClick={onClose}>Отмена</Button>
        </div>
    </form>;
}

function SemesterFields({ editor, firstGroups, prepared, catalog, course, term, busy, update }: {
    editor: Editor; firstGroups?: Editor["groups"]; prepared: ReturnType<typeof preparePlan>; catalog: CatalogFetchResponse;
    course: number; term: Term; busy: boolean; update: (patch: Partial<Editor>) => void;
}) {
    const { plxDraft, plan, semester, calendar, lines, groups } = editor;
    const groupSuggestions = catalog.studentGroups.filter((g) => g.courses.includes(course)).map((g) => g.group);
    const { changes, electiveConflicts, payload: { dateFrom: from, dateTo: to } } = prepared;
    const subjects = catalog.catalog?.subjects ?? [];
    const availableSubjects = plxDraft ? subjects.filter(subject => subject.departmentId) : subjects;
    const departmentOptions = catalogDepartments(departments, [...subjects, ...lines]);
    const subjectOptions = new Map(Array.from(new Set(lines.map(line => line.departmentId)),
        id => [id, departmentSubjectOptions(availableSubjects, id)]));
    const setGroups = (groups: Editor["groups"]) => update({ groups });
    const setLines = (lines: PlanLine[]) => update({ lines });
    const setCalendar = (calendar: Editor["calendar"]) => update({ calendar });
    const setLine = (id: string, values: Partial<PlanLine>) => setLines(lines.map((line) => line.id === id ? { ...line, ...values } : line));
    const setPeriod = (key: string, values: Partial<Editor["calendar"][number]>) => setCalendar(calendar.map((p) => p.key === key ? { ...p, ...values } : p));
    return <section className="space-y-4">
        {!!semester && <h4 className="border-t pt-4 font-semibold">{semester}-й семестр</h4>}
        {plxDraft && <aside className="space-y-1 rounded-lg border p-3 text-sm">
            <p>{plxDraft.fileName} · {plxDraft.semester.semester}-й семестр PLX</p>
            <p>Период в файле с {dateLabel(plxDraft.semester.dateFrom)} по {dateLabel(plxDraft.semester.dateTo ?? plxDraft.semester.lastCalendarDate)}. Проверьте даты и КУГ, прежде чем подтвердить импорт.</p>
            {(from !== plxDraft.semester.dateFrom || to !== (plxDraft.semester.dateTo ?? plxDraft.semester.lastCalendarDate)) &&
                <div className="flex flex-wrap items-center gap-2">
                    <p className="text-destructive">Даты обучения отличаются от PLX. Часы будут загружены полностью.</p>
                    {!!semester && <Button type="button" disabled={busy} variant="outline" size="sm" onClick={() => {
                        const dates = planDates(term, semester, plxDraft.semester);
                        update({ ...dates, calendar: calendar.map((period, index) => ({
                            ...period,
                            ...(index === 0 && { dateFrom: dates.dateFrom }),
                            ...(index === calendar.length - 1 && { dateTo: dates.dateTo }),
                        })) });
                    }}>Взять границы семестра из PLX</Button>}
                </div>}
            <p>Сопоставьте дисциплины, проверьте набор групп и укажите длительность занятий и дневных циклов в академических часах.</p>
            {!!changes && changes.removed > 0 && <p>Будет удалено строк действующего плана: {changes.removed}. Проверьте выбранные варианты элективов.</p>}
        </aside>}
        <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
            <SchedulaDateField label="Начало обучения" value={from} min={term.dateFrom} max={to} disabled={busy}
                onChange={dateFrom => { update({ dateFrom }); setPeriod(calendar[0].key, { dateFrom }); }} />
            <SchedulaDateField label="Окончание обучения" value={to} min={from} max={term.dateTo} disabled={busy}
                onChange={dateTo => { update({ dateTo }); setPeriod(calendar[calendar.length - 1].key, { dateTo }); }} />
        </fieldset>
        <fieldset disabled={busy} className="space-y-2">
            <legend className="mb-1 font-medium">Группы курса</legend>
            {!!firstGroups?.length && !groups.length && <Button type="button" variant="outline" size="sm"
                onClick={() => setGroups(firstGroups.map(({ group }) => ({ group, key: crypto.randomUUID() })))}>Взять группы первого семестра</Button>}
            {groups.map((g) => <div key={g.key} className="flex items-end gap-2">
                <label className={field}>Группа<Input required maxLength={128} suggestions={groupSuggestions} placeholder="401" value={g.group}
                    onChange={(e) => setGroups(groups.map((row) => row.key === g.key ? { ...row, group: e.target.value } : row))} /></label>
                <Button type="button" variant="ghost" onClick={() => setGroups(groups.filter((row) => row.key !== g.key))}>Убрать группу</Button></div>)}
            <Button type="button" variant="outline" size="sm" onClick={() => setGroups([...groups, { key: crypto.randomUUID(), group: "" }])}>Добавить группу</Button>
        </fieldset>
        <fieldset disabled={busy} className="space-y-2"><legend className="mb-1 font-medium">Нагрузка каждой группы</legend>
            {lines.map((d) => <div key={d.id} className="grid gap-2 rounded-lg border p-3 sm:grid-cols-3">
                {d.source && <p className="text-sm text-muted-foreground sm:col-span-3">
                    PLX · Блок {d.source.code} · {d.source.name} · {d.source.kinds.join(", ")} · {d.source.department || "Кафедра в файле не указана"}
                    {d.source.departmentNumber && d.source.departmentAbbreviation && ` (${d.source.departmentNumber}-${d.source.departmentAbbreviation})`}
                    {d.pinnedDepartmentId === d.departmentId && " · Закреплено для следующих импортов"}
                    {d.source.requiresChoice && " · подтвердите вид занятия"}
                </p>}
                {electiveConflicts.has(d.id) && <p className="text-sm text-destructive sm:col-span-3">Ручная строка другого варианта электива. Проверьте, какую нагрузку сохранить.</p>}
                {d.source && !!d.departmentId && !d.subjectId && <p className="text-sm text-muted-foreground sm:col-span-3">
                    {subjectOptions.get(d.departmentId)?.length
                        ? "Не удалось однозначно сопоставить дисциплину. Проверьте кафедру и выберите дисциплину вручную."
                        : "За этим кодом MDM нет дисциплин в каталоге. Проверьте кафедру или дополните справочник."}
                </p>}
                <SchedulaSelect required label="Кафедра" placeholder="Выберите кафедру" options={departmentOptions}
                    value={d.departmentId || undefined} disabled={busy} onChange={(departmentId) => setLine(d.id, selectPlanDepartment(d, departmentId, subjects))} />
                <SchedulaSelect key={d.departmentId} required label="Дисциплина" placeholder="Выберите дисциплину"
                    options={subjectOptions.get(d.departmentId) ?? []}
                    value={d.subjectId || undefined} disabled={busy || !d.departmentId} onChange={(subjectId) =>
                        setLine(d.id, { subjectId, instructorId: subjectId === d.subjectId ? d.instructorId : "" })} />
                <SchedulaSelect required label="Вид занятия" placeholder="Выберите вид занятия"
                    options={eventTypeOptions}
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
                    options={periodTypeOptions} />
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
    </section>;
}
