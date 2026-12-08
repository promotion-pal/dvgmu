import type { CallOptions } from "@connectrpc/connect";
import type { QueueTaskHistoryEvent } from "@fesmu/contract/tasks/service/task_service_pb";
import { useCallback } from "react";
import { taskClient } from "@/features/tasks/api";
import { CommonError } from "@/shared/components/state";
import { dictionaryCard } from "./dictionary-shared";
import { historyLabels } from "./task-history-labels";
import { TaskTime } from "./task-time";
import { useTaskRequest } from "./use-task-request";

export function QueueTaskHistory({ queueCode, uuid, priorityNames }: { queueCode: string; uuid: string; priorityNames: Map<bigint, string> }) {
  const load = useCallback(async (uuid: string, options: CallOptions) => {
    const events: QueueTaskHistoryEvent[] = [];
    let afterId = 0n;
    do {
      const page = await taskClient.getQueueTaskHistory({ queueCode, uuid, afterId }, options);
      events.push(...page.events);
      afterId = page.nextAfterId;
    } while (afterId !== 0n);
    return events;
  }, [queueCode]);
  const { state, retry } = useTaskRequest(load, uuid);

  return (
    <section aria-label="История рабочей очереди" className={`${dictionaryCard} space-y-3`}>
      <h2 className="text-lg font-semibold">История рабочей очереди</h2>
      {state.status === "loading" && <p role="status" className="text-sm text-muted-foreground">Загружаем историю…</p>}
      {(state.status === "error" || state.status === "missing") && <CommonError title="Не удалось загрузить историю очереди" onRetry={retry} />}
      {state.status === "ready" && (
        state.data.length ? (
          <ol className="space-y-3 border-s pl-4">
            {state.data.map((event) => (
              <li key={String(event.id)} className="space-y-1 text-sm wrap-anywhere">
                <p className="font-medium">{historyLabels.get(event.kind) ?? event.kind}</p>
                <p className="text-muted-foreground"><TaskTime value={event.createdAt} /></p>
                {event.actorUuid && <p>Автор действия · {event.actorFullName || "Имя недоступно"}</p>}
                {event.previousAssigneeUuid && <p>Прежний исполнитель · {event.previousAssigneeFullName || "Имя недоступно"}</p>}
                {event.assigneeUuid && <p>{event.previousAssigneeUuid ? "Новый исполнитель" : "Исполнитель"} · {event.assigneeFullName || "Имя недоступно"}</p>}
                {(event.fromQueueCode || event.toQueueCode) && (
                  <p>Очередь · {[event.fromQueueCode, event.toQueueCode].filter(Boolean).join(" → ")}</p>
                )}
                {event.kind === "priority_changed" && <p>Приоритет · {priorityName(priorityNames, event.previousPriorityId)} → {priorityName(priorityNames, event.priorityId)}</p>}
                {event.kind === "deadline_changed" && <p>Срок · <TaskTime value={event.previousDueAt} /> → <TaskTime value={event.dueAt} /></p>}
                {event.reason && <p className="whitespace-pre-wrap">Причина · {event.reason}</p>}
              </li>
            ))}
          </ol>
        ) : <p className="text-sm text-muted-foreground">Событий пока нет.</p>
      )}
    </section>
  );
}


function priorityName(names: Map<bigint, string>, id?: bigint) {
  return id === undefined ? "—" : names.get(id) ?? String(id);
}
