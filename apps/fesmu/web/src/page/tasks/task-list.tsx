import { CertificateRequest, CertificateBadge } from "./certificate-request";
import type { CertificateOrderEntry } from "@fesmu/contract/fesmu/service/v1/certificate.service_pb";
import { splitPickups } from "./certificate-pickup";
import { Code, ConnectError } from "@connectrpc/connect";
import { ApplicantAction, type MyTaskListItem } from "@fesmu/contract/tasks/service/task_service_pb";
import { TaskSlaState } from "@fesmu/contract/tasks/entity/task_pb";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { generatePath, Link } from "react-router-dom";
import { useUserProvider } from "@/features/provider/user.provider";
import { CommonError } from "@/shared/components/state";
import { StatusBadge } from "./status-badge";
import { Button } from "@/shared/ui/button";
import { TaskTime } from "./task-time";
import { formatResponseTime, slaStateLabel } from "./task-sla";

type TaskSummary = Pick<
  MyTaskListItem,
  "uuid" | "number" | "title" | "serviceName" | "statusName" | "statusColor" | "priorityName" | "createdAt" | "sla"
> &
  Partial<Pick<MyTaskListItem, "updatedAt" | "action" | "resultExcerpt">> & {
    queueCode?: string;
    assignmentOnly?: boolean;
    assigneeUuid?: string;
    assigneeFullName?: string;
  };

const nextStep: Partial<Record<ApplicantAction, string>> = {
  [ApplicantAction.REPLY]: "Ответить на уточнение",
  [ApplicantAction.REPORT]: "Подать отчёт",
  [ApplicantAction.REVIEW]: "Проверить результат",
  [ApplicantAction.COLLECT]: "Узнать о выдаче",
};

type ListState<Cursor> = {
  status: "loading" | "ready" | "error" | "denied";
  tasks: TaskSummary[];
  nextCursor?: Cursor;
};

// Retain just the last anchor in this tab. Re-read all pages under current permissions.
let anchor: { key: string; id: string; depth: number } | undefined;

