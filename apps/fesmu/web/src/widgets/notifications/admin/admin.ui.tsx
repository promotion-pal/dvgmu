import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Plus, RefreshCw, Users } from "lucide-react";
import type { Access, Campaign } from "@fesmu/contract/notification/service/center.service_pb";
import { Button } from "@/shared/ui/button";
import { noticeId } from "../notifications.utils";
import { campaigns, canSend } from "./admin.api";
import { useAdminQuery } from "./admin.fn";
import { statusLabels } from "./admin.schema";
import { dateLabel } from "./admin.utils";
import { QueryState } from "./controls.ui";
import { CampaignEditor } from "./editor.ui";
import { Permissions } from "./grants.ui";
import { CampaignReport } from "./report.ui";

function JournalEntry({ item }: { item: Campaign }) {
  return (
    <li className="grid gap-1 py-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="min-w-0 text-lg font-medium">
          <Link className="inline-flex min-h-11 items-center text-brand underline-offset-4 hover:underline"
            to={`?campaign=${item.id}`}>
            №{String(item.id)} · {item.content?.title}
          </Link>
        </h2>
        <span className={item.status === "failed" ? "text-destructive" : "text-muted-foreground"}>{statusLabels[item.status]}</span>
      </div>
      <p className="text-sm text-muted-foreground">
        {item.status === "scheduled" ? `Отправка ${dateLabel(item.scheduledAt)}` : `Обновлено ${dateLabel(item.updatedAt)}`}
        {item.status !== "draft" && ` · Аудитория — ${item.recipientCount}`}
        {item.content?.requireAck && " · С подтверждением"}
        {item.correctionOf > 0n && ` · Исправление к №${item.correctionOf}`}
      </p>
    </li>
  );
}

function Journal({ admin, cursors, setCursors }: {
  admin: boolean;
  cursors: bigint[];
  setCursors: (cursors: bigint[]) => void;
}) {
  const beforeId = cursors.at(-1) ?? 0n;
  const journal = useAdminQuery(String(beforeId), (signal) => campaigns.listCampaigns({ beforeId, limit: 20 }, { signal }));
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Button asChild><Link to="?campaign=new"><Plus /> Новая рассылка</Link></Button>
        {admin && (
          <Button asChild variant="outline"><Link to="?access=1"><Users /> Права на рассылки</Link></Button>
        )}
        <Button variant="outline" aria-label="Обновить журнал" onClick={journal.refresh} disabled={journal.busy}>
          <RefreshCw />
        </Button>
      </div>
      <QueryState query={journal}>
        {({ items, nextBeforeId }) => (
          <>
            {!items.length && <p className="rounded-[1.25rem] bg-muted p-4">Здесь появятся ваши черновики и отправленные объявления.</p>}
            <ul className="divide-y border-t">
              {items.map((item) => <JournalEntry key={String(item.id)} item={item} />)}
            </ul>
            <div className="flex flex-wrap gap-2">
              {!!cursors.length && (
                <Button variant="outline" onClick={() => setCursors(cursors.slice(0, -1))}>Предыдущие</Button>
              )}
              {nextBeforeId > 0n && <Button variant="outline" onClick={() => setCursors([...cursors, nextBeforeId])}>Следующие</Button>}
            </div>
          </>
        )}
      </QueryState>
    </>
  );
}

function ExistingCampaign({ id, edit, global }: { id: bigint; edit: string | null; global: boolean }) {
  const report = useAdminQuery(String(id), (signal) => campaigns.getReport({ id }, { signal }));
  return (
    <QueryState query={report}>
      {(data) => {
        if (!data.campaign) return <p role="alert">Рассылка недоступна.</p>;
        const canCorrect = ["sent", "cancelled", "failed"].includes(data.campaign.status) && !!data.delivery?.published;
        if ((edit === "correct" && canCorrect) || (edit === "1" && ["draft", "scheduled"].includes(data.campaign.status))) {
          return (
            <div className="grid min-w-0 gap-4">
              <CampaignEditor item={data.campaign} correction={edit === "correct"} global={global} />
            </div>
          );
        }
        return <CampaignReport data={data} busy={report.busy} refresh={report.refresh} />;
      }}
    </QueryState>
  );
}

export function NotificationAdmin({ access }: { access: Access }) {
  const [params] = useSearchParams();
  const [cursors, setCursors] = useState<bigint[]>([]);
  if (!canSend(access)) return <p role="alert">Нет доступа к рассылкам.</p>;
  const selected = params.get("campaign");
  const id = noticeId(selected);
  return (
    <div className="@container grid min-w-0 gap-4 [&_fieldset]:min-w-0">
      {params.get("access") === "1" && access.admin ? <Permissions />
        : selected === "new" ? <CampaignEditor global={access.global} />
        : id ? <ExistingCampaign key={`${id}:${params.get("edit")}`} id={id} edit={params.get("edit")} global={access.global} />
        : <Journal admin={access.admin} cursors={cursors} setCursors={setCursors} />}
    </div>
  );
}
