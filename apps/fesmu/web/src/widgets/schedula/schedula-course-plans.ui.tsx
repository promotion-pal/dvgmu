import { departments, departmentSubjectOptions } from "./schedula-planner.utils";
import { useEffect, useState, type FormEvent } from "react";
import { ConnectError } from "@connectrpc/connect";
import type { Term } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import { EventType, PeriodType } from "@fesmu/contract/schedula/enum/schedule.enum_pb";
import type { CatalogFetchResponse, CoursePlan, CoursePlanFetchResponse, Faculty } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { CommonServiceError } from "@/shared/components/state";
import { schedulaClient } from "./schedula.api";
import { SchedulaSelect } from "./schedula-select.ui";
import { SchedulaDateField } from "./schedula-date-field.ui";
import { dateLabel, eventTypes, periodTypes } from "./schedula.utils";

const courses = Array.from({ length: 6 }, (_, index) => ({ value: index + 1, label: `${index + 1} курс` }));
const field = "grid min-w-0 gap-1 text-sm";

export function SchedulaCoursePlans({ catalog, term, initialId, onBack, refreshCatalog }: {
    catalog: CatalogFetchResponse; term: Term; initialId?: string; onBack: () => void; refreshCatalog: () => void;
}) {
    const [data, setData] = useState<CoursePlanFetchResponse>();
    const [loadError, setLoadError] = useState("");
    const [version, setVersion] = useState(0);
    const [planId, setPlanId] = useState(initialId);
    const [facultyId, setFacultyId] = useState<string>();
    const [editingFaculty, setEditingFaculty] = useState(false);
    useEffect(() => {
        const controller = new AbortController();
        schedulaClient.coursePlanFetch({ termId: term.id }, { signal: controller.signal }).then(
            (next) => { if (!controller.signal.aborted) { setData(next); setLoadError(""); } },
            (cause: unknown) => { if (!controller.signal.aborted) setLoadError(ConnectError.from(cause).rawMessage); },
        );
        return () => controller.abort();
    }, [term.id, version]);
    const reload = () => { setData(undefined); setLoadError(""); setVersion((v) => v + 1); };
    const plan = data?.plans.find((p) => p.id === planId);
    const faculty = data?.faculties.find((f) => f.id === (plan?.facultyId ?? facultyId)) ?? data?.faculties[0];
    const freeCourses = courses.filter(({ value }) => !data?.plans.some((p) => p.facultyId === faculty?.id && p.course === value));
    const editingPlan = !!planId && !!faculty && data?.canManage && (plan || planId === "new");
    const closePlan = () => { setFacultyId(plan?.facultyId ?? faculty?.id); setPlanId(undefined); };
    return <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-semibold">Учебные планы · {term.name}</h2>
            {!editingPlan && !editingFaculty && <Button variant="outline" size="sm" onClick={onBack}>К реестру</Button>}</div>
        {loadError ? <CommonServiceError service="schedula" hint={loadError} onRetry={reload} /> : !data ? <p role="status">Загружаем учебные планы…</p> :
            editingFaculty ? <FacultyForm faculty={facultyId ? faculty : undefined} onCancel={() => setEditingFaculty(false)}
                onSaved={(id) => { setFacultyId(id); setEditingFaculty(false); reload(); }} /> :
            editingPlan && faculty ? <PlanForm key={planId} plan={plan} faculty={faculty} catalog={catalog} term={term} courseOptions={plan ? courses : freeCourses}
                onClose={() => { closePlan(); reload(); refreshCatalog(); }} /> : <>
                <div className="flex flex-wrap items-end gap-2">
                    {!!data.faculties.length && <SchedulaSelect label="Факультет" value={faculty?.id} options={data.faculties.map((f) => ({ value: f.id, label: f.name }))}
                        onChange={(id) => { setFacultyId(id); setPlanId(undefined); }} />}
                    {data.canManage && <><Button variant="outline" onClick={() => { setPlanId(undefined); setFacultyId(undefined); setEditingFaculty(true); }}>Добавить факультет</Button>
                        {faculty && <Button variant="outline" onClick={() => { setFacultyId(faculty.id); setEditingFaculty(true); }}>Настроить факультет</Button>}</>}
                </div>
                {faculty ? <>
                    <p className="text-sm">Старшие курсы факультета начинаются с {faculty.seniorFrom} курса.</p>
                    {data.plans.filter((p) => p.facultyId === faculty.id).map((p) => <article key={p.id} className="space-y-2 rounded-lg border p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">{p.course} курс{p.senior && " · старший курс"}</h3>
                            {data.canManage && <Button size="sm" variant="outline" onClick={() => setPlanId(p.id)}>Изменить план</Button>}</div>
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
            await schedulaClient.facultySave({ faculty: { id, revision: faculty?.revision, name: String(form.get("name")), seniorFrom: Number(form.get("seniorFrom")) } });
            onSaved(id);
        } catch (cause) { setError(ConnectError.from(cause).rawMessage); }
        finally { setBusy(false); }
    };
    return <form className="space-y-3" onSubmit={submit}>
        <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
            <label className={field}>Название факультета<Input name="name" required maxLength={128} defaultValue={faculty?.name} placeholder="Лечебное дело" /></label>
            <SchedulaSelect label="Первый старший курс" name="seniorFrom" options={courses} defaultValue={faculty?.seniorFrom ?? 4} disabled={busy} />
        </fieldset>
        {error && <p role="alert" className="text-destructive">{error}</p>}
        <div className="flex gap-2"><Button disabled={busy}>Сохранить факультет</Button><Button type="button" disabled={busy} variant="outline" onClick={onCancel}>Отмена</Button></div>
    </form>;
}

const newDiscipline = () => ({ id: crypto.randomUUID() as string, subjectId: "", departmentId: 0, type: EventType.CLASS, subgroup: "", plannedHours: "", hoursPerClass: "2" });

function PlanForm({ plan, faculty, catalog, term, courseOptions, onClose }: {
    plan?: CoursePlan; faculty: Faculty; catalog: CatalogFetchResponse; term: Term; courseOptions: typeof courses; onClose: () => void;
}) {
    const [id] = useState(() => plan?.id ?? crypto.randomUUID());
    const [course, setCourse] = useState(plan?.course ?? courseOptions[0].value);
    const [from, setFrom] = useState(plan?.dateFrom ?? term.dateFrom);
    const [to, setTo] = useState(plan?.dateTo ?? term.dateTo);
    const [groups, setGroups] = useState(() => plan?.groups.map((group) => ({ key: crypto.randomUUID(), group })) ?? []);
    const [lines, setLines] = useState(() => plan?.disciplines.map((d) => ({
        id: d.id, subjectId: d.subjectId, type: d.type, subgroup: d.subgroup,
        departmentId: d.departmentId || catalog.catalog?.subjects.find((subject) => subject.id === d.subjectId)?.departmentId || 0,
        plannedHours: String(d.plannedHours), hoursPerClass: String(d.hoursPerClass),
    })) ?? [newDiscipline()]);
    const [calendar, setCalendar] = useState<{ key: string; type: PeriodType; dateFrom: string; dateTo: string }[]>(() => (plan?.calendar ?? [{ type: PeriodType.CLASSES, dateFrom: from, dateTo: to }]).map((p) => ({ ...p, key: crypto.randomUUID() })));
    const [error, setError] = useState("");
    const [busy, setBusy] = useState(false);
    const setLine = (id: string, values: Partial<ReturnType<typeof newDiscipline>>) => setLines(lines.map((line) => line.id === id ? { ...line, ...values } : line));
    const setPeriod = (key: string, values: Partial<(typeof calendar)[number]>) => setCalendar(calendar.map((p) => p.key === key ? { ...p, ...values } : p));
    const submit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        setBusy(true); setError("");
        try {
            await schedulaClient.coursePlanSave({ plan: { id, revision: plan?.revision, termId: term.id, facultyId: faculty.id, course, dateFrom: from, dateTo: to,
                groups: groups.map((g) => g.group.trim()), calendar: calendar.map(({ type, dateFrom, dateTo }) => ({ type, dateFrom, dateTo })),
                disciplines: lines.map((d) => ({ ...d, plannedHours: Number(d.plannedHours), hoursPerClass: Number(d.hoursPerClass) })) } });
            onClose();
        } catch (cause) { setError(ConnectError.from(cause).rawMessage); }
        finally { setBusy(false); }
    };
    return <form className="space-y-4" onSubmit={submit}>
        <h3 className="font-semibold">{faculty.name} · {course} курс{course >= faculty.seniorFrom && " · старший курс"}</h3>
        <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-3">
            <SchedulaSelect label="Курс" options={courseOptions} value={course} onChange={setCourse} disabled={busy || !!plan} />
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
                <SchedulaSelect required label="Кафедра" placeholder="Выберите кафедру" options={departments}
                    value={d.departmentId || undefined} disabled={busy} onChange={(departmentId) => setLine(d.id, { departmentId, subjectId: "" })} />
                <SchedulaSelect key={d.departmentId} required label="Дисциплина" placeholder="Выберите дисциплину"
                    options={departmentSubjectOptions(catalog.catalog?.subjects ?? [], d.departmentId)}
                    value={d.subjectId || undefined} disabled={busy || !d.departmentId} onChange={(subjectId) => setLine(d.id, { subjectId })} />
                <SchedulaSelect label="Вид занятия" options={Object.entries(eventTypes).slice(1).map(([v, label]) => ({ value: Number(v) as EventType, label }))}
                    value={d.type} disabled={busy} onChange={(type) => setLine(d.id, { type })} />
                <label className={field}>Подгруппа<Input value={d.subgroup} required={d.type === EventType.CLINICAL_CYCLE} maxLength={128}
                    placeholder={d.type === EventType.CLINICAL_CYCLE ? "Укажите подгруппу" : "Вся группа"} onChange={(e) => setLine(d.id, { subgroup: e.target.value })} /></label>
                <label className={field}>План на группу, ак. ч.<Input required type="number" min={1} max={2147483647} value={d.plannedHours} onChange={(e) => setLine(d.id, { plannedHours: e.target.value })} /></label>
                <label className={field}>За занятие, ак. ч.<Input required type="number" min={1} max={catalog.academicDurations.length} value={d.hoursPerClass} onChange={(e) => setLine(d.id, { hoursPerClass: e.target.value })} /></label>
                {lines.length > 1 && <Button type="button" className="self-end" variant="ghost" onClick={() => setLines(lines.filter((row) => row.id !== d.id))}>Убрать строку</Button>}
            </div>)}
            <Button type="button" variant="outline" size="sm" onClick={() => setLines([...lines, newDiscipline()])}>Добавить дисциплину</Button>
        </fieldset>
        <fieldset disabled={busy} className="space-y-2"><legend className="mb-1 font-medium">Календарный учебный график (КУГ)</legend>
            {calendar.map((p) => <div key={p.key} className="grid gap-2 rounded-lg border p-3 sm:grid-cols-3">
                <SchedulaSelect label="Вид периода" value={p.type} disabled={busy} onChange={(type) => setPeriod(p.key, { type })}
                    options={Object.entries(periodTypes).slice(1).map(([v, label]) => ({ value: Number(v) as PeriodType, label }))} />
                <SchedulaDateField label="Начало периода" min={from} max={to} value={p.dateFrom} disabled={busy} onChange={(dateFrom) => setPeriod(p.key, { dateFrom })} />
                <SchedulaDateField label="Конец периода" min={p.dateFrom || from} max={to} value={p.dateTo} disabled={busy} onChange={(dateTo) => setPeriod(p.key, { dateTo })} />
                {calendar.length > 1 && <Button type="button" variant="ghost" onClick={() => setCalendar(calendar.filter((row) => row.key !== p.key))}>Убрать период</Button>}
            </div>)}
            <Button type="button" variant="outline" size="sm" onClick={() => setCalendar([...calendar, { key: crypto.randomUUID(), type: PeriodType.EXAMS, dateFrom: "", dateTo: to }])}>Добавить период КУГ</Button>
        </fieldset>
        {error && <p role="alert" className="text-destructive">{error}</p>}
        <div className="flex gap-2"><Button disabled={busy}>Сохранить план</Button><Button type="button" disabled={busy} variant="outline" onClick={onClose}>Отмена</Button></div>
    </form>;
}
