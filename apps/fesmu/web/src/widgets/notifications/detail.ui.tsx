import { useEffect, useEffectEvent, useRef } from "react";
import { Code } from "@connectrpc/connect";
import { ArrowLeftIcon, ArrowUpRightIcon, CheckIcon, MailIcon, MailOpenIcon } from "lucide-react";
import { Link } from "react-router-dom";
import { CommonServiceError } from "@/shared/components/state";
import { ROUTE } from "@/shared/config/path";
import { Button } from "@/shared/ui/button";
import { NoticeMeta } from "./notice.ui";
import { inbox } from "./notifications.api";
import { useInboxAction, useInboxQuery, useNoticeTime } from "./notifications.fn";
import { actionPath, formatTime, noticeState } from "./notifications.utils";

export function NoticeDetail({ params, id, autoRead }: { params: URLSearchParams; id: bigint; autoRead?: boolean }) {
  const list = new URLSearchParams(params);
  list.delete("id");
  return (
    <div className="space-y-4">
      <Button variant="link" asChild><Link to={ROUTE.NOTIFICATIONS + "?" + list}><ArrowLeftIcon /> К списку</Link></Button>
      {id ? <Message id={id} autoRead={autoRead} /> : <p role="alert">Ссылка на уведомление недействительна.</p>}
    </div>
  );
}

function Message({ id, autoRead }: { id: bigint; autoRead?: boolean }) {
  const opened = useRef(false);
  const query = useInboxQuery(async (signal) => ({
    notice: await inbox.getNotice({ id }, { signal }),
    now: Date.now(),
  }));
  const action = useInboxAction();
  const heading = useRef<HTMLHeadingElement>(null);
  const notice = query.data?.notice;
  const now = useNoticeTime(notice, query.data?.now ?? 0);
  const markOnOpen = useEffectEvent(() => action.run(() => inbox.setRead({ id, read: true })));
  useEffect(() => {
    if (!notice || opened.current || autoRead === undefined) return;
    opened.current = true;
    heading.current?.focus();
    if (autoRead && !notice.readAt) void markOnOpen();
  }, [notice, autoRead]);
  if (!notice) {
    if (query.error && [Code.NotFound, Code.PermissionDenied].includes(query.error.code)) {
      return <p role="alert">Уведомление недоступно. Проверьте ссылку и учётную запись.</p>;
    }
    return query.error ? <CommonServiceError service="уведомлений" onRetry={query.retry} />
      : <p role="status">Загружаем уведомление…</p>;
  }
  const { active, pending } = noticeState(notice, now);
  const { content, readAt, acknowledgedAt, originalId } = notice;
  const path = active && content?.actionPath && actionPath(content.actionPath);
  return (
    <article aria-busy={action.busy || query.busy} className="max-w-3xl space-y-4 rounded-[1.25rem] border bg-card p-4 @lg:p-6">
      <NoticeMeta notice={notice} now={now} />
      <h2 tabIndex={-1} ref={heading} className="text-xl leading-tight font-semibold tracking-tight">{content?.title}</h2>
      <p className="whitespace-pre-wrap">{content?.body}</p>
      {!!originalId && <Link className="inline-flex min-h-11 items-center text-brand underline underline-offset-4"
        to={ROUTE.NOTIFICATIONS + "?id=" + originalId}>Открыть исходное объявление</Link>}
      {!!acknowledgedAt && <p role="status" className="text-success">Вы подтвердили ознакомление {formatTime(acknowledgedAt)}.</p>}
      {query.error && <p role="status">Не удалось обновить сообщение. <Button variant="link" onClick={query.retry}>Повторить</Button></p>}
      {action.error && <p role="alert" className="text-destructive">{action.error}</p>}
      <div className="flex flex-wrap gap-2">
        {pending && <Button disabled={action.busy || query.busy} onClick={() => action.run(() => inbox.acknowledge({ id }))}>
          <CheckIcon /> Подтверждаю ознакомление
        </Button>}
        {path && <Button variant={pending ? "outline" : "default"} asChild>
          <Link to={path}>{content?.actionLabel} <ArrowUpRightIcon /></Link>
        </Button>}
        <Button variant="outline" disabled={action.busy || query.busy}
          onClick={() => action.run(() => inbox.setRead({ id, read: !readAt }))}>
          {readAt ? <><MailIcon /> В непрочитанные</> : <><MailOpenIcon /> Отметить прочитанным</>}
        </Button>
      </div>
    </article>
  );
}
