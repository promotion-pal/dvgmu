import { ChannelSettings, type MaxLink } from "./ChannelSettings";
import { useEffect, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Archive, Bell, CalendarDays, Check, CheckCheck, ClipboardList, FileText, ReceiptText } from "lucide-react";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import { InboxKind as Kind, type InboxItem } from "@fesmu/contract/notification/service/inbox.service_pb";
import { CommonControlState, CommonServiceError } from "@/shared/components/state";
import { ROUTE, payrollServer, payslipsDemo } from "@/shared/config/path";
import { ENV } from "@/shared/config/env";
import { Button } from "@/shared/ui/button";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/shared/ui/popover";
import { createInbox, InboxContext, useInbox, type HistoryView } from "./notifications.fn";

export function InboxProvider({ children }: { children: ReactNode }) {
  const [session] = useState(createInbox);
  useEffect(() => session.connect(), [session]);
  return <InboxContext.Provider value={session}>{children}</InboxContext.Provider>;
}

const time = new Intl.DateTimeFormat("ru", {
  day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
});

function destination(item: InboxItem) {
  switch (item.kind) {
    case Kind.CERTIFICATE_REFUSED:
    case Kind.CERTIFICATE_READY:
    case Kind.CERTIFICATE_REMINDER:
      return { title: "Справки", icon: FileText, path: ENV.LOCAL_TASKS ? ROUTE.MY_TASKS+"?certificate="+encodeURIComponent(item.targetId) : ROUTE.MY.CERTIFICATE };
    case Kind.HALL_APPROVED:
    case Kind.HALL_REJECTED:
    case Kind.HALL_CANCELLED:
      return { title: "Бронирование", icon: CalendarDays, path: ROUTE.MY_HALL_BOOKINGS + "?booking=" + encodeURIComponent(item.targetId) };
    case Kind.HALL_PENDING:
    case Kind.HALL_CONFLICT:
    case Kind.HALL_WITHDRAWN:
      return { title: "Бронирование", icon: CalendarDays, path: ROUTE.STUDY.SCHEDULE_HALL + "?booking=" + encodeURIComponent(item.targetId) };
    case Kind.TASK_REVIEW:
      return { title: "Заявки", icon: ClipboardList, path: ENV.LOCAL_TASKS && ROUTE.TASK_REVIEW + "?uuid=" + encodeURIComponent(item.targetId) };
    case Kind.TASK_DUE:
    case Kind.TASK_OVERDUE:
    case Kind.TASK_REGISTERED:
    case Kind.TASK_DELEGATED:
    case Kind.TASK_AUTO_CLOSED:
    case Kind.TASK_ANSWERED:
    case Kind.TASK_DISPUTED:
    case Kind.TASK_RETURNED:
    case Kind.TASK_ASSIGNED:
    case Kind.TASK_RESULT:
    case Kind.TASK_CLARIFICATION: {
      const route = [Kind.TASK_ASSIGNED, Kind.TASK_DUE, Kind.TASK_OVERDUE, Kind.TASK_ANSWERED, Kind.TASK_DISPUTED, Kind.TASK_RETURNED].includes(item.kind) ? ROUTE.ASSIGNED_TASK : ROUTE.MY_TASK;
      return { title: "Заявки", icon: ClipboardList, path: ENV.LOCAL_TASKS && route.replace(":uuid", encodeURIComponent(item.targetId)) };
    }
    case Kind.SCHEDULE_CHANGE: {
      const day = item.period;
      const params = new URLSearchParams({ from: day, to: day, day });
      const hash = new URLSearchParams({ event: item.targetId });
      return { title: "Расписание", icon: CalendarDays, path: day ? ROUTE.SCHEDULA + "?" + params + "#" + hash : ROUTE.SCHEDULA };
    }
    case Kind.PAYSLIP_CORRECTED: {
      const params = new URLSearchParams({ period: item.period, slip: item.targetId });
      return { title: "Расчётные листки", icon: ReceiptText, path: payrollServer && payslipsDemo && payslipsDemo.path + "?" + params };
    }
    default:
      return { title: "Портал", icon: Bell, path: undefined };
  }
}

