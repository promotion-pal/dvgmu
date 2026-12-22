import { useState } from "react";
import { BellIcon, XIcon } from "lucide-react";
import { Link } from "react-router-dom";
import { useUserProvider } from "@/features/provider/user.provider";
import { CommonControlState, CommonServiceError } from "@/shared/components/state";
import { ROUTE } from "@/shared/config/path";
import { useIsMobile } from "@/shared/hooks/use-mobile";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/shared/ui/dialog";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/shared/ui/popover";
import { inbox } from "./notifications.api";
import { useInboxQuery } from "./notifications.fn";
import { SettingsLink } from "./settings-link.ui";
import { NoticeLink } from "./notice.ui";

function Recent({ close }: { close: () => void }) {
  const query = useInboxQuery(async (signal) => ({
    page: await inbox.list({ limit: 4, bellOnly: true, unreadOnly: true }, { signal }),
    now: Date.now(),
  }));
  const items = query.data?.page.items;
  return (
    <div className="space-y-3" aria-busy={query.busy}>
      <CommonControlState isLoading={!items && query.busy} isError={!items && !!query.error} isEmpty={!items?.length}
        styleWrapper="min-h-0" loading={<p role="status">Загружаем уведомления…</p>}
        empty={<p className="text-muted-foreground" role="status">Новых уведомлений нет.</p>}
        error={<CommonServiceError service="уведомлений" onRetry={query.retry} />}>
        <ul className="divide-y">
          {items?.map((notice) => (
            <li key={String(notice.id)}><NoticeLink compact notice={notice} close={close} now={query.data!.now} /></li>
          ))}
        </ul>
      </CommonControlState>
      {items && query.error && <p role="status">Не удалось обновить список.</p>}
      <Button asChild className="w-full"><Link to={ROUTE.NOTIFICATIONS} onClick={close}>Все уведомления</Link></Button>
    </div>
  );
}

function Bell() {
  const mobile = useIsMobile();
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const { data: counts, error } = useInboxQuery((signal) => inbox.unreadCount({}, { signal }));
  const label = counts
    ? `Уведомления. Непрочитанных — ${counts.bellUnread}. Требуют ознакомления — ${counts.pendingAck}.`
    : "Уведомления";
  const trigger = (
    <button type="button" className="relative inline-flex min-h-11 min-w-11 items-center justify-center rounded-full text-brand hover:bg-muted"
      aria-label={error ? label + " Счётчик недоступен." : label}>
      <BellIcon className="size-6" />
      {!!counts?.bellUnread && (
        <span aria-hidden className="absolute -end-2 -top-1 min-w-5 rounded-full border border-brand bg-primary px-1 text-sm font-semibold text-primary-foreground tabular-nums">
          {counts.bellUnread > 99 ? "99+" : counts.bellUnread}
        </span>
      )}
      {!!counts?.pendingAck && <span aria-hidden className="absolute -bottom-1 -left-1 flex size-5 items-center justify-center rounded-full bg-warning text-sm font-bold text-background">!</span>}
    </button>
  );
  const cross = <button type="button" aria-label="Закрыть уведомления" onClick={close}
    className="flex size-11 shrink-0 items-center justify-center rounded-full hover:bg-muted"><XIcon /></button>;
  return (
    <div className="notifications inline-flex">
      {mobile ? (
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogTrigger asChild>{trigger}</DialogTrigger>
          <DialogContent showCloseButton={false} aria-describedby={undefined}
            className="notifications max-w-[calc(100%-1rem)] gap-2 p-3 sm:max-w-[calc(100%-1rem)]">
            <div className="flex items-center gap-1">
              <DialogTitle className="min-w-0 flex-1 text-xl leading-tight">Уведомления</DialogTitle>
              <SettingsLink close={close} />
              {cross}
            </div>
            <Recent close={close} />
          </DialogContent>
        </Dialog>
      ) : (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>{trigger}</PopoverTrigger>
          <PopoverContent align="end" collisionPadding={8} aria-label="Уведомления"
            className="notifications w-[min(36rem,calc(100vw-1rem))] gap-2">
            <div className="flex items-center gap-1">
              <PopoverTitle className="min-w-0 flex-1 text-xl leading-tight">Уведомления</PopoverTitle>
              <SettingsLink close={close} />
              {cross}
            </div>
            <Recent close={close} />
          </PopoverContent>
        </Popover>
      )}
    </div>
  );
}

export function NotificationBell() {
  const uuid = useUserProvider((state) => state.user?.uuid);
  return uuid ? <Bell key={uuid} /> : null;
}
