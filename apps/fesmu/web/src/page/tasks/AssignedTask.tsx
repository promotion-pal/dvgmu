import { CertificateActions } from "./certificate-actions";
import { ArrowLeftIcon } from "lucide-react";
import type { CallOptions } from "@connectrpc/connect";
import { useId, useState, type FormEvent } from "react";
import { Link, useNavigate, useLocation, useParams } from "react-router-dom";
import { toast } from "sonner";
import { useUserProvider } from "@/features/provider/user.provider";
import { taskCallOptions, taskClient } from "@/features/tasks/api";
import { CommonError } from "@/shared/components/state";
import { ROUTE } from "@/shared/config/path";
import { Button } from "@/shared/ui/button";
import { Textarea } from "@/shared/ui/textarea";
import { dictionaryCard, dictionaryPage } from "./dictionary-shared";
import { taskCompletion } from "./task-completion";
import { TaskWorkNotes } from "./task-work-notes";
import { TaskClarifications } from "./task-clarifications";
import { StatusBadge } from "./status-badge";
import { TaskPreparation } from "./TaskPreparation";

import { TaskDetails } from "./task-details";
import { TaskReports } from "./task-reports";
import { TaskResultReview } from "./task-result-review";
import { useTaskAction } from "./use-task-action";
import { useTaskRequest } from "./use-task-request";

const getTask = (uuid: string, options: CallOptions) => taskClient.getAssignedTask({ uuid }, options);
const getActions = (uuid: string, options: CallOptions) => taskClient.getTaskWorkflowActions({ uuid }, options);
const resultLimit = 4000;
const completionOptions = { timeoutMs: 30000 };

export default function AssignedTaskPage() {
  const { uuid = "" } = useParams<"uuid">();

  const userUuid = useUserProvider((state) => state.user?.uuid);

  return (
    <div className={`${dictionaryPage} mx-auto max-w-5xl`}>
      <AssignedTaskContent key={JSON.stringify([userUuid, uuid])} uuid={uuid} />
    </div>
  );
}

