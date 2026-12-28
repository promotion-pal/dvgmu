import { useEffect, useState } from "react";
import { ConnectError } from "@connectrpc/connect";
import { ChevronRightIcon } from "lucide-react";
import { toast } from "sonner";
import type { Change, Event, Issue } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import { ChangeStage, ChangeStatus, ChangeType } from "@fesmu/contract/schedula/enum/schedule.enum_pb";
import type { ChangeQueueFetchResponse } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { CommonControlState, CommonServiceError } from "@/widgets/schedula/shared/components/state";
import { DEPARTMENT_FILTER_OPTIONS } from "@/widgets/schedula/shared/config/departments";
import { Badge } from "@/widgets/schedula/shared/ui/badge";
import { Button } from "@/widgets/schedula/shared/ui/button";
import { Textarea } from "@/widgets/schedula/shared/ui/textarea";
import { SchedulaIssues } from "./schedula-issues.ui";
import { SchedulaSeriesDates, SchedulaTransferForm } from "./schedula-transfer-request.ui";
import { schedulaClient } from "./schedula.api";
import { changeTypes, dateLabel, eventGroupsLabel, eventRoomsLabel, eventTime, eventTypes } from "./schedula.utils";
import { SchedulaSelect } from "./schedula-select.ui";

const stages = {
    [ChangeStage.UNSPECIFIED]: "",
    [ChangeStage.DEPARTMENT]: "Кафедра",
    [ChangeStage.DEANERY]: "Деканат",
    [ChangeStage.SCHEDULING]: "Отдел расписания",
};
const statuses = {
    [ChangeStatus.UNSPECIFIED]: "",
    [ChangeStatus.PENDING]: "На согласовании",
    [ChangeStatus.APPROVED]: "Утверждено",
    [ChangeStatus.REJECTED]: "Отклонено",
};
const changeTime = new Intl.DateTimeFormat("ru-RU", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Vladivostok" });
const pageSize = 30;
const emphasis = "bg-primary/10 text-primary dark:text-violet-300";

export function SchedulaChangeQueue({ canSubmit, initialDate, departmentId, onCalendarChange }: {
    canSubmit?: boolean; initialDate?: string; departmentId?: number; onCalendarChange?: () => void;
}) {
    const [creating, setCreating] = useState(false);
    const [status, setStatus] = useState<ChangeStatus>();
    const [page, setPage] = useState(0);
    const [version, setVersion] = useState(0);
    const [state, setState] = useState<{ key: string; result: ChangeQueueFetchResponse | ConnectError }>();
    const key = JSON.stringify([departmentId, status, page, version]);
    useEffect(() => {
        if (creating) return;
        const controller = new AbortController();
        schedulaClient.changeQueueFetch({ requestingDepartmentId: departmentId, status, offset: page * pageSize }, { signal: controller.signal }).then(
            (result) => { if (!controller.signal.aborted) setState({ key, result }); },
            (cause: unknown) => { if (!controller.signal.aborted) setState({ key, result: ConnectError.from(cause) }); },
        );
        return () => controller.abort();
    }, [creating, departmentId, key, page, status]);
    const refresh = () => setVersion((value) => value + 1);
    if (creating && initialDate) return <section className="max-w-xl space-y-3 rounded-xl border p-4">
        <h2 className="text-lg font-semibold">Новая заявка на изменение</h2>
        <SchedulaTransferForm initialDate={initialDate} onCancel={() => setCreating(false)} onSubmitted={() => {
            setCreating(false);
            setStatus(ChangeStatus.PENDING);
            setPage(0);
            refresh();
        }} />
    </section>;

    const result = state?.key === key ? state.result : undefined;
    const error = result instanceof ConnectError ? result : undefined;
    const data = result instanceof ConnectError ? undefined : result;
    return <section className="space-y-4">
        <div className="portal-filters flex flex-wrap items-end gap-2">
            <SchedulaSelect label="Статус" value={status ?? ""} onChange={(value) => { setStatus(value === "" ? undefined : value); setPage(0); }}
                options={[{ value: "", label: "Все заявки" }, { value: ChangeStatus.PENDING, label: "На согласовании" },
                    { value: ChangeStatus.APPROVED, label: "Утверждённые" }, { value: ChangeStatus.REJECTED, label: "Отклонённые" }]} />
            <Button variant="outline" onClick={refresh}>Обновить</Button>
            {canSubmit && <Button onClick={() => setCreating(true)}>Новая заявка на изменение</Button>}
        </div>
        <CommonControlState isLoading={!result} isError={!!error} isEmpty={!!data && !data.changes.length}
            error={<CommonServiceError service="расписания" hint={error?.rawMessage} onRetry={refresh} />}
            empty={<p className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground">Заявок по выбранным условиям нет.</p>}>
            <div className="max-w-4xl space-y-4">
                {data?.changes.map((change) => <SchedulaChangeCard key={change.id} change={change} readOnly={!!departmentId}
                    onChanged={(updated) => {
                        if (updated.status === ChangeStatus.APPROVED) onCalendarChange?.();
                        refresh();
                    }} />)}
            </div>
        </CommonControlState>
        {(page > 0 || data?.hasMore) && <div className="flex flex-wrap gap-2">
            <Button variant="outline" disabled={!page || !result} onClick={() => setPage((value) => value - 1)}>Назад</Button>
            <Button variant="outline" disabled={!data?.hasMore} onClick={() => setPage((value) => value + 1)}>Дальше</Button>
        </div>}
    </section>;
}

export function SchedulaChangeCard({ change, names, readOnly, onChanged }: {
    change: Change; names?: Map<string, string>; readOnly?: boolean; onChanged: (change: Change) => void;
}) {
    const [comment, setComment] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [issues, setIssues] = useState<Issue[]>([]);
    const forward = change.reviewRoute?.length
        ? change.reviewStep < change.reviewRoute.length
        : change.stage === ChangeStage.DEPARTMENT || change.stage === ChangeStage.DEANERY;
    const slot = change.type === ChangeType.SLOT;
    const departmentName = DEPARTMENT_FILTER_OPTIONS.find(d => d.value === change.requestingDepartmentId)?.label ?? "Кафедра";
    const decide = async (approve: boolean) => {
        setBusy(true);
        setIssues([]);
        setError("");
        try {
            const result = await schedulaClient.changeDecide({
                id: change.id, approve, reviewStep: change.reviewStep, decision: comment.trim(),
            });
            if (result.change) {
                toast.success(result.change.status === ChangeStatus.PENDING ? "Заявка передана дальше" :
                    result.change.status === ChangeStatus.APPROVED ? slot ? "Событие назначено" : "Заявка утверждена" : "Заявка отклонена");
                if (result.issues.length) toast.warning(result.issues[0].message);
                onChanged(result.change);
            } else {
                setIssues(result.issues);
            }
        } catch (cause) {
            setError(ConnectError.from(cause).rawMessage);
        } finally {
            setBusy(false);
        }
    };
    const event = change.before ?? change.after;
    const cycle = change.type === ChangeType.MOVE && change.before?.cycleId;
    const type = cycle ? (change.cycleTargetDates?.length ? "Перенос цикла" : "Перенос дня цикла") : changeTypes[change.type];
    const kind = event?.details && eventTypes[event.details.type];
    const subject = event?.subject?.name;
    const caption = !cycle && kind && kind !== subject ? `${kind} · ${type}` : type;
    const route = change.reviewRoute?.length ? change.reviewRoute : change.stage ? [change.stage] : [];
    const approved = change.status === ChangeStatus.APPROVED;
    const closedAutomatically = change.reviewerId === "schedula" && change.status === ChangeStatus.REJECTED;
    return <article className="@container space-y-4 rounded-xl border bg-card p-3 text-sm wrap-anywhere sm:p-4">
        <header className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
                {kind && subject ? <span className="text-muted-foreground">{caption}</span> :
                    <h3 className="mt-0! text-lg! font-semibold">{[subject, caption].filter(Boolean).join(" · ")}</h3>}
                <Badge variant={change.status === ChangeStatus.REJECTED ? "destructive" : "secondary"}
                    className={approved ? "bg-emerald-500/10 text-emerald-800 dark:text-emerald-300" : change.status === ChangeStatus.PENDING ? emphasis : undefined}>
                    {statuses[change.status]}
                </Badge>
            </div>
            {kind && subject && <h3 className="mt-0! text-lg! font-semibold">{subject}</h3>}
            {route.length > 0 && <ol aria-label="Маршрут согласования" className="flex flex-wrap gap-1 text-xs text-muted-foreground">
                {route.map((stage, index) => <li key={index} className="flex items-center gap-1">
                    {index > 0 && <ChevronRightIcon aria-hidden className="size-3.5" />}
                    {change.status === ChangeStatus.PENDING && (change.reviewStep || 1) === index + 1 ?
                        <strong className={`rounded-md px-2 py-1 font-semibold ${emphasis}`} aria-current="step">{stages[stage]}</strong> : stages[stage]}
                </li>)}
            </ol>}
        </header>
        <ChangeComparison change={change} names={names} />
        <dl className="grid gap-x-3 gap-y-1 @sm:grid-cols-[8rem_minmax(0,1fr)] @sm:gap-y-2">
            <dt className="text-muted-foreground">Причина</dt>
            <dd className="whitespace-pre-wrap">{change.reason}</dd>
            {change.requestingDepartmentId > 0 && <><dt className="text-muted-foreground">Кафедра</dt><dd>{departmentName}</dd></>}
            <dt className="text-muted-foreground">Инициатор</dt>
            <dd>{change.authorName || names?.get(change.authorId) || change.authorId}</dd>
            <dt className="text-muted-foreground">Дата подачи</dt>
            <dd>{changeTime.format(new Date(change.submittedAt))}</dd>
        </dl>
        {(change.reviews.length > 0 || change.decidedAt || change.decision) && <section className="space-y-2 border-t pt-3">
            <h4 className="mt-0! text-sm! font-semibold text-foreground!">История решений</h4>
            {change.reviews.length > 0 && <ol className="space-y-3">
                {change.reviews.map((review, index) => <li key={index} className="space-y-1 border-s-2 ps-3">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
                        <span className="font-medium">{stages[review.stage]} · {review.approve ?
                            (approved && index === change.reviews.length - 1 ? "Утверждено" : "Передано дальше") : "Отклонено"}</span>
                        <span className="text-xs text-muted-foreground">{review.reviewerName || review.reviewerId} · {changeTime.format(new Date(review.decidedAt))}</span>
                    </div>
                    {review.comment && <div className="whitespace-pre-wrap">{review.comment}</div>}
                </li>)}
            </ol>}
            {(!change.reviews.length || closedAutomatically) && <>
                {change.decidedAt && <div className="text-xs text-muted-foreground">
                    {closedAutomatically ? "Закрыта автоматически" : change.reviewerId ? `Согласующий · ${names?.get(change.reviewerId) ?? change.reviewerId}` : "Применено"} · {changeTime.format(new Date(change.decidedAt))}
                </div>}
                {change.decision && <div className="whitespace-pre-wrap">{change.decision}</div>}
            </>}
        </section>}
        {change.canDecide && !readOnly && <footer className="grid items-end gap-3 border-t pt-3 @2xl:grid-cols-[1fr_18rem]">
            <label className="grid min-w-0 gap-1">
                <span>Комментарий <span className="text-xs text-muted-foreground">(обязателен при отклонении)</span></span>
                <Textarea className="min-w-0 resize-y field-sizing-fixed" rows={2} value={comment}
                    onChange={(e) => setComment(e.target.value)} disabled={busy} />
            </label>
            <div className="grid gap-2 @min-[17rem]:grid-cols-[3fr_2fr]">
                <Button type="button" disabled={busy} onClick={() => void decide(true)}>{forward ? "Передать дальше" : slot ? "Назначить" : "Утвердить"}</Button>
                <Button type="button" variant="outline" disabled={busy || !comment.trim()}
                    onClick={() => void decide(false)}>Отклонить</Button>
            </div>
        </footer>}
        {!!issues.length && <SchedulaIssues issues={issues} />}
        {error && <div role="alert" className="text-destructive">{error}</div>}
    </article>;
}

function ChangeComparison({ change, names }: { change: Change; names?: Map<string, string> }) {
    const { before, after, seriesDates = [], cycleTargetDates = [] } = change;
    const cancelled = change.type === ChangeType.CANCEL;
    const slot = change.type === ChangeType.SLOT;
    const approved = change.status === ChangeStatus.APPROVED;
    const proposed = approved ? before ? "Стало" : "Назначено" : "Предложено";
    const columns: { title: string; event: Event; dates: string[] }[] = [];
    if (before?.details) columns.push({ title: "Было", event: before, dates: seriesDates });
    if (after?.details && !cancelled) columns.push({ title: proposed, event: after, dates: cycleTargetDates });
    if (!columns.length) return seriesDates.length ? <SchedulaSeriesDates dates={seriesDates} cycle={!!before?.cycleId} /> : null;
    const fields: [string, (event: Event, dates: string[]) => string | undefined][] = [
        ["Дата", event => dateLabel(event.details?.date ?? "", true)],
        ["Время", event => eventTime(event.details?.startMinute, event.details?.durationMinutes)],
        ["Группа", eventGroupsLabel],
        ["Преподаватель", event => {
            const id = event.details?.instructorId;
            return event.instructorName || (id && (names?.get(id) || id));
        }],
        ["Аудитория", event => eventRoomsLabel(event)],
        ["Число участников", event => slot ? String(event.details?.expectedAttendance || "Не указано") : undefined],
        ["Мест в аудитории", event => slot ? String(event.room?.capacity || "Не указано") : undefined],
        ["Точка сбора", event => event.details?.meetingPoint],
        ["Даты цикла", (_, dates) => cycleTargetDates.length ? dates.map(date => dateLabel(date)).join(", ") : ""],
    ];
    return <div className="space-y-2 rounded-lg bg-muted/60 p-3">
        <dl className={columns.length === 2 ? "grid grid-cols-2 gap-x-3 gap-y-2 @sm:grid-cols-[7.25rem_1fr_1fr]" :
            "grid grid-cols-[auto_1fr] gap-x-3 gap-y-2 @sm:grid-cols-[7.25rem_1fr]"}>
            <div className="col-span-full grid grid-cols-subgrid items-center border-b pb-2 font-semibold">
                <dt className={columns.length === 2 ? "@max-sm:sr-only" : ""}>Занятие</dt>
                {columns.map(({ title }) => <dd key={title} className={title === proposed ? "text-primary dark:text-violet-300" : "text-muted-foreground"}>{title}</dd>)}
            </div>
            {fields.map(([label, describe]) => {
                const values = columns.map(({ event, dates }) => describe(event, dates));
                if (!values.some(Boolean)) return null;
                return <div key={label} className="col-span-full grid grid-cols-subgrid gap-y-0.5">
                    <dt className={columns.length === 2 ? "col-span-full text-xs text-muted-foreground @sm:col-span-1 @sm:text-sm" : "text-muted-foreground"}>{label}</dt>
                    {columns.map(({ title }, index) => <dd key={title} className={label === "Дата" || label === "Время" || values[index] !== values[0] ? "font-semibold text-balance tabular-nums" : ""}>
                        <span className="sr-only">{title} </span>{values[index] || "—"}
                    </dd>)}
                </div>;
            })}
        </dl>
        {cancelled && <div className="border-t pt-2">{approved ? "Занятие отменено" : "Предложена отмена занятия"}</div>}
        {seriesDates.length > 0 && !cycleTargetDates.length && <div className="border-t pt-2"><SchedulaSeriesDates dates={seriesDates} cycle={!!before?.cycleId} /></div>}
    </div>;
}
