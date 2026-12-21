import type { CallOptions } from "@connectrpc/connect";
import { Link, useSearchParams } from "react-router-dom";
import { useUserProvider } from "@/features/provider/user.provider";
import { taskClient } from "@/features/tasks/api";
import type { TaskQueueSummary } from "@fesmu/contract/tasks/service/task_service_pb";
import { ROUTE } from "@/shared/config/path";
import { CommonError } from "@/shared/components/state";
import { dictionaryCard, dictionaryPage } from "./dictionary-shared";
import { queueTaskScopes, readDepartment, readId, readTaskFilters } from "./read-task-filters";
import { TaskAnalyticsCharts } from "./task-analytics-charts";
import { TaskDepartmentAnalytics } from "./task-department-analytics";
import { TaskFilters } from "./task-filters";
import { formatResponseTime } from "./task-sla";
import { useTaskRequest } from "./use-task-request";

const percent = new Intl.NumberFormat("ru-RU", { style: "percent", maximumFractionDigits: 1 });
const number = new Intl.NumberFormat("ru-RU");
const noData = "Нет данных";

function getSummary(query: string, options: CallOptions) {
  const filters = readTaskFilters(query);
  const params = new URLSearchParams(query);
  return taskClient.getTaskSlaSummary(
    {
      directionId: readId(params, "directionId"),
      assigneeDepartment: readDepartment(params, "assigneeDepartment"),
      applicantDepartment: readDepartment(params, "applicantDepartment"),
      ...filters,
    },
    options,
  );
}

export default function TaskSlaReportPage() {
  const [params] = useSearchParams();
  const userUuid = useUserProvider((state) => state.user?.uuid);
  const query = params.toString();

  return (
    <div className={`${dictionaryPage} space-y-5`}>
      <h1 className="h1">Аналитика заявок</h1>
      <p className="text-sm text-muted-foreground">Данные по заявкам из доступных вам очередей.</p>
      <TaskFilters forSlaReport />
      <Summary key={JSON.stringify([userUuid, query])} query={query} />
    </div>
  );
}

function Summary({ query }: { query: string }) {
  const { state, retry } = useTaskRequest(getSummary, query);
  if (state.status === "loading") return <p role="status">Загружаем сводку…</p>;
  if (state.status !== "ready")
    return <CommonError title="Не удалось загрузить сводку SLA" onRetry={retry} />;
  const summary = state.data;
  const params = new URLSearchParams(query);
  const from = params.get("createdFrom");
  const to = params.get("createdTo");
  const period =
    [from && "с " + from, to && "по " + to].filter(Boolean).join(" ") || "за всё время";
  const completed =
    summary.completedInTime + summary.completedLate + summary.completedWithoutDeadline;
  const totals = [
    ["Поступило", summary.totalTasks],
    ["Сейчас открыто", summary.totalTasks - completed],
    ["Завершено", completed],
  ] as const;
  const counts = [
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
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">Период отчёта {period}</p>
      <TaskAnalyticsCharts summary={summary} />
      <TaskDepartmentAnalytics
        assignees={summary.assignees}
        unavailable={summary.assigneeDirectoryUnavailable}
        selectedDepartment={readDepartment(params, "assigneeDepartment")}
      />
      <QueueSummary queues={summary.queues} query={query} />
      <h2 className="text-lg font-semibold">Сводка SLA по дате подачи</h2>
      <dl className={`${dictionaryCard} portal-kpis`} aria-label="Движение заявок">
        {totals.map(([label, count]) => (
          <div key={label}>
            <dt className="text-sm text-muted-foreground">{label}</dt>
            <dd className="text-2xl font-semibold tabular-nums">{number.format(count)}</dd>
          </div>
        ))}
      </dl>
      <dl className={`${dictionaryCard} portal-kpis tabular-nums`} aria-label="Показатели SLA">
        {counts.map(([label, count]) => (
          <div key={label}>
            <dt className="text-sm text-muted-foreground">{label}</dt>
            <dd className="text-xl font-semibold">{number.format(count)}</dd>
          </div>
        ))}
        <div>
          <dt className="text-sm text-muted-foreground">Доля выполненных вовремя</dt>
          <dd className="text-xl font-semibold">
            {summary.completionOnTimeRatio === undefined
              ? noData
              : percent.format(summary.completionOnTimeRatio)}
          </dd>
        </div>
        <div>
          <dt className="text-sm text-muted-foreground">Среднее время до первого отклика</dt>
          <dd className="text-xl font-semibold">
            {summary.averageFirstResponseSeconds === undefined
              ? noData
              : formatResponseTime(summary.averageFirstResponseSeconds)}
          </dd>
        </div>
      </dl>
    </div>
  );
}

function QueueSummary({ queues, query }: { queues: TaskQueueSummary[]; query: string }) {
  return (
    <section className={`${dictionaryCard} space-y-3`} aria-labelledby="queue-summary-heading">
      <h2 id="queue-summary-heading" className="text-lg font-semibold">
        Нагрузка по очередям
      </h2>
      <p className="text-sm text-muted-foreground">
        Открытые заявки по дате подачи. Нажмите на число, чтобы открыть список.
      </p>
      {queues.length === 0 ? (
        <p className="text-sm text-muted-foreground">Нет доступных рабочих очередей.</p>
      ) : (
        <div className="@container">
          <p className="mb-2 text-sm text-muted-foreground @min-[32rem]:hidden">
            Прокрутите таблицу по горизонтали →
          </p>
          <div
            className="overflow-x-auto rounded-xl"
            role="region"
            aria-labelledby="queue-summary-heading"
            tabIndex={0}
          >
            <table
              className="w-full min-w-[32rem] table-fixed text-sm"
              aria-labelledby="queue-summary-heading"
            >
              <thead>
                <tr className="border-b bg-muted text-muted-foreground">
                  <th scope="col" className="p-3 text-start font-medium">
                    Очередь
                  </th>
                  {queueTaskScopes.map(({ key, label }) => (
                    <th key={key} scope="col" className="px-3 py-2 text-end font-medium">
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y">
                {queues.map((queue) => (
                  <tr key={queue.queueCode} className="portal-action-row">
                    <th scope="row" className="p-3 text-start font-medium">
                      {queue.queueName}
                    </th>
                    {queueTaskScopes.map(({ key, label }) => {
                      const params = new URLSearchParams(query);
                      params.set("queue", queue.queueCode);
                      params.set("scope", key);
                      return (
                        <td key={key} className="px-3 py-2 text-end tabular-nums">
                          {queue[key] > 0n ? (
                            <Link
                              className="inline-flex min-h-11 min-w-11 items-center justify-end font-semibold text-brand underline underline-offset-4"
                              aria-label={`${queue.queueName}, ${label.toLowerCase()}: ${number.format(queue[key])}`}
                              to={{ pathname: ROUTE.WORK_QUEUES, search: params.toString() }}
                            >
                              {number.format(queue[key])}
                            </Link>
                          ) : (
                            "0"
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
