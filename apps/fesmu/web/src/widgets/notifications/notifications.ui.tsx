import { ArrowLeftIcon } from "lucide-react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { CommonServiceError } from "@/shared/components/state";
import { ROUTE } from "@/shared/config/path";
import { Button } from "@/shared/ui/button";
import { Inbox } from "./inbox.ui";
import { NoticeDetail } from "./detail.ui";
import { inbox } from "./notifications.api";
import { useInboxQuery } from "./notifications.fn";
import { noticeId } from "./notifications.utils";
import { PreferencesForm } from "./preferences.ui";
import { SettingsLink } from "./settings-link.ui";

export function NotificationCenter() {
  const [params] = useSearchParams();
  const preferences = useInboxQuery((signal) => inbox.getPreferences({}, { signal }));
  const back = new URLSearchParams(params);
  back.delete("tab");
  back.delete("settings");
  if (params.get("tab") === "campaigns") {
    return <Navigate replace to={{ pathname: ROUTE.MAILINGS, search: back.toString() }} />;
  }
  const settings = params.has("settings") || params.get("tab") === "email";
  const id = noticeId(params.get("id"));
  return (
    <section className="notifications @container mx-auto w-full max-w-[76.25rem] min-w-0 space-y-6 p-3 sm:p-6 lg:p-8">
      <div className="flex items-center justify-between gap-3">
        <h1 className="min-w-0 text-2xl leading-tight font-semibold tracking-tight @xl:text-3xl">
          {settings ? "Настройки уведомлений" : "Уведомления"}
        </h1>
        {!settings && <SettingsLink params={params} />}
      </div>
      {settings ? (
        <>
          <Button variant="link" asChild>
            <Link to={{ pathname: ROUTE.NOTIFICATIONS, search: back.toString() }}>
              <ArrowLeftIcon /> {id ? "К сообщению" : "К уведомлениям"}
            </Link>
          </Button>
          {preferences.data ? (
            <PreferencesForm data={preferences.data} stale={!!preferences.error} retry={preferences.retry} onSave={preferences.replace} />
          ) : preferences.error ? <CommonServiceError service="уведомлений" onRetry={preferences.retry} />
            : <p role="status">Загружаем настройки…</p>}
        </>
      ) : params.has("id") ? <NoticeDetail key={String(id)} id={id} params={params}
        autoRead={preferences.data ? !preferences.data.portal?.manualRead : undefined} /> : (
        <Inbox params={params} preferences={preferences.data} retry={preferences.retry}
          filtersError={!!preferences.error} />
      )}
    </section>
  );
}
