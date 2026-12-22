import type { Notice } from "@fesmu/contract/notification/service/center.service_pb";
import { CheckCircle2Icon, ClockIcon, MegaphoneIcon, TriangleAlertIcon } from "lucide-react";
import { Link } from "react-router-dom";
import { ROUTE } from "@/shared/config/path";
import { cn } from "@/shared/lib/utils";
import { useNoticeTime } from "./notifications.fn";
import { categoryLabel, formatTime, noticeState, sourceLabel } from "./notifications.utils";

export function NoticeMeta({ notice, now }: { notice: Notice; now: number }) {
  const { content, readAt, createdAt, source, resolvedAt, acknowledgedAt } = notice;
  const { pending, expired, active, overdue } = noticeState(notice, now);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
      <span className="inline-flex min-w-0 items-center gap-2">
        <MegaphoneIcon className="size-4 shrink-0 text-brand" />
        {sourceLabel(source)}{content?.category && content.category !== source && <> · {categoryLabel(content.category)}</>}
      </span>
      <time dateTime={new Date(Number(createdAt) * 1000).toISOString()}>{formatTime(createdAt)}</time>
      {!readAt && <span className="inline-flex items-center gap-1 font-semibold text-brand">
        <span className="size-2 rounded-full bg-brand" /> Новое
      </span>}
      {pending ? (
        <span className="inline-flex items-center gap-1 font-medium text-warning">
          <TriangleAlertIcon className="size-4 shrink-0" /> Требует ознакомления
        </span>
      ) : acknowledgedAt ? (
        <span className="inline-flex items-center gap-1 text-success">
          <CheckCircle2Icon className="size-4 shrink-0" /> Ознакомление подтверждено
        </span>
      ) : active && content?.important && <span className="font-medium text-warning">Важно</span>}
      {active && !!content?.dueAt && !acknowledgedAt && (
        <span className={cn("inline-flex items-center gap-1", overdue && "text-warning")}>
          <ClockIcon className="size-4 shrink-0" />
          {overdue ? "Срок прошёл" : "До"} {formatTime(content.dueAt)}
        </span>
      )}
      {resolvedAt ? <span>Больше не актуально</span> : expired && <span>Срок действия истёк</span>}
    </div>
  );
}

export function NoticeLink({ notice, params, now: fetchedAt, close, compact = false }: {
  notice: Notice; params?: URLSearchParams; now: number; close?: () => void; compact?: boolean;
}) {
  const now = useNoticeTime(notice, fetchedAt);
  const search = new URLSearchParams(params);
  search.set("id", String(notice.id));
  return (
    <Link to={ROUTE.NOTIFICATIONS + "?" + search} onClick={close}
      className="group block min-w-0 min-h-11 rounded-[0.875rem] p-3 hover:bg-muted">
      {!compact && <NoticeMeta notice={notice} now={now} />}
      <span className={cn("flex items-start gap-2 leading-snug tracking-tight group-hover:underline",
        compact ? "text-base" : "mt-2 text-lg", notice.readAt ? "font-medium" : "font-semibold")}>
        <span className="min-w-0">{notice.content?.title}</span>
        {compact && noticeState(notice, now).pending && (
          <TriangleAlertIcon role="img" aria-label="Требует ознакомления" className="mt-0.5 size-4 shrink-0 text-warning" />
        )}
      </span>
      <span className="mt-1 block truncate text-base font-normal text-muted-foreground">
        {notice.content?.body}
      </span>
    </Link>
  );
}
