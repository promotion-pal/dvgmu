import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { RefreshCw } from "lucide-react";
import type { AckRecord, Report } from "@fesmu/contract/notification/service/center.service_pb";
import { useUserProvider } from "@/features/provider/user.provider";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { campaigns } from "./admin.api";
import { useAdminAction } from "./admin.fn";
import { statusLabels } from "./admin.schema";
import { dateLabel, personName } from "./admin.utils";
import { AudienceSummary, BackToJournal, ConfirmAction, Pages } from "./controls.ui";
import { AnnouncementCard } from "./editor.ui";

function Stats({ values }: { values: [string, number][] }) {
  return (
    <dl className="grid gap-2 @min-[30rem]:grid-cols-2 @min-[45rem]:grid-cols-3">
      {values.map(([label, count]) => (
        <div className="rounded-[0.875rem] bg-muted p-4" key={label}>
          <dt className="text-sm text-muted-foreground">{label}</dt>
          <dd className="text-2xl font-medium tabular-nums">{count}</dd>
        </div>
      ))}
    </dl>
  );
}

function Acknowledgements({ rows }: { rows: AckRecord[] }) {
  const [filter, setFilter] = useState("Все");
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const items = rows.filter(({ person, acknowledgedAt }) =>
    (filter === "Все" || !!acknowledgedAt === (filter === "Подтвердили")) &&
    person?.name.toLowerCase().includes(query.trim().toLowerCase()));
  const pageSize = 20;
  const start = offset < items.length ? offset : 0;
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {["Все", "Не подтвердили", "Подтвердили"].map((item) => (
          <Button key={item} aria-pressed={filter === item} variant={filter === item ? "default" : "outline"}
            onClick={() => { setFilter(item); setOffset(0); }}>{item}</Button>
        ))}
        <Input type="search" value={query} aria-label="Поиск получателя" placeholder="Поиск по ФИО"
          className="min-w-0 flex-1 basis-52" onChange={(e) => { setQuery(e.target.value); setOffset(0); }} />
      </div>
      {!items.length && <p role="status">Нет получателей с такими условиями.</p>}
      <ul className="divide-y">
        {items.slice(start, start + pageSize).map(({ person, acknowledgedAt }) => person && (
          <li key={person.uuid} className="flex flex-wrap items-start justify-between gap-2 py-3">
            <div className="min-w-0">
              <p>{personName(person)}</p>
              <p className="text-sm text-muted-foreground">{person.uuid}</p>
            </div>
            {acknowledgedAt ? <span className="text-success">Подтверждено · {dateLabel(acknowledgedAt)}</span>
              : <span className="text-warning">Нет подтверждения</span>}
          </li>
        ))}
      </ul>
      <Pages offset={start} next={start + pageSize < items.length ? start + pageSize : 0} size={pageSize} change={setOffset} />
    </div>
  );
}

export function DeliveryReport({ data }: { data: Report }) {
  const { delivery, campaign } = data;
  if (!delivery || !campaign || campaign.status === "draft") return null;
  return (
    <>
      <h3 className="text-xl font-medium">Доставка на портал</h3>
      <Stats values={[
        ["В аудитории", campaign.recipientCount], ["Получили в кабинете", delivery.published],
        ["Отмечено прочитанным", data.readCount], ["Пропущено", data.skippedCount],
      ]} />
      <h3 className="text-xl font-medium">Электронная почта</h3>
      <Stats values={[
        ["Принято сервером", delivery.emailSent], ["В очереди", delivery.emailPending],
        ["Пропущено", delivery.emailSkipped], ["Ошибки", delivery.emailFailed],
      ]} />
      {campaign.content?.requireAck && (
        <>
          <h3 className="text-xl font-medium">Обязательное ознакомление</h3>
          <Stats values={[["Подтвердили", data.acknowledgedCount], ["Без подтверждения", delivery.published - data.acknowledgedCount]]} />
          {data.acknowledgements.length < delivery.published && (
            <p className="text-muted-foreground">В сводке учтены все получатели. В списке видны только те, к кому у вас есть доступ сейчас.</p>
          )}
          {!!data.acknowledgements.length && <Acknowledgements rows={data.acknowledgements} />}
        </>
      )}
    </>
  );
}

export function CampaignReport({ data, busy, refresh }: { data: Report; busy: boolean; refresh: () => void }) {
  const action = useAdminAction();
  const item = data.campaign!;
  const author = useUserProvider((state) => state.user?.uuid === item.authorUuid ? state.profile : null);
  const authorName = [author?.lastName, author?.firstName].filter(Boolean).join(" ");
  const { id, version, status, audience } = item;
  const canEdit = status === "draft" || status === "scheduled";
  const active = status === "scheduled" || status === "sending" || (status === "sent" && !!data.delivery?.emailPending);
  const correction = ["sent", "cancelled", "failed"].includes(status) && !!data.delivery?.published;
  const url = `?campaign=${id}`;
  useEffect(() => {
    if (!active || busy) return;
    const timer = setTimeout(refresh, 10000);
    return () => clearTimeout(timer);
  }, [active, busy, refresh]);
  const cancel = () => action.run(async () => {
    await campaigns.cancelCampaign({ id, version });
    refresh();
  });
  return (
    <div className="grid min-w-0 gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-2xl font-medium">Рассылка №{String(id)}</h2>
        <BackToJournal />
      </div>
      <div role="status">
        <p className="font-medium">{statusLabels[status]} · {dateLabel(status === "scheduled" ? item.scheduledAt : item.sentAt || item.updatedAt)}</p>
        <p className="text-sm text-muted-foreground">Автор · {authorName || item.authorUuid} · Версия {version}</p>
        {item.lastError && <p className="text-destructive">{item.lastError}</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        {canEdit && <Button asChild><Link to={url + "&edit=1"}>Редактировать</Link></Button>}
        {correction && <Button asChild><Link to={url + "&edit=correct"}>Отправить исправление</Link></Button>}
        <Button variant="outline" disabled={busy || action.busy} onClick={refresh}><RefreshCw /> Обновить</Button>
        {(canEdit || active) && (
          <ConfirmAction trigger={status === "draft" ? "Отменить черновик" : "Остановить рассылку"}
            title={status === "draft" ? "Отменить черновик?" : "Остановить рассылку?"}
            description={status === "draft" ? "Черновик останется в журнале без возможности редактирования."
              : "Уже опубликованные объявления и переданные почтовому серверу письма останутся у получателей."}
            disabled={action.busy || busy} onConfirm={cancel} />
        )}
      </div>
      {action.error && <p role="alert" className="text-destructive">{action.error}</p>}
      <AnnouncementCard item={item} />
      <AudienceSummary audience={audience} people={item.selectedPeople} />
      <DeliveryReport data={data} />
    </div>
  );
}