function AssignedTaskContent({ uuid }: { uuid: string }) {
  const { state, retry: reloadTask } = useTaskRequest(getTask, uuid);
  const workflow = useTaskRequest(getActions, uuid);
  const [selected, select] = useState("");
  const [comment, setComment] = useState("");
  function retry() {
    reloadTask();
    workflow.retry();
    select("");
    setComment("");
  }
  const { pending, error, run } = useTaskAction(retry);
  const [writingResult, setWritingResult] = useState(false);
  const [result, setResult] = useState("");
  const resultId = useId();
  const resultHintId = `${resultId}-hint`;
  const task = state.status === "ready" ? state.data.task : undefined;
  const navigate = useNavigate();
  const { search } = useLocation();
  const archive = new URLSearchParams(search).get("archive");
  const actions = workflow.state.status === "ready" ? workflow.state.data : undefined;
  const action = actions?.actions.find((item) => item.code === selected);
  const current = actions && actions.version === task?.version;
  const ordinary = current && !actions.stageCode;
  const canStart = ordinary && state.status === "ready" && state.data.canStart;
  const canComplete = ordinary && state.status === "ready" && state.data.canComplete && !state.data.certificateOrder;
  const trimmed = result.trim();
  const length = Array.from(trimmed).length;
  const valid = length > 0 && length <= resultLimit && !trimmed.includes("\0");

  function complete(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!task || !canComplete || !valid) return;
    let handedOff = false;
    void run(
      async () => {
        const response = await taskClient.completeTask(
          { uuid, expectedVersion: task.version, result: trimmed },
          completionOptions,
        );
        const completion = taskCompletion(response);
        handedOff = completion.handedOff;
        toast.success(completion.message);
      },
      "Не удалось завершить заявку. Попробуйте ещё раз.",
      () => {
        if (handedOff) {
          void navigate({ pathname: ROUTE.ASSIGNED_TASKS, search }, { replace: true });
          return;
        }
        setWritingResult(false);
        setResult("");
        retry();
      },
    );
  }

  return (
    <div className="min-w-0 space-y-5">
      <header className="flex flex-wrap items-start gap-3">
        <Button asChild variant="outline" size="icon" className="shrink-0">
          <Link
            aria-label={archive !== null ? "К архиву" : "К списку «В работе»"}
            to={
              archive !== null
                ? { pathname: ROUTE.TASK_ARCHIVE, search: archive }
                : { pathname: ROUTE.ASSIGNED_TASKS, search }
            }
          >
            <ArrowLeftIcon aria-hidden="true" />
          </Link>
        </Button>

        {state.status === "ready" && task && (
          <div className="min-w-0 flex-[1_1_13rem] space-y-1">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h1 className="text-2xl font-semibold tracking-tight wrap-anywhere sm:text-3xl">{task.title}</h1>
              {state.data.statusName && (
                <StatusBadge name={state.data.statusName} color={state.data.statusColor} />
              )}
            </div>
            <p className="text-sm text-muted-foreground wrap-anywhere">Заявка № {task.number}</p>
          </div>
        )}
        {task && (canStart || canComplete) && !(writingResult && canComplete) && (
          <div className="flex flex-wrap gap-2">
            {canStart && (
              <Button
                disabled={pending}
                onClick={() =>
                  void run(
                    () => taskClient.startTask({ uuid, expectedVersion: task.version }, taskCallOptions),
                    "Не удалось взять заявку в работу. Попробуйте ещё раз.",
                  )
                }
              >
                Взять в работу
              </Button>
            )}
            {canComplete && (
              <Button
                variant={canStart ? "outline" : "default"}
                disabled={pending}
                onClick={() => setWritingResult(true)}
              >
                Завершить
              </Button>
            )}
          </div>
        )}
      </header>
      {state.status === "loading" && (
        <p role="status" className="text-sm text-muted-foreground">
          Загружаем заявку…
        </p>
      )}
      {state.status === "missing" && (
        <p role="alert" className="text-sm">
          Назначенная заявка не найдена.
        </p>
      )}
      {(state.status === "error" || (state.status === "ready" && !task)) && (
        <CommonError title="Не удалось загрузить заявку" onRetry={retry} />
      )}

      {state.status === "ready" && task && (
        <TaskDetails data={state.data} executor>
          {state.data.certificateOrder && <CertificateActions key={task.number} number={task.number} />}
          {!task.completedAt && current && ((ordinary && canComplete) || action?.issueResultPdf) && (
            <TaskPreparation
              key={"preparation-" + task.version}
              uuid={uuid}
              version={task.version}
              result={ordinary ? trimmed : comment.trim() || action?.defaultResult || ""}
            />
          )}
          {task &&
            !task.completedAt &&
            !current &&
            (workflow.state.status === "loading" ? (
              <p role="status">Загружаем действия…</p>
            ) : (
              <CommonError
                title={actions ? "Версия заявки изменилась" : "Не удалось получить действия"}
                onRetry={retry}
              />
            ))}
          {!task.completedAt && current && actions.stageCode && (
            <section className={dictionaryCard + " space-y-3"}>
              <h2 className="text-lg font-semibold">
                {actions.stageName ? "Этап · " + actions.stageName : "Текущий этап"}
              </h2>
              {!actions.actions.length && (
                <>
                  <p>Сейчас нет доступных действий.</p>
                  <Button variant="outline" type="button" onClick={retry}>
                    Обновить
                  </Button>
                </>
              )}
              <div className="flex flex-wrap gap-2">
                {actions.actions.map((item) => (
                  <Button
                    key={item.code}
                    disabled={pending}
                    variant={item === action ? "default" : "outline"}
                    aria-pressed={item === action}
                    onClick={() => {
                      select(item.code);
                      setComment("");
                    }}
                  >
                    {item.name}
                  </Button>
                ))}
              </div>
              {action && (
                <form
                  className="grid gap-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const request = {
                      uuid,
                      expectedVersion: actions.version,
                      actionCode: action.code,
                      comment: comment.trim(),
                    };
                    let leave = false;
                    void run(
                      async () => {
                        const result = await taskClient.executeTaskWorkflowAction(request, completionOptions);
                        leave = !!result.completedAt || result.stageCode !== actions.stageCode;
                        toast.success(
                          result.completedAt
                            ? "Заявка закрыта"
                            : leave
                              ? result.stageName
                                ? "Заявка передана на этап «" + result.stageName + "»"
                                : "Заявка передана на следующий этап"
                              : "Действие выполнено",
                        );
                      },
                      "Не удалось подтвердить действие. Проверьте заявку или повторите запрос.",
                      () =>
                        leave ? navigate({ pathname: ROUTE.ASSIGNED_TASKS, search }, { replace: true }) : retry(),
                    );
                  }}
                >
                  <label>
                    Комментарий {action.requiresComment ? "(обязательно)" : "(необязательно)"}
                    <Textarea
                      disabled={pending}
                      required={action.requiresComment}
                      value={comment}
                      onChange={(event) => setComment(event.target.value)}
                    />
                  </label>
                  <p className="text-sm text-muted-foreground">
                    При уточнении, возврате или закрытии комментарий увидит автор заявки.{" "}
                    {Array.from(comment.trim()).length} / 4000
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="submit"
                      disabled={
                        pending ||
                        (action.requiresComment && !comment.trim()) ||
                        Array.from(comment.trim()).length > 4000
                      }
                    >
                      Подтвердить «{action.name}»
                    </Button>
                    <Button type="button" variant="outline" disabled={pending} onClick={() => select("")}>
                      Отмена
                    </Button>
                  </div>
                </form>
              )}
            </section>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}

          {writingResult && canComplete && (
            <section aria-label="Обработка заявки" className={dictionaryCard}>
              <form className="space-y-3" onSubmit={complete}>
                <div className="grid gap-1.5">
                  <label htmlFor={resultId} className="text-sm font-medium">
                    Результат
                  </label>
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
                <p
                  id={resultHintId}
                  className={`text-sm ${length > resultLimit ? "text-destructive" : "text-muted-foreground"}`}
                >
                  {length} / {resultLimit} символов
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button type="submit" disabled={pending || !valid}>
                    Завершить
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={pending}
                    onClick={() => setWritingResult(false)}
                  >
                    Отмена
                  </Button>
                </div>
              </form>
            </section>
          )}
          <TaskReports key={"reports-" + task.version} uuid={uuid} version={task.version} onRefresh={retry} />
          {state.data.resultReturnReason && (
            <section aria-label="Причина возврата" className={`${dictionaryCard} space-y-2`}>
              <h2 className="text-lg font-semibold">Причина возврата</h2>
              <p className="whitespace-pre-wrap wrap-anywhere text-sm">{state.data.resultReturnReason}</p>
            </section>
          )}
          <TaskResultReview
            uuid={uuid}
            resultShown={Boolean(task.result)}
            action={{ pending, run }}
            onRefresh={retry}
          />
          <TaskClarifications
            task={task}
            mode="assignee"
            canRequest={Boolean(ordinary && state.data.canRequestClarification)}
            pending={pending}
            run={run}
          />
          <TaskWorkNotes
            uuid={uuid}
            canAdd={!task.completedAt}
            pending={pending}
            onAdd={(text) =>
              void run(
                () => taskClient.addTaskWorkNote({ uuid, expectedVersion: task.version, text }, taskCallOptions),
                "Не удалось сохранить заметку.",
              )
            }
          />
        </TaskDetails>
      )}
    </div>
  );
}
