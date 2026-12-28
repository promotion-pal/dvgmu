import { useCertificateRequests } from "@/features/tasks/use-certificate-requests";
import { CertificateBadge, CertificatePickupSync, CertificateRequest } from "./certificate-request";
import { issuedPaper } from "./certificate-pickup";
import type { CallOptions } from "@connectrpc/connect";
import type { GetMyTaskResponse, MyTaskHistoryEvent } from "@fesmu/contract/tasks/service/task_service_pb";
import { ArrowLeftIcon } from "lucide-react";
import { useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { useUserProvider } from "@/features/provider/user.provider";
import { taskCallOptions, taskClient } from "@/features/tasks/api";
import { CommonError } from "@/shared/components/state";
import { ROUTE } from "@/shared/config/path";
import { Button } from "@/shared/ui/button";
import { dictionaryCard, dictionaryPage, selectClass } from "./dictionary-shared";
import { TaskActionForm } from "./task-action-form";
import { TaskClarifications } from "./task-clarifications";
import { StatusBadge } from "./status-badge";
import { TaskDetails } from "./task-details";
import { TaskReports } from "./task-reports";
import { historyLabels } from "./task-history-labels";
import { TaskResultReview } from "./task-result-review";
import { TaskTime } from "./task-time";
import { useTaskAction } from "./use-task-action";
import { isTaskDeadlineOpen, useTaskDeadline } from "./use-task-deadline";
import { useTaskRequest } from "./use-task-request";

export default function MyTaskPage() {
  const { uuid = "" } = useParams<"uuid">();
  const { search } = useLocation();
  const applicantId = useUserProvider((state) => state.user?.uuid);

  return (
    <div className={`${dictionaryPage} space-y-5`}>
      <Button asChild variant="ghost" size="icon" aria-label="К списку заявок">
        <Link to={{ pathname: ROUTE.MY_TASKS, search }} title="К списку заявок">
          <ArrowLeftIcon aria-hidden="true" />
        </Link>
      </Button>
      <MyTaskContent key={JSON.stringify([applicantId, uuid])} uuid={uuid} />
    </div>
  );
}

const getTask = (uuid: string, options: CallOptions) => taskClient.getMyTask({ uuid }, options);
const getHistory = (uuid: string, options: CallOptions) => taskClient.getMyTaskHistory({ uuid }, options);

function MyTaskContent({ uuid }: { uuid: string }) {
  const { state, retry: refreshTask } = useTaskRequest(getTask, uuid);
  const mine = useCertificateRequests();
  const history = useTaskRequest(getHistory, uuid);
  function retry() {
    refreshTask();
    history.retry();
  }
  const action = useTaskAction(retry);

  if (state.status === "loading") {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        Загружаем заявку…
      </p>
    );
  }
  if (state.status === "missing") {
    return <h1 className="h1">Заявка не найдена</h1>;
  }
  if (state.status !== "ready" || !state.data.task) {
    return <CommonError title="Не удалось загрузить заявку" onRetry={retry} />;
  }

  const { task } = state.data;
  const order = mine.orders.find((o) => o.taskNumber && o.taskNumber === task.number);
  return (
    <>
      <div className="space-y-1">
        <h1 className="h1 wrap-anywhere">{task.title}</h1>
        {order ? (
          <CertificateBadge order={order} />
        ) : (
          state.data.statusName && <StatusBadge name={state.data.statusName} color={state.data.statusColor} />
        )}
        <p className="text-sm text-muted-foreground">Заявка № {task.number}</p>
      </div>
      {order && (
        <section className={dictionaryCard}>
          <CertificateRequest order={order} onIssued={mine.issued} />
          {!task.completedAt && issuedPaper(order) && (
            <CertificatePickupSync uuid={uuid} number={task.number} onClosed={retry} />
          )}
        </section>
      )}
      {mine.failed && (
        <p role="alert">
          Сведения о справках недоступны.{" "}
          <Button variant="outline" onClick={mine.retry}>
            Повторить
          </Button>
        </p>
      )}
      <TaskDetails data={state.data} hideCertificateDetails={mine.loading || !!order}>
        <TaskReports key={String(task.version)} uuid={uuid} version={task.version} onRefresh={retry} />
        {action.error && (
          <p role="alert" className="text-sm text-destructive">
            {action.error}
          </p>
        )}
        <TaskResultReview uuid={uuid} resultShown={Boolean(task.result)} action={action} onRefresh={retry} />
        <TaskClarifications task={task} mode="applicant" pending={action.pending} run={action.run} />
        <ApplicantResultActions data={state.data} pending={action.pending} run={action.run} />
        {history.state.status === "ready" && <Progress events={history.state.data.events} />}
      </TaskDetails>
      <MyTaskHistory {...history} />
    </>
  );
}

