import { useEffect, useState, type FormEvent } from "react";
import { Code, ConnectError } from "@connectrpc/connect";
import type { Event } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import { FeedbackComplaintReason } from "@fesmu/contract/schedula/enum/schedule.enum_pb";
import type { FeedbackStatusFetchResponse } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { Button } from "@/shared/ui/button";
import { Textarea } from "@/shared/ui/textarea";
import { schedulaClient } from "./schedula.api";
import { complaintReasons } from "./schedula-feedback.utils";

type FormKind = "rating" | "complaint";

export function SchedulaEventFeedback({ event, onRefresh }: { event: Event; onRefresh: () => void }) {
    const [status, setStatus] = useState<FeedbackStatusFetchResponse>();
    const [attempt, setAttempt] = useState(0);
    const [loadError, setLoadError] = useState("");
    const [kind, setKind] = useState<FormKind>();
    const [rating, setRating] = useState(0);
    const [reason, setReason] = useState(FeedbackComplaintReason.UNSPECIFIED);
    const [lessonHeld, setLessonHeld] = useState(false);
    const [comment, setComment] = useState("");
    const [error, setError] = useState("");
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        const controller = new AbortController();
        schedulaClient.feedbackStatusFetch({ eventId: event.id }, { signal: controller.signal }).then(
            (data) => { if (!controller.signal.aborted) setStatus(data); },
            (cause: unknown) => { if (!controller.signal.aborted) setLoadError(ConnectError.from(cause).rawMessage); },
        );
        return () => controller.abort();
    }, [event.id, attempt]);

    if (loadError) return <div className="space-y-2 border-t pt-3 text-sm">
        <p role="alert">Не удалось проверить доступность отзыва. {loadError}</p>
        <Button size="sm" variant="outline" onClick={() => { setLoadError(""); setAttempt(attempt + 1); }}>Повторить</Button>
    </div>;
    if (!status) return <p role="status" className="text-xs text-muted-foreground">Проверяем доступность отзыва…</p>;
    if (!status.available) return null;

    const open = (next?: FormKind) => {
        setKind(next);
        setRating(0);
        setReason(FeedbackComplaintReason.UNSPECIFIED);
        setLessonHeld(false);
        setComment("");
        setError("");
    };
    const canSubmit = kind === "rating" ? rating > 0 && lessonHeld : reason !== FeedbackComplaintReason.UNSPECIFIED;
    const submit = async (e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        if (!kind || !canSubmit || saving) return;
        setSaving(true);
        setError("");
        try {
            await schedulaClient.feedbackSubmit({
                eventId: event.id, eventRevision: event.revision, comment, lessonHeld,
                feedback: kind === "rating" ? { case: "rating", value: rating } : { case: "complaintReason", value: reason },
            });
            setStatus({
                ...status,
                ratingSubmitted: status.ratingSubmitted || kind === "rating",
                complaintSubmitted: status.complaintSubmitted || kind === "complaint",
            });
            open();
        } catch (cause) {
            const failure = ConnectError.from(cause);
            if (failure.code === Code.AlreadyExists) {
                open();
                setAttempt(attempt + 1);
            } else {
                setError(failure.rawMessage);
                if (failure.code === Code.FailedPrecondition || failure.code === Code.NotFound) onRefresh();
            }
        } finally {
            setSaving(false);
        }
    };

    return <section aria-label="Отзыв о занятии" className="space-y-3 border-t pt-3">
        {(status.ratingSubmitted || status.complaintSubmitted) && <p role="status" className="text-sm text-muted-foreground">
            {[status.ratingSubmitted && "Оценка отправлена", status.complaintSubmitted && "Жалоба отправлена"].filter(Boolean).join(" · ")}
        </p>}
        {!kind && <div className="flex flex-wrap gap-2 empty:hidden">
            {!status.ratingSubmitted && <Button size="sm" variant="outline" onClick={() => open("rating")}>Оценить пару</Button>}
            {!status.complaintSubmitted && <Button size="sm" variant="outline" onClick={() => open("complaint")}>Пожаловаться</Button>}
        </div>}
        {kind && <form className="space-y-3" onSubmit={(e) => void submit(e)}>
            <fieldset disabled={saving} className="space-y-3">
                <legend className="mb-1 font-medium">{kind === "rating" ? "Оценка занятия" : "Жалоба на занятие"}</legend>
                {kind === "rating" ? <>
                    <fieldset>
                        <legend className="sr-only">Оценка от 1 до 5</legend>
                        <div className="flex gap-2">
                            {[1, 2, 3, 4, 5].map((value) => <label key={value} className="cursor-pointer">
                                <input className="peer sr-only" type="radio" name="lesson-rating" value={value}
                                    checked={rating === value} onChange={() => setRating(value)} />
                                <span className="grid size-10 place-items-center rounded-lg border font-medium peer-checked:border-primary peer-checked:bg-primary peer-checked:text-primary-foreground peer-focus-visible:outline-2 peer-focus-visible:outline-ring">{value}</span>
                            </label>)}
                        </div>
                    </fieldset>
                    <label className="flex items-center gap-2">
                        <input type="checkbox" className="size-4 accent-primary" checked={lessonHeld}
                            onChange={(e) => setLessonHeld(e.target.checked)} />
                        Занятие состоялось
                    </label>
                </> : <label className="block space-y-1">
                    <span>Причина жалобы</span>
                    <select className="w-full rounded-lg border border-input bg-background px-2.5 py-2 text-sm" required
                        value={reason || ""} onChange={(e) => setReason(Number(e.target.value))}>
                        <option value="" disabled>Выберите причину</option>
                        {Object.entries(complaintReasons).map(([value, title]) => <option key={value} value={value}>{title}</option>)}
                    </select>
                </label>}
                <label className="block space-y-1">
                    <span>Комментарий <span className="text-muted-foreground">(необязательно)</span></span>
                    <Textarea value={comment} onChange={(e) => setComment(e.target.value)} maxLength={2000} rows={3} />
                </label>
            </fieldset>
            {error && <p role="alert" className="text-destructive">{error}</p>}
            <div className="flex flex-wrap gap-2">
                <Button size="sm" type="submit" disabled={!canSubmit || saving}>
                    {saving ? "Отправляем…" : kind === "rating" ? "Отправить оценку" : "Отправить жалобу"}
                </Button>
                <Button size="sm" variant="ghost" type="button" disabled={saving} onClick={() => open()}>Отмена</Button>
            </div>
        </form>}
    </section>;
}
