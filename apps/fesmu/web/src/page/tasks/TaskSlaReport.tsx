import type { CallOptions } from "@connectrpc/connect";
import { Link, useSearchParams } from "react-router-dom";
import { useUserProvider } from "@/features/provider/user.provider";
import { taskClient } from "@/features/tasks/api";
import { CommonError } from "@/shared/components/state";
import { ROUTE } from "@/shared/config/path";
import { Button } from "@/shared/ui/button";
import { dictionaryCard, dictionaryPage } from "./dictionary-shared";
import { readTaskFilters } from "./read-task-filters";
import { TaskFilters } from "./task-filters";
import { formatResponseTime } from "./task-sla";
import { useTaskRequest } from "./use-task-request";

const percent = new Intl.NumberFormat("ru-RU", { style: "percent", maximumFractionDigits: 1 });
const number = new Intl.NumberFormat("ru-RU");
const noData = "Нет данных";

function getSummary(query: string, options: CallOptions) {
  const { serviceId, createdFrom, createdBefore } = readTaskFilters(query);
  return taskClient.getTaskSlaSummary({ serviceId, createdFrom, createdBefore }, options);
}

export default function TaskSlaReportPage() {
  const [params] = useSearchParams();
  const userUuid = useUserProvider((state) => state.user?.uuid);
  const query = params.toString();

  return (
    <div className={`${dictionaryPage} space-y-5`}>
      <Button asChild size="sm" variant="outline"><Link to={ROUTE.WORK_QUEUES}>К рабочим очередям</Link></Button>
      <h1 className="text-2xl font-semibold">Сводка SLA</h1>
      <p className="text-sm text-muted-foreground">По всем очередям, к которым у вас есть доступ.</p>
      <TaskFilters forSlaReport />
      <Summary key={JSON.stringify([userUuid, query])} query={query} />
    </div>
  );
}

function Summary({ query }: { query: string }) {
  const { state, retry } = useTaskRequest(getSummary, query);
  if (state.status === "loading") return <p role="status">Загружаем сводку…</p>;
  if (state.status !== "ready") return <CommonError title="Не удалось загрузить сводку SLA" onRetry={retry} />;
  const summary = state.data;
  const counts = [
    ["Всего заявок", summary.totalTasks],
    ["Открыты, срок не истёк", summary.openInTime],
    ["Открыты с просрочкой", summary.openOverdue],
    ["Выполнены в срок", summary.completedInTime],
    ["Выполнены с опозданием", summary.completedLate],
    ["Без срока", summary.withoutDeadline],
    ["Выполнены без срока", summary.completedWithoutDeadline],
    ["С первым откликом", summary.withFirstResponse],
    ["Без первого отклика", summary.withoutFirstResponse],
  ] as const;

  return (
    <dl className={`${dictionaryCard} grid gap-4 sm:grid-cols-2 lg:grid-cols-3`} aria-label="Показатели SLA">
      {counts.map(([label, count]) => (
        <div key={label}>
          <dt className="text-sm text-muted-foreground">{label}</dt>
          <dd className="text-xl font-semibold">{number.format(count)}</dd>
        </div>
      ))}
      <div>
        <dt className="text-sm text-muted-foreground">Доля выполненных вовремя</dt>
        <dd className="text-xl font-semibold">
          {summary.completionOnTimeRatio === undefined ? noData : percent.format(summary.completionOnTimeRatio)}
        </dd>
      </div>
      <div>
        <dt className="text-sm text-muted-foreground">Среднее время до первого отклика</dt>
        <dd className="text-xl font-semibold">
          {summary.averageFirstResponseSeconds === undefined ? noData : formatResponseTime(summary.averageFirstResponseSeconds)}
        </dd>
      </div>
    </dl>
  );
}
