import { useEffect, useState } from "react";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import { ConnectError } from "@connectrpc/connect";
import { FlagIcon } from "lucide-react";
import type { FeedbackCursor, FeedbackEntry, FeedbackFetchResponse } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { CommonControlState, CommonServiceError } from "@/widgets/schedula/shared/components/state";
import { Badge } from "@/widgets/schedula/shared/ui/badge";
import { SectionButton, SectionNav } from "@/widgets/schedula/shared/components/section-nav";
import { Button } from "@/widgets/schedula/shared/ui/button";
import { cn } from "@/widgets/schedula/shared/lib/utils";
import { schedulaClient } from "./schedula.api";
import { complaintReasons } from "./schedula-feedback.utils";
import { dateLabel, eventTime } from "./schedula.utils";

type RequestState = { complaint?: boolean; pages: (FeedbackCursor | undefined)[] };
type Result = { request: RequestState } & ({ data: FeedbackFetchResponse } | { error: ConnectError });
const filters = [
    { label: "Все", complaint: undefined },
    { label: "Жалобы", complaint: true },
    { label: "Оценки", complaint: false },
];
const submittedDate = new Intl.DateTimeFormat("ru-RU", {
    dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Vladivostok",
});

export function SchedulaFeedbackInbox() {
    const [request, setRequest] = useState<RequestState>({ pages: [undefined] });
    const [loaded, setLoaded] = useState<Result>();
    const result = loaded?.request === request ? loaded : undefined;
    const data = result && "data" in result ? result.data : undefined;
    const error = result && "error" in result ? result.error : undefined;

    useEffect(() => {
        const controller = new AbortController();
        schedulaClient.feedbackFetch({ complaint: request.complaint, after: request.pages.at(-1) }, { signal: controller.signal }).then(
            (data) => { if (!controller.signal.aborted) setLoaded({ request, data }); },
            (cause: unknown) => { if (!controller.signal.aborted) setLoaded({ request, error: ConnectError.from(cause) }); },
        );
        return () => controller.abort();
    }, [request]);

    return <div className="space-y-4">
        <h1 className="text-2xl font-semibold tracking-tight">Отзывы о занятиях</h1>
        <SectionNav label="Тип отзыва">
            {filters.map(({ label, complaint }) => <SectionButton key={label} active={request.complaint === complaint}
                onClick={() => setRequest({ complaint, pages: [undefined] })}>{label}</SectionButton>)}
        </SectionNav>
        <CommonControlState isLoading={!result} isError={Boolean(error)} isEmpty={data?.entries.length === 0}
            error={error && <CommonServiceError hint={error.rawMessage} onRetry={() => setRequest({ ...request })} />}
            empty={<p className="rounded-lg border p-4 text-sm text-muted-foreground">
                {request.complaint === true ? "Жалоб пока нет." : request.complaint === false ? "Оценок пока нет." : "Отзывов пока нет."}
            </p>}>
            <ul className="space-y-3">
                {data?.entries.map((entry) => <li key={String(entry.id)}><FeedbackCard entry={entry} /></li>)}
            </ul>
        </CommonControlState>
        {(request.pages.length > 1 || data?.next) && <nav aria-label="Страницы отзывов" className="flex flex-wrap items-center gap-2">
            <Button variant="outline" disabled={!result || request.pages.length === 1}
                onClick={() => setRequest({ ...request, pages: request.pages.slice(0, -1) })}>Назад</Button>
            <span className="text-sm text-muted-foreground">Страница {request.pages.length}</span>
            <Button variant="outline" disabled={!data?.next} onClick={() => {
                if (data?.next) setRequest({ ...request, pages: [...request.pages, data.next] });
            }}>Далее</Button>
        </nav>}
    </div>;
}

function FeedbackCard({ entry }: { entry: FeedbackEntry }) {
    const { event, feedback, instructor, groups, comment, submittedAt } = entry;
    const complaint = feedback.case === "complaintReason";
    return <article className={cn("min-w-0 space-y-2 rounded-lg border p-4 text-sm",
        complaint ? "border-destructive/40 bg-destructive/5" : "bg-card")}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {complaint ? <Badge variant="destructive"><FlagIcon aria-hidden="true" />Жалоба · высокий приоритет</Badge> :
                <Badge variant="secondary">{feedback.case === "rating" ? `Оценка ${feedback.value} из 5` : "Оценка"}</Badge>}
            {submittedAt && <span className="text-xs text-muted-foreground">{submittedDate.format(timestampDate(submittedAt))}</span>}
        </div>
        <h2 className="font-semibold wrap-anywhere">{event?.title || "Занятие"}</h2>
        {event && <p className="text-muted-foreground">{dateLabel(event.date, true)} · {eventTime(event.startMinute, event.durationMinutes)}
            {groups.length > 0 && ` · ${groups.length === 1 ? "Группа" : "Группы"} ${groups.join(", ")}`}
            {instructor?.name && ` · ${instructor.name}`}
        </p>}
        {complaint && <p className="font-medium">{complaintReasons[feedback.value] ?? "Причина жалобы не указана"}</p>}
        {comment && <p className="wrap-anywhere whitespace-pre-wrap">{comment}</p>}
    </article>;
}
