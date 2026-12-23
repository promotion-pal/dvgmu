import type { Issue } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import type { WorkloadDate } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { CircleXIcon, TriangleAlertIcon } from "lucide-react";
import { groupRoomDates, placementReasons } from "./schedula-placement.utils";
import { placementDateLabel } from "./schedula-planner.utils";
import { dateLabel, eventTime } from "./schedula.utils";

export function SchedulaIssues({ issues }: { issues: Issue[] }) {
    return <ul className="space-y-2" aria-live="polite">{issues.map((issue, index) => <li key={index} className="space-y-1 rounded-xl bg-muted p-3 text-sm wrap-anywhere">
        <p className="flex items-start gap-2 font-medium"><TriangleAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />{issue.message}</p>
        {[issue.event, issue.conflictingEvent].map((record, i) => record && <p key={i} className="text-xs text-muted-foreground">
            {record.title} · {dateLabel(record.date)} · <span className="font-mono">{eventTime(record.startMinute, record.durationMinutes)}</span>
        </p>)}
    </li>)}</ul>;
}

export function SchedulaPlacementIssues({ blockers = [], warnings = [] }: { blockers?: string[]; warnings?: string[] }) {
    return <>{blockers.length > 0 && <PlacementIssueList messages={blockers} />}
        {warnings.length > 0 && <PlacementIssueList messages={groupRoomDates(warnings)} warning />}</>;
}

function WarningText({ text }: { text: string }) {
    const notes = <span className="block whitespace-pre-line">{text}</span>;
    if (text.length <= 240 && text.split("\n").length <= 3) return notes;
    return <details className="space-y-2">
        <summary className="min-h-11 content-center px-2 py-2 font-medium text-brand">Подробнее о предупреждениях</summary>
        {notes}
    </details>;
}

export function SchedulaHallIssues({ dates }: { dates: WorkloadDate[] }) {
    return dates.map(({ date, blockers }) => !!blockers.length && <small key={date}>
        {placementDateLabel(date)} · {placementReasons(blockers).map(({ titles, detail }) =>
            [...titles, detail].filter(Boolean).join(" · ")).join("\n")}
    </small>);
}

function PlacementIssueList({ messages, warning = false }: { messages: string[]; warning?: boolean }) {
    const Icon = warning ? TriangleAlertIcon : CircleXIcon;
    return <div className="space-y-1">
        {warning && <span className="block text-xs font-semibold text-warning">Предупреждения</span>}
        <ul aria-label={warning ? "Предупреждения" : "Причины недоступности"} className="divide-y rounded-xl border bg-card px-3 text-sm">
            {placementReasons(messages).map(({ titles, detail }, i) => <li key={i} className="flex items-start gap-2 py-2">
                <Icon aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${warning ? "text-warning" : "text-destructive"}`} />
                <div className="min-w-0 space-y-1 wrap-anywhere">
                    {titles.length > 0 && <p className="font-medium">{titles.join(" · ")}</p>}
                    {detail && <div className={titles.length ? "text-xs text-muted-foreground" : undefined}>
                        {warning ? <WarningText text={detail} /> : detail}
                    </div>}
                </div>
            </li>)}
        </ul>
    </div>;
}