function Feed({ view, close }: { view: "preview" | HistoryView; close?: () => void }) {
  const { feeds, load, mark, saving, saveFailed, count } = useInbox(view);
  const feed = feeds[view];
  const navigate = useNavigate();
  const compact = view === "preview";
  const archived = view === "archive";
  const retry = () => void load(view, !!feed.next && !!feed.items.length);
  return (
    <>
      {archived && (
        <p className="pb-3 text-sm text-muted-foreground">
          Здесь сохраняются уведомления, срок действия которых истёк.
        </p>
      )}
      {!compact && !archived && (
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
          <span className="text-sm text-muted-foreground" role="status">
            {count !== undefined && "Непрочитанных — " + count}
          </span>
          <Button variant="outline" size="sm" disabled={saving || !feed.through || !count || feed.loading}
            onClick={() => void mark(feed.through, true)}>
            <CheckCheck /> Прочитать все
          </Button>
        </div>
      )}
      {saveFailed && <p role="alert" className="text-sm text-destructive">Не удалось сохранить отметку. Повторите действие.</p>}
      <CommonControlState
        isLoading={!!feed.loading && !feed.items.length}
        isEmpty={!feed.items.length}
        isError={!!feed.failed && !feed.items.length}
        loading={<p className="py-6 text-center text-muted-foreground">Загружаем уведомления…</p>}
        error={<CommonServiceError service="уведомлений" onRetry={retry} />}
        empty={<div className="grid justify-items-center gap-3 py-10 text-muted-foreground">
          {archived ? <Archive className="size-7" aria-hidden /> : <Bell className="size-7" aria-hidden />}
          {archived ? "Архив пока пуст" : view === "unread" ? "Все уведомления прочитаны" : "Уведомлений пока нет"}
        </div>}
      >
        <ul className="divide-y">
          {feed.items.map((item) => {
            const { icon: Icon, title, path } = destination(item);
            const date = item.occurredAt && timestampDate(item.occurredAt);
            const unread = !archived && !item.readAt;
            const archivedAt = archived && item.archiveAt && timestampDate(item.archiveAt);
            const content = <>
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-2 font-medium">
                  {title}
                  {unread && <span className="size-2 shrink-0 rounded-full bg-brand"><span className="sr-only">Не прочитано</span></span>}
                </span>
                {date && <time dateTime={date.toISOString()}>{time.format(date)}</time>}
              </span>
              <span className={unread ? "font-semibold" : "text-foreground"}>{item.text}</span>
              {archivedAt && (
                <span className="text-xs text-muted-foreground">
                  В архиве с <time dateTime={archivedAt.toISOString()}>{time.format(archivedAt)}</time>
                </span>
              )}
            </>;
            return (
              <li key={String(item.id)} className="flex min-w-0 items-start gap-3 py-3">
                <span className="grid size-9 shrink-0 place-items-center rounded-full bg-muted text-primary"><Icon className="size-4" aria-hidden /></span>
                <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                  {path ? (
                    <button className="grid w-full gap-1 rounded text-left hover:underline" disabled={saving}
                      onClick={async () => {
                        if (unread && !await mark(item.id)) return;
                        close?.();
                        navigate(path);
                      }}>
                      {content}
                    </button>
                  ) : <div className="grid gap-1">{content}<span className="text-sm text-muted-foreground">Раздел недоступен</span></div>}
                </div>
                {unread && (
                  <Button size="icon" variant="ghost" title="Отметить прочитанным" disabled={saving}
                    aria-label={"Отметить прочитанным — " + item.text}
                    onClick={() => void mark(item.id)}><Check /></Button>
                )}
              </li>
            );
          })}
        </ul>
        {feed.failed ? (
          <Button variant="outline" onClick={retry}>Повторить загрузку</Button>
        ) : !compact && !!feed.next && (
          <Button className="mt-4 w-full" variant="outline" disabled={feed.loading}
            onClick={() => void load(view, true)}>{feed.loading ? "Загрузка…" : "Показать ещё"}</Button>
        )}
      </CommonControlState>
    </>
  );
}

export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const { count, offline } = useInbox();
  const label = count === undefined ? "Уведомления" : "Уведомления, непрочитанных " + count;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className="portal-icon relative" aria-label={label + (offline ? ", данные не обновлены" : "")}>
          <Bell aria-hidden className={count ? "-translate-x-0.5 translate-y-0.5" : undefined} />
          {!!count && <span aria-hidden className="absolute -top-0.5 -right-1 min-w-4 rounded-full bg-primary px-1 text-center text-[0.6875rem] leading-4 text-primary-foreground ring-2 ring-background">{count > 99n ? "99+" : String(count)}</span>}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="max-h-[min(85dvh,var(--radix-popover-content-available-height))] w-[min(25rem,calc(100vw-1rem))] gap-1 overflow-hidden">
        <PopoverTitle className="shrink-0 text-base font-semibold">Уведомления</PopoverTitle>
        <div role="region" aria-label="Последние уведомления" className="-mx-1 min-h-0 overflow-y-auto overscroll-contain px-1">
          <Feed view="preview" close={() => setOpen(false)} />
        </div>
        <Button asChild variant="outline" className="w-full shrink-0">
          <Link to={ROUTE.NOTIFICATIONS} onClick={() => setOpen(false)}>Все уведомления</Link>
        </Button>
      </PopoverContent>
    </Popover>
  );
}

export function NotificationHistory() {
  const [view, setView] = useState<HistoryView | "settings">("all");
  const [link, setLink] = useState<MaxLink>();
  useEffect(() => {
    if (!link) return;
    const timer = window.setTimeout(() => setLink(undefined), link.expiresAt - Date.now());
    return () => window.clearTimeout(timer);
  }, [link]);
  return (
    <section className="mx-auto grid w-full max-w-3xl gap-4 p-4 sm:p-6">
      <h1 className="h1">Уведомления</h1>
      <div role="group" aria-label="Фильтр уведомлений" className="flex flex-wrap gap-2">
        {(["all", "unread", "archive", "settings"] as const).map((filter) => (
          <Button key={filter} variant={view === filter ? "default" : "outline"}
            aria-pressed={view === filter} onClick={() => setView(filter)}>
            {filter === "archive" && <Archive aria-hidden />}
            {{ all: "Актуальные", unread: "Непрочитанные", archive: "Архив", settings: "Настройки" }[filter]}
          </Button>
        ))}
      </div>
      <div className="min-w-0 rounded-2xl border bg-card p-4 text-card-foreground sm:p-6">
        {view === "settings" ? <ChannelSettings link={link} setLink={setLink} /> : <Feed view={view} />}
      </div>
    </section>
  );
}