function ApplicantResultActions({
  data,
  pending,
  run,
}: {
  data: GetMyTaskResponse;
  pending: boolean;
  run: ReturnType<typeof useTaskAction>["run"];
}) {
  const { task, canRateResult, resultRating } = data;
  const canDispute = useTaskDeadline(task?.disputeDueAt);
  const [disputing, setDisputing] = useState(false);
  const [rating, setRating] = useState("");
  if (!task || (!task.disputeDueAt && !canRateResult && resultRating === undefined)) return null;
  const version = { uuid: task.uuid, expectedVersion: task.version };

  return (
    <section className={`${dictionaryCard} space-y-3`} aria-label="Действия с результатом">
      {resultRating !== undefined && <p className="text-sm font-medium">Ваша оценка · {resultRating} из 5</p>}
      {canRateResult && (
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (!/^[1-5]$/.test(rating)) return;
            void run(
              () => taskClient.rateTaskResult({ ...version, rating: Number(rating) }, taskCallOptions),
              "Не удалось сохранить оценку.",
            );
          }}
        >
          <label className="grid gap-1.5 text-sm font-medium">
            Оценка результата
            <select
              className={selectClass}
              value={rating}
              onChange={({ target }) => setRating(target.value)}
              disabled={pending}
              required
            >
              <option value="">Выберите от 1 до 5</option>
              {[1, 2, 3, 4, 5].map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </label>
          <Button type="submit" disabled={pending || !rating}>
            Сохранить оценку
          </Button>
        </form>
      )}
      {task.disputeDueAt && !canDispute && (
        <p className="text-sm text-muted-foreground">Срок оспаривания истёк.</p>
      )}
      {canDispute && (
        <>
          <p className="text-sm text-muted-foreground">
            Срок оспаривания · <TaskTime value={task.disputeDueAt} />
          </p>
          {disputing ? (
            <TaskActionForm
              label="Причина оспаривания"
              submitLabel="Отправить оспаривание"
              pending={pending}
              onCancel={() => setDisputing(false)}
              onSubmit={(reason) => {
                if (!isTaskDeadlineOpen(task.disputeDueAt)) return;
                void run(
                  () => taskClient.disputeTaskResult({ ...version, reason }, taskCallOptions),
                  "Не удалось оспорить результат.",
                );
              }}
            />
          ) : (
            <Button variant="outline" disabled={pending} onClick={() => setDisputing(true)}>
              Проблема не решена
            </Button>
          )}
        </>
      )}
    </section>
  );
}

function Progress({ events }: { events: MyTaskHistoryEvent[] }) {
  const steps = events
    .filter(
      (event) =>
        historyLabels.has(event.kind) &&
        !["priority_changed", "deadline_changed", "result_rated"].includes(event.kind),
    )
    .slice(-3);
  if (!steps.length) return null;
  return (
    <section aria-label="Ход выполнения" className="space-y-2">
      <h2 className="text-lg font-semibold">Ход выполнения</h2>
      <ol className="flex flex-wrap gap-3">
        {steps.map((event, index) => (
          <li
            key={index}
            className="min-w-0 flex-[1_1_12rem] border-s-2 ps-3 text-sm text-muted-foreground last:border-primary last:text-foreground"
          >
            <p className="font-medium">{historyLabels.get(event.kind)}</p>
            <TaskTime value={event.createdAt} />
          </li>
        ))}
      </ol>
    </section>
  );
}

function MyTaskHistory({
  state,
  retry,
}: ReturnType<typeof useTaskRequest<Awaited<ReturnType<typeof getHistory>>>>) {
  return (
    <details
      aria-labelledby="task-history-title"
      className="space-y-3 rounded-xl border bg-card p-4 text-card-foreground shadow-xs sm:p-5"
    >
      <summary id="task-history-title" className="cursor-pointer text-lg font-semibold">
        История заявки
      </summary>
      {state.status === "loading" && (
        <p role="status" className="text-sm text-muted-foreground">
          Загружаем историю…
        </p>
      )}
      {state.status === "missing" && <p className="text-sm text-muted-foreground">Заявка не найдена.</p>}
      {state.status === "error" && <CommonError title="Не удалось загрузить историю" onRetry={retry} />}
      {state.status === "ready" && <HistoryEvents events={state.data.events} />}
    </details>
  );
}

function HistoryEvents({ events }: { events: MyTaskHistoryEvent[] }) {
  if (!events.length) {
    return <p className="text-sm text-muted-foreground">Событий пока нет.</p>;
  }

  return (
    <ol className="space-y-3 border-s pl-4">
      {events.map((event, index) => (
        <li key={index} className="space-y-0.5 text-sm wrap-anywhere">
          <p className="font-medium">{historyLabels.get(event.kind) ?? "Событие заявки"}</p>
          <p className="text-muted-foreground">
            <TaskTime value={event.createdAt} />
          </p>
          {event.reason && <p className="whitespace-pre-wrap">Причина · {event.reason}</p>}
          {event.intake && (
            <>
              <p>Канал приёма · {event.intake.channel}</p>
              <p>
                Принята · <TaskTime value={event.intake.receivedAt} />
              </p>
              <p>Зарегистрировал · {event.intake.registeredBy}</p>
            </>
          )}
        </li>
      ))}
    </ol>
  );
}
