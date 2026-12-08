import type { CallOptions } from "@connectrpc/connect";
import { useId, useState, type FormEvent } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { toast } from "sonner";
import { useUserProvider } from "@/features/provider/user.provider";
import { taskCallOptions, taskClient } from "@/features/tasks/api";
import { CommonError } from "@/shared/components/state";
import { ROUTE } from "@/shared/config/path";
import { Button } from "@/shared/ui/button";
import { Textarea } from "@/shared/ui/textarea";
import { dictionaryCard, dictionaryPage } from "./dictionary-shared";
import { TaskWorkNotes } from "./task-work-notes";
import { TaskClarifications } from "./task-clarifications";
import { TaskDetails } from "./task-details";
import { TaskResultReview } from "./task-result-review";
import { useTaskAction } from "./use-task-action";
import { useTaskRequest } from "./use-task-request";

const getTask = (uuid: string, options: CallOptions) => taskClient.getAssignedTask({ uuid }, options);
const resultLimit = 4000;

export default function AssignedTaskPage() {
  const { uuid = "" } = useParams<"uuid">();
  const { search } = useLocation();
  const userUuid = useUserProvider((state) => state.user?.uuid);

  return (
    <div className={`${dictionaryPage} space-y-5`}>
      <Button asChild variant="outline" size="sm">
        <Link to={{ pathname: ROUTE.ASSIGNED_TASKS, search }}>К списку «Назначено мне»</Link>
      </Button>
      <AssignedTaskContent key={JSON.stringify([userUuid, uuid])} uuid={uuid} />
    </div>
  );
}

function AssignedTaskContent({ uuid }: { uuid: string }) {
  const { state, retry } = useTaskRequest(getTask, uuid);
  const { pending, error, run } = useTaskAction(retry);
  const [writingResult, setWritingResult] = useState(false);
  const [result, setResult] = useState("");
  const resultId = useId();
  const resultHintId = `${resultId}-hint`;
  const task = state.status === "ready" ? state.data.task : undefined;
  const canStart = state.status === "ready" && state.data.canStart;
  const canComplete = state.status === "ready" && state.data.canComplete;
  const trimmed = result.trim();
  const length = Array.from(trimmed).length;
  const valid = length > 0 && length <= resultLimit && !trimmed.includes("\0");

  function complete(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!task || !canComplete || !valid) return;
    void run(
      async () => {
        const { reviewDueAt } = await taskClient.completeTask(
          { uuid, expectedVersion: task.version, result: trimmed }, taskCallOptions,
        );
        toast.success(reviewDueAt ? "Результат отправлен. Ожидает проверки." : "Заявка завершена.");
      },
      "Не удалось завершить заявку. Попробуйте ещё раз.",
      () => {
        setWritingResult(false);
        setResult("");
        retry();
      },
    );
  }

  return (
    <>
      {state.status === "loading" && <p role="status" className="text-sm text-muted-foreground">Загружаем заявку…</p>}
      {state.status === "missing" && <p role="alert" className="text-sm">Назначенная заявка не найдена.</p>}
      {(state.status === "error" || (state.status === "ready" && !task)) && (
        <CommonError title="Не удалось загрузить заявку" onRetry={retry} />
      )}
      {state.status === "ready" && task && (
        <>
          <div className="space-y-1">
            <p className="text-sm text-muted-foreground">Заявка № {task.number}</p>
            <h1 className="wrap-anywhere text-2xl font-semibold">{task.title}</h1>
          </div>
          <TaskDetails data={state.data} />
          {state.data.resultReturnReason && (
            <section aria-label="Причина возврата" className={`${dictionaryCard} space-y-2`}>
              <h2 className="text-lg font-semibold">Причина возврата</h2>
              <p className="whitespace-pre-wrap wrap-anywhere text-sm">{state.data.resultReturnReason}</p>
            </section>
          )}
          <TaskResultReview uuid={uuid} resultShown={Boolean(task.result)} action={{ pending, run }} onRefresh={retry} />
          <TaskClarifications task={task} mode="assignee" canRequest={state.data.canRequestClarification} pending={pending} run={run} />
          <TaskWorkNotes uuid={uuid} canAdd={!task.completedAt} pending={pending} onAdd={(text) => void run(
            () => taskClient.addTaskWorkNote({ uuid, expectedVersion: task.version, text }, taskCallOptions),
            "Не удалось сохранить заметку.",
          )} />
        </>
      )}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {task && (canStart || canComplete) && (
        <section aria-label="Обработка заявки" className={`${dictionaryCard} space-y-3`}>
          {!(writingResult && canComplete) ? (
            <div className="flex flex-wrap gap-2">
              {canStart && <Button
                disabled={pending}
                onClick={() => void run(
                  () => taskClient.startTask({ uuid, expectedVersion: task.version }, taskCallOptions),
                  "Не удалось взять заявку в работу. Попробуйте ещё раз.",
                )}
              >
                Взять в работу
              </Button>}
              {canComplete && <Button variant="outline" disabled={pending} onClick={() => setWritingResult(true)}>
                Завершить
              </Button>}
            </div>
          ) : (
            <form className="space-y-3" onSubmit={complete}>
              <div className="grid gap-1.5">
                <label htmlFor={resultId} className="text-sm font-medium">Результат</label>
                <Textarea
                  id={resultId}
                  required
                  rows={4}
                  value={result}
                  aria-describedby={resultHintId}
                  aria-invalid={length > resultLimit || undefined}
                  onChange={({ target }) => setResult(target.value)}
                  disabled={pending}
                />
              </div>
              <p id={resultHintId} className={`text-sm ${length > resultLimit ? "text-destructive" : "text-muted-foreground"}`}>
                {length} / {resultLimit} символов
              </p>
              <div className="flex flex-wrap gap-2">
                <Button type="submit" disabled={pending || !valid}>Завершить</Button>
                <Button type="button" variant="outline" disabled={pending} onClick={() => setWritingResult(false)}>
                  Отмена
                </Button>
              </div>
            </form>
          )}
        </section>
      )}
    </>
  );
}
