import { useRef, useState, type FormEvent } from "react";
import { ConnectError } from "@connectrpc/connect";
import { toast } from "sonner";
import { ChangeType, EventType } from "@fesmu/contract/schedula/enum/schedule.enum_pb";
import type { Issue, Slot } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import type { CatalogFetchResponse, SlotsFetchResponse } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { CommonFilterMultiSelect } from "@/widgets/schedula/shared/components/filter";
import { CommonControlState, CommonServiceError } from "@/widgets/schedula/shared/components/state";
import { Button } from "@/widgets/schedula/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/widgets/schedula/shared/ui/dialog";
import { Input } from "@/widgets/schedula/shared/ui/input";
import { Textarea } from "@/widgets/schedula/shared/ui/textarea";
import { schedulaClient } from "./schedula.api";
import { SchedulaDateField } from "./schedula-date-field.ui";
import { SchedulaIssues } from "./schedula-issues.ui";
import { SchedulaSelect } from "./schedula-select.ui";
import { dateLabel, eventTime, eventTypes, roomLabel, skipSunday } from "./schedula.utils";

const slotTypes = [EventType.EXAM, EventType.CONSULTATION, EventType.RETAKE, EventType.GIA];

export function SchedulaSlots({ catalog: { catalog, instructors, studentGroups }, initialDate, initialRoomId, onSubmitted }: {
    catalog: CatalogFetchResponse; initialDate: string; initialRoomId?: string; onSubmitted: () => void;
}) {
    const terms = catalog?.terms ?? [];
    const rooms = catalog?.rooms.filter((room) => !room.remote) ?? [];
    const initialTerm = terms.find((term) => initialDate <= term.dateTo) ?? terms.at(-1);
    const startDate = skipSunday(initialTerm && (initialDate < initialTerm.dateFrom || initialDate > initialTerm.dateTo) ?
        initialTerm.dateFrom : initialDate);
    const [query, setQuery] = useState({
        termId: initialTerm?.id ?? "", type: EventType.EXAM, subjectId: "", instructorId: "",
        group: "", subgroup: "", roomId: rooms.some((room) => room.id === initialRoomId) ? initialRoomId ?? "" : "",
        from: startDate, to: startDate, duration: "90", attendance: "", equipment: [] as string[],
    });
    const [search, setSearch] = useState<{ query: typeof query; result: SlotsFetchResponse | ConnectError }>();
    const [selected, setSelected] = useState<Slot>();
    const [reason, setReason] = useState("");
    const slotTrigger = useRef<HTMLButtonElement>(null);
    const [busy, setBusy] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [issues, setIssues] = useState<Issue[]>([]);
    const [submissionError, setSubmissionError] = useState<ConnectError>();
    const term = terms.find(({ id }) => id === query.termId);
    const groupOptions = studentGroups.flatMap((group) => group.courses.map((course) => ({
        group, course, value: JSON.stringify([group.group, course]),
        label: group.courses.length > 1 ? `${group.group} · ${course} курс` : group.group,
    })));
    const audience = groupOptions.find(({ value }) => value === query.group);
    const equipment = [...new Set(rooms.flatMap((room) => room.equipment))].sort((a, b) => a.localeCompare(b, "ru"));
    const result = search?.query === query ? search.result : undefined;
    const data = result instanceof ConnectError ? undefined : result;
    const searchError = result instanceof ConnectError ? result : undefined;
    const disabled = busy || submitting;

    const update = (values: Partial<typeof query>) => {
        setQuery((value) => ({ ...value, ...values }));
        setSelected(undefined);
        setSubmissionError(undefined);
        setIssues([]);
    };
    const details = audience && {
        termId: query.termId, type: query.type, subjectId: query.subjectId, instructorId: query.instructorId,
        audiences: [{ group: audience.group.group, course: audience.course, subgroup: query.subgroup }],
        roomId: query.roomId, durationMinutes: Number(query.duration), expectedAttendance: Number(query.attendance),
        equipment: query.equipment,
    };
    const findSlots = async () => {
        if (!details || !query.subjectId || !query.instructorId || !query.from || query.from > query.to) return;
        setBusy(true);
        setSearch(undefined);
        setSelected(undefined);
        setIssues([]);
        setSubmissionError(undefined);
        try {
            setSearch({ query, result: await schedulaClient.slotsFetch({ details, dateFrom: query.from, dateTo: query.to, forProposal: true }) });
        } catch (cause) {
            setSearch({ query, result: ConnectError.from(cause) });
        } finally {
            setBusy(false);
        }
    };
    const submit = async (form: FormEvent<HTMLFormElement>) => {
        form.preventDefault();
        if (!details || !selected?.room || !reason.trim() || disabled) return;
        setSubmitting(true);
        setIssues([]);
        setSubmissionError(undefined);
        try {
            const response = await schedulaClient.changeCreate({
                type: ChangeType.SLOT, reason: reason.trim(),
                slotDetails: { ...details, date: selected.date, startMinute: selected.startMinute, roomId: selected.room.id },
            });
            if (response.change) {
                toast.success("Заявка на слот отправлена на согласование");
                onSubmitted();
            } else {
                setIssues(response.issues);
            }
        } catch (cause) {
            setSubmissionError(ConnectError.from(cause));
        } finally {
            setSubmitting(false);
        }
    };
    return <div className="grid items-start gap-4 xl:grid-cols-2">
        <form className="grid min-w-0 items-end gap-4 rounded-xl border p-4 sm:grid-cols-2" onSubmit={(event) => {
            event.preventDefault();
            if (!disabled) void findSlots();
        }}>
            <SchedulaSelect label="Семестр" value={query.termId || undefined} disabled={disabled} required
                options={terms.map(({ id, name }) => ({ value: id, label: name }))}
                onChange={(termId) => {
                    const next = terms.find(({ id }) => id === termId);
                    if (next) {
                        const day = skipSunday(next.dateFrom);
                        update({ termId, from: day, to: day });
                    }
                }} />
            <SchedulaSelect label="Тип события" value={query.type} onChange={(type) => update({ type })} disabled={disabled}
                options={slotTypes.map((value) => ({ value, label: eventTypes[value] }))} />
            <SchedulaSelect label="Дисциплина" value={query.subjectId || undefined} onChange={(subjectId) => update({ subjectId })}
                required disabled={disabled} options={(catalog?.subjects ?? []).map(({ id, name }) => ({ value: id, label: name }))} />
            <SchedulaSelect label="Преподаватель" value={query.instructorId || undefined} onChange={(instructorId) => update({ instructorId })}
                required disabled={disabled} options={instructors.map(({ id, name }) => ({ value: id, label: name }))} />
            <SchedulaSelect label="Группа" value={query.group || undefined} onChange={(group) => update({ group, subgroup: "" })}
                required disabled={disabled} options={groupOptions} />
            <SchedulaSelect label="Подгруппа" value={query.subgroup} onChange={(subgroup) => update({ subgroup })}
                disabled={disabled || !audience?.group.subgroups.length} options={[{ value: "", label: "Вся группа" },
                    ...(audience?.group.subgroups ?? []).map((value) => ({ value, label: value }))]} />
            <SchedulaDateField label="Начало периода" value={query.from} min={term?.dateFrom} max={term?.dateTo} excludeSunday disabled={disabled}
                onChange={(from) => update({ from, to: query.to < from ? from : query.to })} />
            <SchedulaDateField label="Конец периода" value={query.to} min={query.from} max={term?.dateTo} excludeSunday disabled={disabled}
                onChange={(to) => update({ to })} />
            <label className="grid gap-1 text-sm">Длительность, мин
                <Input type="number" min={1} max={1440} required disabled={disabled} value={query.duration}
                    onChange={(event) => update({ duration: event.target.value })} />
            </label>
            <label className="grid gap-1 text-sm">Число участников
                <Input type="number" min={1} disabled={disabled} value={query.attendance} placeholder="По составу группы"
                    onChange={(event) => update({ attendance: event.target.value })} />
            </label>
            <SchedulaSelect label="Аудитория" value={query.roomId} onChange={(roomId) => update({ roomId })} disabled={disabled}
                options={[{ value: "", label: "Любая подходящая" }, ...rooms.map((room) => ({ value: room.id, label: roomLabel(room) }))]} />
            {equipment.length > 0 && <CommonFilterMultiSelect label="Оборудование" allLabel="Без требований" disabled={disabled}
                values={query.equipment} onChange={(values) => update({ equipment: values })}
                options={equipment.map((value) => ({ value, label: value }))} />}
            <div className="sm:col-span-2"><Button type="submit" disabled={disabled || !term || !audience || !query.subjectId || !query.instructorId}>
                Найти слоты
            </Button></div>
        </form>

        <section className="min-w-0 space-y-3" aria-label="Результаты подбора">
            <CommonControlState isLoading={busy} isError={!!searchError} isEmpty={!!data && !data.slots.length}
                error={<CommonServiceError service="расписания" hint={searchError?.rawMessage} onRetry={() => void findSlots()} />}
                empty={<div className="space-y-2 rounded-xl border border-dashed p-4">
                    <p className="text-sm text-muted-foreground">Подходящих слотов нет.</p>
                    {!!data?.issues.length && <SchedulaIssues issues={data.issues} />}
                </div>}>
                {data?.slots.length ? <>
                    <h2 className="font-semibold">Свободные слоты</h2>
                    <ul className="space-y-2">
                        {data.slots.map((slot) => <li key={JSON.stringify([slot.date, slot.startMinute, slot.room?.id])}
                            className="grid items-center gap-2 rounded-lg border p-3 text-sm sm:grid-cols-[minmax(0,1fr)_7rem]">
                            <div>
                                <p className="font-medium">{dateLabel(slot.date)} · {eventTime(slot.startMinute, slot.durationMinutes)}</p>
                                <p className="text-muted-foreground">{roomLabel(slot.room)}</p>
                            </div>
                            <Button size="sm" type="button" disabled={submitting} variant={selected === slot ? "secondary" : "outline"}
                                aria-pressed={selected === slot} onClick={(event) => {
                                    slotTrigger.current = event.currentTarget;
                                    setSelected(slot);
                                    setIssues([]);
                                    setSubmissionError(undefined);
                                }}>Выбрать</Button>
                        </li>)}
                    </ul>
                </> : undefined}
            </CommonControlState>
        </section>
        {selected && <Dialog open onOpenChange={(open) => { if (!open && !submitting) setSelected(undefined); }}>
            <DialogContent data-schedula className="max-h-[90dvh] overflow-y-auto sm:max-w-md" onCloseAutoFocus={(event) => {
                if (!slotTrigger.current?.isConnected) return;
                event.preventDefault();
                slotTrigger.current.focus();
            }}>
                <DialogHeader>
                    <DialogTitle>Заявка на слот</DialogTitle>
                    <DialogDescription>{dateLabel(selected.date)} · {eventTime(selected.startMinute, selected.durationMinutes)} · {roomLabel(selected.room)}</DialogDescription>
                </DialogHeader>
                <form className="space-y-3" onSubmit={(event) => void submit(event)}>
                    <label className="grid gap-1 text-sm">Для чего нужен слот
                        <Textarea required value={reason} disabled={submitting} onChange={(event) => setReason(event.target.value)} />
                    </label>
                    {issues.length > 0 && <SchedulaIssues issues={issues} />}
                    {submissionError && <p role="alert" className="text-sm text-destructive">{submissionError.rawMessage}</p>}
                    <Button type="submit" disabled={disabled || !reason.trim()}>Отправить на согласование</Button>
                </form>
            </DialogContent>
        </Dialog>}
    </div>;
}
