import { useState, type FormEvent, type ReactNode } from "react";
import { ConnectError } from "@connectrpc/connect";
import { toast } from "sonner";
import type { Event, Issue } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import { EventType } from "@fesmu/contract/schedula/enum/schedule.enum_pb";
import type { CatalogFetchResponse } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { schedulaClient } from "./schedula.api";
import { SchedulaDateField } from "./schedula-date-field.ui";
import { SchedulaGroupFields } from "./schedula-group-fields.ui";
import { SchedulaIssues } from "./schedula-issues.ui";
import { SchedulaSelect } from "./schedula-select.ui";
import { teachingDayEnd, teachingDayStart } from "./schedula-placement.utils";
import { durationLabel, eventDepartment, eventTypes, isSunday, readTime, eventRoomsLabel, roomLabel, timeLabel, today } from "./schedula.utils";

interface Props {
    catalog: CatalogFetchResponse;
    event: Event;
    fromWorkload?: boolean;
    canEdit: boolean;
    canPublish: boolean;
    suggestedDate?: string;
    suggestedRoomId?: string;
    onClose: () => void;
    onSaved: () => void;
}

export function SchedulaEditor({ catalog, event, fromWorkload, canEdit, canPublish, suggestedDate, suggestedRoomId, onClose, onSaved }: Props) {
    const initial = event.details;
    const assigned = fromWorkload ? initial : undefined;
    const resources = catalog.catalog;
    const [busy, setBusy] = useState(false);
    const [dirty, setDirty] = useState(false);
    const [error, setError] = useState("");
    const [status, setStatus] = useState("");
    const [issues, setIssues] = useState<Issue[]>([]);
    const [audiences, setAudiences] = useState(() => initial?.audiences.map((a, id) => ({ ...a, id })) ?? [{ id: 0, group: "", subgroup: "", course: 1 }]);
    const [teacher, setTeacher] = useState(initial?.instructorId ?? "");
    const [room, setRoom] = useState(initial?.roomId ?? (resources?.rooms.find(({ id }) => id === suggestedRoomId)?.id ?? ""));
    const [point, setPoint] = useState(initial?.meetingPoint ?? "");
    const [day, setDay] = useState(() => {
        const date = initial?.date ?? suggestedDate ?? today();
        return isSunday(date) ? "" : date;
    });
    const [start, setStart] = useState(initial?.startMinute === undefined ? "" : timeLabel(initial.startMinute));
    const [duration, setDuration] = useState(initial?.durationMinutes ?? catalog.academicDurations[1]);
    const disabled = busy || !canEdit;
    const assignmentDisabled = disabled || !!assigned;
    const fixedSubject = !!event.departmentId || !!assigned;
    const unassigned = event.id && initial?.date && initial.startMinute !== undefined && !initial.roomId && !initial.instructorId &&
        !event.roomAllocations.length && !event.assignedInstructors.length;

    const clearFeedback = () => {
        setError("");
        setIssues([]);
        setStatus("");
    };
    const edit = () => {
        setDirty(true);
        clearFeedback();
    };
    const perform = async (operation: () => Promise<void>) => {
        setBusy(true);
        clearFeedback();
        try {
            await operation();
        } catch (cause) {
            setError(ConnectError.from(cause).rawMessage);
        } finally {
            setBusy(false);
        }
    };

    const submit = (e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        if (!canEdit) return;
        const data = new FormData(e.currentTarget);
        const text = (key: string) => String(data.get(key) ?? "").trim();
        const details = {
            termId: fixedSubject ? initial?.termId : text("term"), subjectId: fixedSubject ? initial?.subjectId : text("subject"), type: assigned?.type ?? Number(text("kind")) as EventType,
            audiences: assigned?.audiences ?? audiences.map(({ id, course }) => ({ group: text(`group-${id}`), subgroup: text(`subgroup-${id}`), course: Number(text(`course-${id}`)) || course })),
            instructorId: teacher, department: text("department"), date: day,
            startMinute: start ? readTime(start) : undefined, durationMinutes: duration, roomId: room,
            meetingPoint: point.trim(), expectedAttendance: Number(text("count")),
            equipment: assigned?.equipment ?? text("equipment").split(",").map((item) => item.trim()).filter(Boolean),
        };
        void perform(async () => {
            await schedulaClient.eventSave({ id: event.id, revision: event.revision, details });
            onSaved();
        });
    };

    const check = () => void perform(async () => {
        const result = await schedulaClient.eventCheckFetch({ id: event.id });
        setIssues(result.issues);
        if (!result.issues.length) setStatus("Конфликтов и пропусков не обнаружено.");
    });
    const publish = (series = false) => void perform(async () => {
        const result = await schedulaClient.eventPublish({ id: event.id, revision: event.revision, series });
        setIssues(result.issues);
        if (result.events.length) {
            if (result.issues.length) toast.warning("Расписание опубликовано с предупреждением", { description: result.issues[0].message });
            onSaved();
        }
    });

    return <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
        <DialogContent data-schedula className="sm:max-w-2xl">
            <DialogHeader><DialogTitle>Черновик занятия</DialogTitle></DialogHeader>
            {!resources?.terms.length || !resources.subjects.length ? <p className="text-muted-foreground">Для редактирования нужны настроенные семестры и дисциплины.</p> :
                <form onSubmit={submit} onChange={edit} className="space-y-4">
                    <fieldset disabled={disabled} className="grid min-w-0 gap-3 sm:grid-cols-2">
                        <SchedulaSelect label="Семестр" required name="term" disabled={disabled || fixedSubject} onChange={edit}
                            defaultValue={initial?.termId || resources.terms.find((term) => day >= term.dateFrom && day <= term.dateTo)?.id || resources.terms[0].id}
                            options={resources.terms.map((term) => ({ value: term.id, label: term.name }))} />
                        <SchedulaSelect label="Дисциплина" required name="subject" disabled={disabled || fixedSubject} onChange={edit}
                            defaultValue={initial?.subjectId || resources.subjects[0].id}
                            options={resources.subjects.map((subject) => ({ value: subject.id, label: subject.name }))} />
                        <SchedulaSelect label="Тип события" required name="kind" disabled={assignmentDisabled} onChange={edit}
                            defaultValue={initial?.type ?? EventType.LECTURE}
                            options={Object.entries(eventTypes).slice(1).filter(([value]) => {
                                const type = Number(value);
                                return type !== EventType.CYCLE && (type !== EventType.CLINICAL_CYCLE || initial?.type === type);
                            })
                                .map(([value, label]) => ({ value: Number(value) as EventType, label }))} />
                        <Field label="Число участников"><Input type="number" name="count" min={1} defaultValue={initial?.expectedAttendance || undefined} /></Field>
                        {event.assignedInstructors.length > 1 ? <Field label="Преподаватели"><output>{event.assignedInstructors.map(t =>
                            t.name || catalog.instructors.find(person => person.id === t.id)?.name || t.id).join(", ")}</output></Field> :
                        <SchedulaSelect label="Преподаватель или наставник" value={teacher} disabled={disabled || !!event.departmentId}
                            onChange={(next) => { edit(); setTeacher(next); }}
                            options={[{ value: "", label: "Без назначения" }, ...catalog.instructors.map((item) => ({ value: item.id, label: item.name }))]} />}
                        <Field label="Кафедра"><Input name="department" readOnly={!!event.departmentId} defaultValue={eventDepartment(event)} /></Field>
                        <SchedulaDateField label="Дата" value={day} disabled={disabled} clearable excludeSunday onChange={(next) => { edit(); setDay(next); }} />
                        <SchedulaSelect label="Длительность занятия" disabled={assignmentDisabled} value={duration}
                            onChange={(next) => { edit(); setDuration(next); }}
                            options={[
                                ...(initial && !catalog.academicDurations.includes(initial.durationMinutes) ? [{ value: initial.durationMinutes,
                                    label: `${durationLabel(initial.durationMinutes)} · по сохранённому расписанию` }] : []),
                                ...catalog.academicDurations.map((minutes, i) => ({ value: minutes, label: `${i + 1} ак. ч. · ${durationLabel(minutes)}` })),
                            ]} />
                        <Field label="Начало занятия"><Input type="time" min={timeLabel(teachingDayStart)} max={timeLabel(teachingDayEnd - duration)} value={start} onChange={(e) => setStart(e.target.value)} /></Field>
                        {event.roomAllocations.length > 1 ? <Field label="Аудитории"><output>{eventRoomsLabel(event)}</output></Field> :
                        <SchedulaSelect label="Площадка" value={room} disabled={disabled || !!event.departmentId}
                            onChange={(next) => { edit(); setRoom(next); }}
                            options={[{ value: "", label: "Без площадки" },
                                ...resources.rooms.map((item) => ({ value: item.id, label: roomLabel(item) }))]} />}
                        <Field label="Точка сбора"><Input value={point} onChange={(e) => setPoint(e.target.value)} /></Field>
                        <Field label="Оборудование через запятую"><Input readOnly={!!assigned} name="equipment" defaultValue={initial?.equipment.join(", ")} /></Field>
                    </fieldset>

                    <fieldset disabled={busy || !canEdit || !!assigned} className="space-y-2">
                        <legend className="mb-2 text-sm font-semibold">Группы</legend>
                        {audiences.map((a) => <div key={a.id} className="grid gap-2 sm:grid-cols-[2fr_2fr_1fr_auto] sm:items-end">
                            <SchedulaGroupFields groups={catalog.studentGroups} initial={a} suffix={`-${a.id}`} onChange={edit} />
                            {audiences.length > 1 && <Button type="button" size="icon-sm" variant="ghost" aria-label="Удалить группу" onClick={() => {
                                edit();
                                setAudiences((items) => items.filter((item) => item.id !== a.id));
                            }}>×</Button>}
                        </div>)}
                        <Button type="button" size="sm" variant="outline" onClick={() => {
                            edit();
                            setAudiences((items) => [...items, { id: Math.max(...items.map((item) => item.id)) + 1, group: "", subgroup: "", course: 1 }]);
                        }}>Добавить группу</Button>
                    </fieldset>

                    {issues.length > 0 && <SchedulaIssues issues={issues} />}
                    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
                    {status && <p role="status" className="text-sm text-muted-foreground">{status}</p>}
                    {dirty && <p className="text-sm text-muted-foreground">Сохраните изменения перед проверкой и публикацией.</p>}
                    {canEdit && unassigned && <p className="text-sm">
                        Если изменить пару, предварительный показ прекратится. Чтобы снова показать пару без назначений, отметьте её в окне «Отображение пар».
                    </p>}
                    <div className="flex flex-wrap gap-2">
                        {canEdit && <Button type="submit" disabled={busy}>Сохранить черновик</Button>}
                        <Button type="button" variant="outline" onClick={check} disabled={busy || dirty}>Проверить сохранённое</Button>
                        {canPublish && <p className="text-sm text-muted-foreground">При пересечении с бронью публикация остановится. Ответственный увидит конфликт в разделе бронирования. После освобождения времени повторите публикацию.</p>}
                        {canPublish && <Button type="button" variant="outline" onClick={() => publish()} disabled={busy || dirty}>Опубликовать</Button>}
                        {canPublish && event.seriesId && <Button type="button" variant="outline" onClick={() => publish(true)} disabled={busy || dirty}>Опубликовать серию</Button>}
                    </div>
                </form>}
        </DialogContent>
    </Dialog>;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
    return <label className="grid min-w-0 gap-1 text-sm font-medium">{label}{children}</label>;
}
