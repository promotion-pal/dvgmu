import { useEffect, useState, type FormEvent } from "react";
import { ConnectError } from "@connectrpc/connect";
import type { Event } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import { EventStatus } from "@fesmu/contract/schedula/enum/schedule.enum_pb";
import { toast } from "sonner";
import { CommonFilterMultiSelect } from "@/shared/components/filter";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { RadioGroup, RadioGroupItem } from "./schedula-radio-group.ui";
import { SchedulaDateField } from "./schedula-date-field.ui";
import { schedulaClient } from "./schedula.api";
import { dateLabel, eventTime, readTime, scheduleDate, skipSunday, today } from "./schedula.utils";

type Props = {
    onSaved: () => void;
    disabled?: boolean;
} & ({ event: Event; initialDate?: never; canPublish?: never } |
    { event?: never; initialDate: string; canPublish: boolean });

const groupOrder = new Intl.Collator("ru", { numeric: true });
const periods = [
    { value: "day", label: "Весь день" },
    { value: "until", label: "С начала дня" },
    { value: "from", label: "До конца дня" },
    { value: "interval", label: "Интервал времени" },
] as const;

export function SchedulaRemoteBadge() {
    return <Badge variant="outline" className="border-primary/40 bg-primary/10 text-primary">Дистанционно</Badge>;
}

export function SchedulaRemote(props: Props) {
    const [open, setOpen] = useState(false);
    return <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>
            <Button type="button" size="sm" variant="outline" disabled={props.disabled}>Дистант</Button>
        </DialogTrigger>
        {open && <RemoteForm {...props} onClose={() => setOpen(false)} />}
    </Dialog>;
}

