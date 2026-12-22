import { useState } from "react";
import type { Preferences } from "@fesmu/contract/notification/service/center.service_pb";
import { CheckCheckIcon, InboxIcon, MailIcon, MailOpenIcon } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { CommonControlState, CommonServiceError } from "@/shared/components/state";
import { ROUTE } from "@/shared/config/path";
import { Button } from "@/shared/ui/button";
import { NoticeLink } from "./notice.ui";
import { inbox } from "./notifications.api";
import { useInboxAction, useInboxQuery } from "./notifications.fn";
import { categoryLabel, inboxQuery, sourceLabel } from "./notifications.utils";

interface InboxProps {
  params: URLSearchParams;
  preferences?: Preferences;
  filtersError: boolean;
  retry: () => void;
}

export function Inbox({ params, preferences, filtersError, retry }: InboxProps) {
  const [, setParams] = useSearchParams();
  const query = inboxQuery(params);
  const result = useInboxQuery(async (signal) => ({
    page: await inbox.list(query, { signal }),
    now: Date.now(),
  }), true, params.toString());
  const action = useInboxAction();
  const [feedback, setFeedback] = useState("");
  const page = result.data?.page;
  const counts = page?.counts;
  const filtered = query.unreadOnly || query.pendingAckOnly || !!query.category || !!query.source;
  const destination = (name: string, value: string) => {
    const next = new URLSearchParams(params);
    next.delete("before");
    if (value) next.set(name, value);
    else next.delete(name);
    return next;
  };
  const filter = (name: string, label: string, value: string, items: string[], title: (item: string) => string) => (
    <label className="grid min-w-0 flex-auto gap-1 text-sm font-medium">
      {label}
      <select className="min-h-11 w-full min-w-0 border border-input px-3" value={value}
        onChange={(event) => setParams(destination(name, event.target.value))}>
        <option value="">Все</option>
        {[...new Set([...items, value].filter(Boolean))].map((item) => <option key={item} value={item}>{title(item)}</option>)}
      </select>
    </label>
  );
  const readAll = () => {
    if (!counts?.latestId) return;
    void action.run(async () => {
      await inbox.markAllRead({ throughId: counts.latestId });
      setFeedback("Все прежние уведомления отмечены прочитанными.");
    });
  };
  return (
    <div className="space-y-4" aria-busy={result.busy || action.busy}>
      <div className="flex flex-wrap items-center gap-2">
        {[
          { value: "", label: "Все", selected: !query.unreadOnly && !query.pendingAckOnly },
          { value: "unread", label: "Непрочитанные", selected: query.unreadOnly, count: counts?.unread },
          { value: "pending", label: "Требуют ознакомления", selected: query.pendingAckOnly, count: counts?.pendingAck },
        ].map(({ value, label, selected, count }) => (
          <Button key={value} variant={selected ? "secondary" : "ghost"} className="aria-pressed:border-brand"
            aria-pressed={selected} onClick={() => setParams(destination("filter", value))}>
            {label}{count !== undefined && <span className="tabular-nums">{count}</span>}
          </Button>
        ))}
      </div>
      <div className="flex flex-wrap items-end gap-3">
        {filter("source", "Источник", query.source, preferences?.sources ?? [], sourceLabel)}
        {filter("category", "Категория", query.category, preferences?.availableCategories ?? [], categoryLabel)}
        <Button variant="outline" onClick={readAll} disabled={!counts?.unread || action.busy}>
          <CheckCheckIcon /> {filtered || query.beforeId ? "Прочитать все уведомления" : "Прочитать все"}
        </Button>
      </div>
      {filtersError && <p role="status">Не удалось загрузить фильтры. <Button variant="link" onClick={retry}>Повторить</Button></p>}
      {action.error ? <p role="alert" className="text-destructive">{action.error}</p> :
        feedback && <p role="status" className="text-success">{feedback}</p>}
      {page && result.error && <p role="status">Не удалось обновить список. <Button variant="link" onClick={result.retry}>Повторить</Button></p>}
      <CommonControlState isLoading={!page && result.busy} isEmpty={!page?.items.length} isError={!page && !!result.error}
        loading={<p role="status">Загружаем уведомления…</p>}
        error={<CommonServiceError service="уведомлений" onRetry={result.retry} />}
        empty={
          <div className="grid justify-items-center gap-3 rounded-[1.25rem] bg-muted p-6 text-center" role="status">
            <InboxIcon className="size-8 text-brand" />
            <h2 className="text-xl font-medium">
              {filtered ? "По этим фильтрам уведомлений нет" : query.beforeId ? "Более ранних уведомлений нет" : "У вас пока нет уведомлений"}
            </h2>
            {filtered && <Button asChild variant="outline"><Link to={ROUTE.NOTIFICATIONS}>Сбросить фильтры</Link></Button>}
          </div>
        }>
        <ul className="divide-y rounded-[1.25rem] border bg-card px-2">
          {page?.items.map((notice) => (
            <li key={String(notice.id)} className="flex flex-col gap-1 py-2 @min-[45rem]:flex-row @min-[45rem]:items-center">
              <div className="min-w-0 flex-1">
                <NoticeLink notice={notice} params={params} now={result.data!.now} />
              </div>
              <Button variant="ghost" className="self-start text-brand @min-[45rem]:self-center"
                disabled={action.busy} onClick={() => {
                  setFeedback("");
                  void action.run(() => inbox.setRead({ id: notice.id, read: !notice.readAt }));
                }}>
                {notice.readAt ? <><MailIcon /> В непрочитанные</> : <><MailOpenIcon /> Отметить прочитанным</>}
              </Button>
            </li>
          ))}
        </ul>
      </CommonControlState>
      <div className="flex flex-wrap gap-2">
        {!!query.beforeId && <Button asChild variant="outline">
          <Link to={"?" + destination("before", "")}>К последним</Link>
        </Button>}
        {!!page?.nextBeforeId && <Button asChild variant="outline">
          <Link to={"?" + destination("before", String(page.nextBeforeId))}>Более ранние</Link>
        </Button>}
      </div>
    </div>
  );
}
