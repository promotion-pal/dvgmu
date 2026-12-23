import { Code, ConnectError } from "@connectrpc/connect";
import type { MyTaskListItem } from "@fesmu/contract/tasks/service/task_service_pb";
import { useEffect, useState } from "react";
import { generatePath, Link } from "react-router-dom";
import { CommonError } from "@/shared/components/state";
import { StatusBadge } from "./status-badge";
import { Button } from "@/shared/ui/button";
import { TaskTime } from "./task-time";
import { formatResponseTime, slaStateLabel } from "./task-sla";

type TaskSummary = Pick<MyTaskListItem, "uuid" | "number" | "title" | "serviceName" | "statusName" | "statusColor" | "priorityName" | "createdAt" | "sla"> & { assignmentOnly?: boolean; assigneeUuid?: string; assigneeFullName?: string };

type ListState<Cursor> = {
  status: "loading" | "ready" | "error" | "denied";
  tasks: TaskSummary[];
  nextCursor?: Cursor;
};

export function TaskList<Cursor>({ loadTasks, taskPath, search, emptyMessage, onDenied, showAssignee }: {
  loadTasks: (after: Cursor | undefined, signal: AbortSignal) => Promise<{ tasks: TaskSummary[]; nextCursor?: Cursor }>;
  taskPath: string;
  search: string;
  emptyMessage: string;
  onDenied?: () => void;
  showAssignee?: boolean;
}) {
  const [state, setState] = useState<ListState<Cursor>>({ status: "loading", tasks: [] });
  const [page, setPage] = useState<{ after?: Cursor }>({});

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    loadTasks(page.after, signal).then(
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

  function load(after?: Cursor) {
    setState((previous) => ({ ...previous, status: "loading" }));
    setPage({ after });
  }

  if (state.status === "denied") {
    return <p role="alert" className="text-sm text-destructive">У вас больше нет доступа к этой очереди.</p>;
  }

  if (!state.tasks.length) {
    if (state.status === "loading") {
      return <p role="status" className="text-sm text-muted-foreground">Загружаем заявки…</p>;
    }
    if (state.status === "error") {
      return <CommonError title="Не удалось загрузить заявки" onRetry={() => load()} />;
    }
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
        {state.tasks.map((task) => (
          <li key={task.uuid} className="portal-action-card grid min-w-0 gap-3 rounded-2xl border bg-card p-4 wrap-anywhere transition-colors @min-[45rem]/page:grid-cols-[minmax(0,1fr)_minmax(0,18rem)]">
            <div className="min-w-0 space-y-1">
              <p className="text-sm text-muted-foreground tabular-nums">Заявка № {task.number}</p>
              <Link
                to={{ pathname: generatePath(taskPath, { uuid: task.uuid }), search }}
                className="inline-flex min-h-11 max-w-full items-center wrap-anywhere text-lg font-semibold text-brand underline-offset-4 hover:underline"
              >
                {task.title}
              </Link>
              <p className="wrap-anywhere text-sm text-muted-foreground">Услуга · {task.serviceName}</p>
            </div>
            <div className="grid min-w-0 content-start gap-1 text-sm tabular-nums">
              {!task.assignmentOnly && (
                <>
                  <div className="flex flex-wrap items-center gap-2"><span className="text-muted-foreground">Статус</span><StatusBadge name={task.statusName} color={task.statusColor} /></div>
                  <p className="wrap-anywhere text-muted-foreground">Приоритет · {task.priorityName}</p>
                  {showAssignee && <p className="wrap-anywhere text-muted-foreground">Исполнитель · {task.assigneeFullName || (task.assigneeUuid ? "Имя недоступно" : "Не назначен")}</p>}
                </>
              )}
              <p className="text-muted-foreground">Подана · <TaskTime value={task.createdAt} /></p>
              {task.sla && (
                <>
                  <p className="text-muted-foreground">
                    {slaStateLabel(task.sla.state)}
                    {task.sla.dueAt && <> · <TaskTime value={task.sla.dueAt} /></>}
                  </p>
                  {(task.sla.firstResponseAt || task.sla.firstResponseSeconds !== undefined) && (
                    <p className="text-muted-foreground">
                      Первый отклик · <TaskTime value={task.sla.firstResponseAt} />
                      {task.sla.firstResponseSeconds !== undefined && ` · ${formatResponseTime(task.sla.firstResponseSeconds)}`}
                    </p>
                  )}
                </>
              )}
            </div>
          </li>
        ))}
      </ul>
      {state.status === "error" && (
        <p role="alert" className="text-sm text-destructive">Не удалось загрузить следующую страницу.</p>
      )}
      {state.nextCursor && (
        <Button
          variant="outline"
          disabled={state.status === "loading"}
          onClick={() => load(state.nextCursor)}
        >
          {state.status === "loading" ? "Загружаем…" : state.status === "error" ? "Повторить" : "Показать ещё"}
        </Button>
      )}
    </div>
  );
}
