import type { CallOptions } from "@connectrpc/connect";
import { TaskResultDecision } from "@fesmu/contract/tasks/service/task_service_pb";
import { useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { taskCallOptions, taskClient } from "@/features/tasks/api";
import { CommonError } from "@/shared/components/state";
import { ROUTE } from "@/shared/config/path";
import { Button } from "@/shared/ui/button";
import { dictionaryCard } from "./dictionary-shared";
import { TaskActionForm } from "./task-action-form";
import { TaskTime } from "./task-time";
import { useTaskAction } from "./use-task-action";
import { isTaskDeadlineOpen, useTaskDeadline } from "./use-task-deadline";
import { useTaskRequest } from "./use-task-request";

const getReview = (uuid: string, options: CallOptions) => taskClient.getTaskResultReview({ uuid }, options);

export function TaskResultReview({ uuid, standalone = false, resultShown = false, action, onRefresh }: {
  uuid: string;
  standalone?: boolean;
  resultShown?: boolean;
  action?: Pick<ReturnType<typeof useTaskAction>, "pending" | "run">;
  onRefresh?: () => void;
}) {
  const { state, retry } = useTaskRequest(getReview, uuid);
  const review = state.status === "ready" ? state.data : undefined;
  const open = useTaskDeadline(review?.dueAt);
  const [returning, setReturning] = useState(false);
  const refresh = onRefresh ?? retry;
  const localAction = useTaskAction(refresh);
  const { pending, run } = action ?? localAction;

  function decide(decision: TaskResultDecision, reason = "") {
    if (!review?.canDecide || !isTaskDeadlineOpen(review.dueAt) || pending) return;
    void run(
      () => taskClient.decideTaskResult({ uuid, expectedVersion: review.version, decision, reason }, taskCallOptions),
      "Не удалось сохранить решение по результату.",
      () => {
        setReturning(false);
        toast.success(decision === TaskResultDecision.ACCEPT ? "Результат принят." : "Заявка возвращена в работу.");
        refresh();
      },
    );
  }

  return (
    <>
      {!action && localAction.error && <p role="alert" className="text-sm text-destructive">{localAction.error}</p>}
      {state.status === "loading" && standalone && <p role="status">Загружаем проверку…</p>}
      {state.status === "missing" && standalone && <p role="status">Открытая проверка по этому UUID не найдена или недоступна.</p>}
      {state.status === "error" && <CommonError title="Не удалось загрузить проверку результата" onRetry={retry} />}
      {review && (
        <section className={`${dictionaryCard} space-y-3`} aria-label="Проверка результата">
          <h2 className="text-lg font-semibold">{open ? "Ожидает проверки" : "Срок проверки истёк"}</h2>
          {!resultShown && <p className="whitespace-pre-wrap wrap-anywhere text-sm">{review.result}</p>}
          <p className="text-sm text-muted-foreground">Срок проверки · <TaskTime value={review.dueAt} /></p>
          {!standalone && open && (
            <Link className="inline-flex min-h-11 items-center text-brand underline underline-offset-4" to={{ pathname: ROUTE.TASK_REVIEW, search: new URLSearchParams({ uuid }).toString() }}>
              Ссылка на проверку
            </Link>
          )}
          {!open && <Button variant="outline" size="sm" onClick={refresh}>Обновить статус</Button>}
          {review.canDecide && open && (returning ? (
            <TaskActionForm
              label="Причина возврата"
              submitLabel="Вернуть в работу"
              pending={pending}
              onCancel={() => setReturning(false)}
              onSubmit={(reason) => decide(TaskResultDecision.RETURN, reason)}
            />
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button disabled={pending} onClick={() => decide(TaskResultDecision.ACCEPT)}>Принять результат</Button>
              <Button variant="outline" disabled={pending} onClick={() => setReturning(true)}>Проблема не решена</Button>
            </div>
          ))}
        </section>
      )}
    </>
  );
}