function RemoteForm({ event, initialDate, canPublish, onSaved, onClose }: Props & { onClose: () => void }) {
    const [day, setDay] = useState(() => event ? "" : skipSunday(scheduleDate(initialDate) ?? today()));
    const [allGroups, setAllGroups] = useState(false);
    const [groups, setGroups] = useState<string[]>([]);
    const [period, setPeriod] = useState<(typeof periods)[number]["value"]>("day");
    const [start, setStart] = useState("");
    const [end, setEnd] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [result, setResult] = useState<{ day: string; groups?: string[]; error?: string }>();
    const [attempt, setAttempt] = useState(0);
    const current = result?.day === day ? result : undefined;
    const hasStart = period === "from" || period === "interval";
    const hasEnd = period === "until" || period === "interval";
    const startMinute = hasStart ? readTime(start) : 0;
    const endMinute = hasEnd ? readTime(end) : 1440;
    const validInterval = startMinute < endMinute;
    const ready = !!event || !!day && (allGroups || groups.length > 0) && validInterval;

    useEffect(() => {
        if (event || allGroups || !day) return;
        const controller = new AbortController();
        schedulaClient.scheduleFetch({ filter: { dateFrom: day, dateTo: day }, includeDrafts: true }, { signal: controller.signal }).then(
            ({ events }) => {
                if (controller.signal.aborted) return;
                const eligible = events.filter((item) =>
                    (item.status === EventStatus.DRAFT && !item.departmentId || canPublish && item.status === EventStatus.PUBLISHED) &&
                    item.room?.id && !item.room.remote && !item.lectureHallAssigned && item.details?.startMinute !== undefined);
                const options = [...new Set(eligible.flatMap((item) => item.details?.audiences.map(({ group }) => group) ?? []))];
                setResult({ day, groups: options.sort(groupOrder.compare) });
            },
            (cause: unknown) => { if (!controller.signal.aborted) setResult({ day, error: ConnectError.from(cause).rawMessage }); },
        );
        return () => controller.abort();
    }, [event, allGroups, day, canPublish, attempt]);

    const submit = async (form: FormEvent<HTMLFormElement>) => {
        form.preventDefault();
        if (busy || !ready) return;
        setBusy(true);
        setError("");
        try {
            const { updated, skippedShared } = await schedulaClient.eventRemote({ target: event
                ? { case: "event", value: { id: event.id, revision: event.revision } }
                : { case: "day", value: {
                    date: day, allGroups, groups: allGroups ? [] : groups,
                    startMinute: period === "day" ? undefined : startMinute,
                    endMinute: period === "day" ? undefined : endMinute,
                } } });
            const skipped = skippedShared > 0 ? `Пропущено общих занятий с другими группами: ${skippedShared}.` : undefined;
            if (updated) {
                toast.success(event ? "Занятие переведено на дистант" : `Переведено занятий: ${updated}`, { description: skipped });
                onSaved();
            } else {
                toast.info("Подходящих занятий нет", { description: skipped });
            }
            onClose();
        } catch (cause) {
            setError(ConnectError.from(cause).rawMessage);
        } finally {
            setBusy(false);
        }
    };

    return <DialogContent data-schedula className="max-h-[90dvh] overflow-y-auto sm:max-w-md" showCloseButton={!busy}
        onEscapeKeyDown={(e) => { if (busy) e.preventDefault(); }}
        onPointerDownOutside={(e) => { if (busy) e.preventDefault(); }}>
        <DialogHeader>
            <DialogTitle>Дистант</DialogTitle>
            <DialogDescription>{event ?
                [event.subject?.name, dateLabel(event.details?.date ?? ""), eventTime(event.details?.startMinute, event.details?.durationMinutes)].filter(Boolean).join(" · ") :
                canPublish ? "Перевод применится к черновикам и опубликованным занятиям." : "Перевод применится к черновикам."}</DialogDescription>
        </DialogHeader>
        <form className="grid min-w-0 gap-4" onSubmit={(e) => void submit(e)}>
            {!event && <>
                <SchedulaDateField label="Дата" value={day} disabled={busy} excludeSunday onChange={(value) => {
                    if (value === day) return;
                    setDay(value);
                    setGroups([]);
                    setResult(undefined);
                    setError("");
                }} />
                <fieldset disabled={busy} className="grid min-w-0 gap-2 text-sm">
                    <legend className="mb-1 font-medium">Группы</legend>
                    <RadioGroup aria-label="Группы" disabled={busy} value={allGroups ? "all" : "selected"} onValueChange={value => setAllGroups(value === "all")}
                        className="flex flex-wrap gap-x-5">
                        <label className="flex items-center gap-2"><RadioGroupItem value="selected" />Выбранные группы</label>
                        <label className="flex items-center gap-2"><RadioGroupItem value="all" />Все группы</label>
                    </RadioGroup>
                </fieldset>
                {!allGroups && <>
                    {current?.error ? <div role="alert" className="text-sm text-destructive">{current.error}{" "}
                        <Button type="button" size="sm" variant="outline" onClick={() => { setResult(undefined); setAttempt((value) => value + 1); }}>Повторить</Button>
                    </div> : !current ? <p role="status" className="text-sm text-muted-foreground">Загружаем группы…</p> :
                        !current.groups?.length ? <p role="status" className="text-sm text-muted-foreground">На эту дату нет очных занятий для перевода.</p> :
                        <>
                            <CommonFilterMultiSelect label="Выбор групп" disabled={busy} values={groups} onChange={setGroups}
                                options={current.groups.map((group) => ({ value: group, label: group }))} />
                            <p className="text-xs text-muted-foreground">Общая пара перейдёт на дистант, если выбраны все её группы.</p>
                        </>}
                </>}
                <fieldset disabled={busy} className="grid min-w-0 gap-2 text-sm">
                    <legend className="mb-1 font-medium">Время</legend>
                    <RadioGroup aria-label="Время" disabled={busy} value={period} className="grid-cols-[repeat(auto-fit,minmax(11rem,1fr))]"
                        onValueChange={next => setPeriod(periods.find(item => item.value === next)!.value)}>
                        {periods.map(({ value, label }) => <label key={value} className="flex items-center gap-2">
                            <RadioGroupItem value={value} />{label}
                        </label>)}
                    </RadioGroup>
                    {period !== "day" && <>
                        <div className={period === "interval" ? "grid grid-cols-2 gap-3" : "grid gap-3"}>
                            {hasStart && <label className="grid gap-1">С <Input type="time" required value={start} onChange={(e) => setStart(e.target.value)} /></label>}
                            {hasEnd && <label className="grid gap-1">До <Input type="time" required value={end} onChange={(e) => setEnd(e.target.value)} /></label>}
                        </div>
                        <p className="text-xs text-muted-foreground">{(!hasStart || start) && (!hasEnd || end) && !validInterval
                            ? "Конец интервала должен быть позже начала." : "Перейдут пары, которые хотя бы частично проходят в это время."}</p>
                    </>}
                </fieldset>
            </>}
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <DialogFooter>
                <Button type="button" variant="outline" disabled={busy} onClick={onClose}>Закрыть</Button>
                <Button type="submit" disabled={busy || !ready}>{busy ? "Переводим…" : "Применить"}</Button>
            </DialogFooter>
        </form>
    </DialogContent>;
}