export function TaskList<Cursor>({
  queueNames,
  loadTasks,
  taskPath,
  search,
  emptyMessage,
  onDenied,
  showAssignee,
  groupAttention,
  certificates,
  onIssued,
  onWaiting,
  hasExtra,
}: {
  queueNames?: Map<string, string>;
  certificates?: Map<string, CertificateOrderEntry>;
  onIssued?: (id: bigint) => void;
  onWaiting?: (uuid: string, number: string) => void;
  hasExtra?: boolean;
  loadTasks: (after: Cursor | undefined, signal: AbortSignal) => Promise<{ tasks: TaskSummary[]; nextCursor?: Cursor }>;
  taskPath: string;
  search: string;
  emptyMessage: string;
  onDenied?: () => void;
  groupAttention?: boolean;
  showAssignee?: boolean;
}) {
  const account = useUserProvider((s) => s.user?.uuid);
  const key = JSON.stringify([account, taskPath, search]);
  const restore = useRef(anchor?.key === key ? anchor : undefined);
  const [state, setState] = useState<ListState<Cursor>>({ status: "loading", tasks: [] });
  const [page, setPage] = useState<{ after?: Cursor }>({});
  const { tasks, waiting } = useMemo(
    () => splitPickups(state.tasks, onWaiting ? certificates : undefined),
    [state.tasks, onWaiting, certificates],
  );
  useEffect(() => {
    for (const task of waiting) onWaiting?.(task.uuid, task.number);
  }, [onWaiting, waiting]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function read() {
      const result = await loadTasks(page.after, signal);
      const target = restore.current;
      while (
        !signal.aborted &&
        target &&
        result.nextCursor &&
        result.tasks.length < target.depth &&
        !result.tasks.some((t) => t.uuid === target.id)
      ) {
        const more = await loadTasks(result.nextCursor, signal);
        result.tasks.push(...more.tasks);
        result.nextCursor = more.nextCursor;
        if (!more.tasks.length) break;
      }
      return result;
    }
    void read().then(
      ({ tasks, nextCursor }) => {
        if (!signal.aborted) {
          setState((previous) => ({
            status: "ready",
            tasks: [...previous.tasks, ...tasks],
            nextCursor,
          }));
        }
      },
      (error: unknown) => {
        if (signal.aborted) return;
        if (onDenied && ConnectError.from(error).code === Code.PermissionDenied) {
          setState({ status: "denied", tasks: [] });
          onDenied();
        } else {
          setState((previous) => ({ ...previous, status: "error" }));
        }
      },
    );

    return () => controller.abort();
  }, [page, loadTasks, onDenied]);

  useEffect(() => {
    if (state.status !== "ready" || !restore.current) return;
    document.getElementById("request-" + restore.current.id)?.scrollIntoView({ block: "center" });
    if (anchor === restore.current) anchor = undefined;
    restore.current = undefined;
  }, [state.status]);

  function load(after?: Cursor) {
    setState((previous) => ({ ...previous, status: "loading" }));
    setPage({ after });
  }

  if (state.status === "denied") {
    return (
      <p role="alert" className="text-sm text-destructive">
        У вас больше нет доступа к этой очереди.
      </p>
    );
  }

  if (!state.tasks.length) {
    if (state.status === "loading") {
      return (
        <p role="status" className="text-sm text-muted-foreground">
          Загружаем заявки…
        </p>
      );
    }
    if (state.status === "error") {
      return <CommonError title="Не удалось загрузить заявки" onRetry={() => load()} />;
    }
    if (hasExtra) return null;
    if (!state.nextCursor) {
      return (
        <p role="status" className="rounded-2xl bg-muted p-4 text-muted-foreground">
          {emptyMessage}
        </p>
      );
    }
  }

  return (
    <div className="space-y-3" aria-busy={state.status === "loading"}>
      <ul className="grid gap-3" aria-label="Список заявок">
        {tasks.map((task, index) => {
          let cardSearch = search;
          if (queueNames && task.queueCode) {
            const params = new URLSearchParams(search);
            params.set("queue", task.queueCode);
            params.set("allQueues", "1");
            cardSearch = params.toString();
          }
          const order = certificates?.get(task.number);
          return (
            <Fragment key={task.uuid}>
              {groupAttention && (index === 0 || !!task.action !== !!tasks[index - 1].action) && (
                <li className="pt-2">
                  <h2 className="text-lg font-semibold">{task.action ? "Требуют вашего внимания" : "В обработке"}</h2>
                </li>
              )}
              <li
                onClickCapture={(event) => {
                  if ((event.target as Element).closest("a"))
                    anchor = { key, id: task.uuid, depth: state.tasks.length };
                }}
                id={"request-" + task.uuid}
                className="portal-action-card grid min-w-0 gap-3 rounded-2xl border bg-card p-4 wrap-anywhere transition-colors @min-[45rem]/page:grid-cols-[minmax(0,1fr)_minmax(0,18rem)]"
              >
                <div className="min-w-0 space-y-1">
                  <Link
                    to={{ pathname: generatePath(taskPath, { uuid: task.uuid }), search: cardSearch }}
                    className="inline-flex min-h-11 max-w-full items-center wrap-anywhere text-lg font-semibold text-brand underline-offset-4 hover:underline"
                  >
                    {task.title}
                  </Link>
                  <p className="wrap-anywhere text-sm text-muted-foreground">
                    № {task.number}
                    {queueNames && task.queueCode && " · " + (queueNames.get(task.queueCode) ?? task.queueCode)}
                    {task.serviceName && task.title !== task.serviceName && " · " + task.serviceName}
                  </p>
                  {order && onIssued && <CertificateRequest order={order} onIssued={onIssued} />}
                  {!order && task.resultExcerpt && <p className="line-clamp-3 text-sm">{task.resultExcerpt}</p>}
                  {task.action && !(order && task.action === ApplicantAction.COLLECT) ? (
                    <Button asChild className="mt-2 min-h-11">
                      <Link to={{ pathname: generatePath(taskPath, { uuid: task.uuid }), search: cardSearch }}>
                        {nextStep[task.action]}
                      </Link>
                    </Button>
                  ) : null}
                </div>
                <div className="grid min-w-0 content-start gap-1 text-sm tabular-nums">
                  {!task.assignmentOnly && (
                    <>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-muted-foreground">Статус</span>
                        {order ? (
                          <CertificateBadge order={order} />
                        ) : (
                          <StatusBadge name={task.statusName} color={task.statusColor} />
                        )}
                      </div>
                      <p className="wrap-anywhere text-muted-foreground">Приоритет · {task.priorityName}</p>
                      {showAssignee && (
                        <p className="wrap-anywhere text-muted-foreground">
                          Исполнитель ·{" "}
                          {task.assigneeFullName || (task.assigneeUuid ? "Имя недоступно" : "Не назначен")}
                        </p>
                      )}
                    </>
                  )}
                  <p className="text-muted-foreground">
                    {task.updatedAt ? "Обновлена" : "Подана"} · <TaskTime value={task.updatedAt ?? task.createdAt} />
                  </p>
                  {task.sla && (
                    <>
                      <p
                        className={
                          task.sla.state === TaskSlaState.OVERDUE
                            ? "font-semibold text-destructive"
                            : "text-muted-foreground"
                        }
                      >
                        {slaStateLabel(task.sla.state)}
                        {task.sla.dueAt && (
                          <>
                            {" "}
                            · <TaskTime value={task.sla.dueAt} />
                          </>
                        )}
                      </p>
                      {(task.sla.firstResponseAt || task.sla.firstResponseSeconds !== undefined) && (
                        <p className="text-muted-foreground">
                          Первый отклик · <TaskTime value={task.sla.firstResponseAt} />
                          {task.sla.firstResponseSeconds !== undefined &&
                            ` · ${formatResponseTime(task.sla.firstResponseSeconds)}`}
                        </p>
                      )}
                    </>
                  )}
                </div>
              </li>
            </Fragment>
          );
        })}
      </ul>
      {state.status === "error" && (
        <p role="alert" className="text-sm text-destructive">
          Не удалось загрузить следующую страницу.
        </p>
      )}
      {state.nextCursor && (
        <Button variant="outline" disabled={state.status === "loading"} onClick={() => load(state.nextCursor)}>
          {state.status === "loading" ? "Загружаем…" : state.status === "error" ? "Повторить" : "Показать ещё"}
        </Button>
      )}
    </div>
  );
}
