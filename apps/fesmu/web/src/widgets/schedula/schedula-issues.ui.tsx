import type { Issue } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import { IssueType } from "@fesmu/contract/schedula/enum/schedule.enum_pb";
import { CircleXIcon, TriangleAlertIcon } from "lucide-react";
import { placementReasons } from "./schedula-placement.utils";
import { dateLabel, eventTime } from "./schedula.utils";

export function SchedulaIssues({ issues }: { issues: Issue[] }) {
    return <ul className="space-y-2" aria-live="polite">{issues.map((issue, index) => <li key={index} className="rounded-lg border border-amber-600/30 bg-amber-500/5 p-2 text-sm">
        <p className="font-medium">{issue.type === IssueType.TRAVEL_NORM_MISSING && "Предупреждение. "}{issue.message}</p>
        {[issue.event, issue.conflictingEvent].map((record, i) => record && <p key={i} className="text-xs text-muted-foreground">
            {record.title} · {dateLabel(record.date)} · {eventTime(record.startMinute, record.durationMinutes)}
        </p>)}
    </li>)}</ul>;
}

export function SchedulaPlacementIssues({ blockers = [], warnings = [] }: { blockers?: string[]; warnings?: string[] }) {
    return <>{blockers.length > 0 && <PlacementIssueList messages={blockers} />}
        {warnings.length > 0 && <PlacementIssueList messages={warnings} warning />}</>;
}

function PlacementIssueList({ messages, warning = false }: { messages: string[]; warning?: boolean }) {
    const Icon = warning ? TriangleAlertIcon : CircleXIcon;
    return <div className="space-y-1">
        {warning && <p className="text-xs font-semibold text-amber-700 dark:text-amber-400">Предупреждения</p>}
        <ul aria-label={warning ? "Предупреждения" : "Причины недоступности"} className="divide-y rounded-md border px-3 text-sm">
            {placementReasons(messages).map(({ titles, detail }, i) => <li key={i} className="flex items-start gap-2 py-2">
                <Icon aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${warning ? "text-amber-700 dark:text-amber-400" : "text-destructive"}`} />
                <div className="min-w-0 space-y-1 wrap-anywhere">
                    {titles.length > 0 && <p className="font-medium">{titles.join(" · ")}</p>}
                    {detail && <p className={titles.length ? "text-xs text-muted-foreground" : undefined}>{detail}</p>}
                </div>
            </li>)}
        </ul>
    </div>;
}
