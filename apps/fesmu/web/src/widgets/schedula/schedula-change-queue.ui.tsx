import { useEffect, useState } from "react";
import { ConnectError } from "@connectrpc/connect";
import { toast } from "sonner";
import type { Change, Event, Issue } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import { ChangeStage, ChangeStatus, ChangeType } from "@fesmu/contract/schedula/enum/schedule.enum_pb";
import type { ChangeQueueFetchResponse } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { CommonControlState, CommonServiceError } from "@/shared/components/state";
import { DEPARTMENT_OPTIONS } from "@/shared/config/departments";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Textarea } from "@/shared/ui/textarea";
import { SchedulaIssues } from "./schedula-issues.ui";
import { SchedulaSeriesDates, SchedulaTransferForm } from "./schedula-transfer-request.ui";
import { schedulaClient } from "./schedula.api";
import { changeTypes, dateLabel, eventRoomsLabel, eventTime, eventTypes } from "./schedula.utils";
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
const changeLabelClass = "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-300";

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
        <div className="flex flex-wrap items-end gap-2">
            <SchedulaSelect label="Статус" value={status ?? ""} onChange={(value) => { setStatus(value === "" ? undefined : value); setPage(0); }}
                options={[{ value: "", label: "Все заявки" }, { value: ChangeStatus.PENDING, label: "На согласовании" },
                    { value: ChangeStatus.APPROVED, label: "Утверждённые" }, { value: ChangeStatus.REJECTED, label: "Отклонённые" }]} />
            <Button variant="outline" onClick={refresh}>Обновить</Button>
            {canSubmit && <Button onClick={() => setCreating(true)}>Новая заявка на изменение</Button>}
        </div>
        <CommonControlState isLoading={!result} isError={!!error} isEmpty={!!data && !data.changes.length}
            error={<CommonServiceError service="расписания" hint={error?.rawMessage} onRetry={refresh} />}
            empty={<p className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground">Заявок по выбранным условиям нет.</p>}>
            <div className="max-w-3xl space-y-3">
                {data?.changes.map((change) => <SchedulaChangeCard key={change.id} change={change} readOnly={!!departmentId}
                    onChanged={(updated) => {
                        if (updated.status === ChangeStatus.APPROVED) onCalendarChange?.();
                        refresh();
                    }} />)}
            </div>
        </CommonControlState>
        {(page > 0 || data?.hasMore) && <div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={!page || !result} onClick={() => setPage((value) => value - 1)}>Назад</Button>
            <Button size="sm" variant="outline" disabled={!data?.hasMore} onClick={() => setPage((value) => value + 1)}>Дальше</Button>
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
    const departmentName = DEPARTMENT_OPTIONS.find(d => d.value === change.requestingDepartmentId)?.label ?? "Кафедра";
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
    const describe = (event?: Event) => {
        const detail = event?.details;
        if (!detail) return "";
        const groups = detail.audiences.map(({ group, subgroup }) => [group, subgroup].filter(Boolean).join("/")).join(", ");
        return [dateLabel(detail.date), eventTime(detail.startMinute, detail.durationMinutes), eventRoomsLabel(event), groups,
            event.instructorName || names?.get(detail.instructorId) || detail.instructorId, detail.meetingPoint].filter(Boolean).join(" · ");
    };
    return <article className="space-y-2 rounded-lg border p-3 text-sm wrap-anywhere">
        <h3 className="font-semibold">{[slot && change.after?.details ? eventTypes[change.after.details.type] : undefined,
            (change.before ?? change.after)?.subject?.name, changeTypes[change.type], statuses[change.status],
            change.reviewRoute?.length ? "" : stages[change.stage]]
            .filter(Boolean).join(" · ")}</h3>
        {!!change.reviewRoute?.length && <p className="text-xs text-muted-foreground">
            {change.reviewRoute.map((stage, index) => <span key={index}>
                {index > 0 && " → "}
                {change.status === ChangeStatus.PENDING && change.reviewStep === index + 1 ?
                    <strong className="text-foreground" aria-current="step">{stages[stage]}</strong> : stages[stage]}
            </span>)}
        </p>}
        {change.cycleTargetDates?.length ? <p className="text-sm text-muted-foreground">
            Весь цикл · {change.seriesDates.map(date => dateLabel(date)).join(", ")} → {change.cycleTargetDates.map(date => dateLabel(date)).join(", ")}
        </p> : change.seriesDates.length > 0 && <SchedulaSeriesDates dates={change.seriesDates} />}
        {change.before && <p className="flex items-start gap-2 text-muted-foreground">
            <Badge className={changeLabelClass}>Было</Badge>
            <span>{describe(change.before)}</span>
        </p>}
        {change.type === ChangeType.CANCEL ? <p className="text-muted-foreground">
            {change.status === ChangeStatus.APPROVED ? "Занятие отменено" : "Предложена отмена занятия"}</p> :
            <p className="flex items-start gap-2 text-muted-foreground">
                <Badge className={changeLabelClass}>{change.status === ChangeStatus.APPROVED ? slot ? "Назначено" : "Стало" : "Предложено"}</Badge>
                <span>{describe(change.after)}</span></p>}
        <p className="flex items-start gap-2">
            <Badge className={changeLabelClass}>Причина</Badge>
            <span className="whitespace-pre-wrap">{change.reason}</span>
        </p>
        <p className="text-xs text-muted-foreground">
            {change.requestingDepartmentId > 0 && <>{departmentName} · </>}
            Инициатор · {change.authorName || names?.get(change.authorId) || change.authorId} · {changeTime.format(new Date(change.submittedAt))}
        </p>
        {change.reviews.length > 0 ? <ol className="space-y-1">
            {change.reviews.map((review, index) => <li key={index} className="text-xs text-muted-foreground">
                {stages[review.stage]} · {review.reviewerName || review.reviewerId} · {changeTime.format(new Date(review.decidedAt))} · {review.approve ?
                    (change.status === ChangeStatus.APPROVED && index === change.reviews.length - 1 ? "Утверждено" : "Передано дальше") : "Отклонено"}
                {review.comment && <p className="whitespace-pre-wrap text-foreground">{review.comment}</p>}
            </li>)}
        </ol> : change.decidedAt && <p className="text-xs text-muted-foreground">
            {change.reviewerId ? `Согласующий · ${names?.get(change.reviewerId) ?? change.reviewerId}` : "Применено отделом расписания"} · {changeTime.format(new Date(change.decidedAt))}
        </p>}
        {!change.reviews.length && change.decision && <p className="whitespace-pre-wrap">Решение · {change.decision}</p>}
        {change.canDecide && !readOnly && <div className="space-y-2 border-t pt-2">
            <label className="grid gap-1">Комментарий (обязателен при отклонении)
                <Textarea className="resize-none field-sizing-fixed" rows={2} value={comment}
                    onChange={(e) => setComment(e.target.value)} disabled={busy} />
            </label>
            <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" disabled={busy} onClick={() => void decide(true)}>{forward ? "Передать дальше" : slot ? "Назначить" : "Утвердить"}</Button>
                <Button type="button" size="sm" variant="outline" disabled={busy || !comment.trim()}
                    onClick={() => void decide(false)}>Отклонить</Button>
            </div>
        </div>}
        {!!issues.length && <SchedulaIssues issues={issues} />}
        {error && <p role="alert" className="text-destructive">{error}</p>}
    </article>;
}
