import type { AssignedTasksCursor } from "@fesmu/contract/tasks/service/task_service_pb";
import { useCallback, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useUserProvider } from "@/features/provider/user.provider";
import { taskCallOptions, taskClient } from "@/features/tasks/api";
import { ROUTE } from "@/shared/config/path";
import { Input } from "@/shared/ui/input";
import { Button } from "@/shared/ui/button";
import { dictionaryPage } from "./dictionary-shared";
import { readDate, readTaskFilters } from "./read-task-filters";
import { TaskFilters } from "./task-filters";
import { TaskList } from "./task-list";

const groups = [
  ["open", "Все"], ["new", "Новые"], ["working", "Выполняются"],
  ["waiting", "Ожидают ответа"], ["returned", "Возвращены"], ["review", "Ожидают проверки"],
];

export default function AssignedTasksPage() {
  const [params, setParams] = useSearchParams();
  const userUuid = useUserProvider((state) => state.user?.uuid);
  const query = params.toString();
  const [counts, setCounts] = useState<Record<string, number>>();
  const group = groups.find(([code]) => code === params.get("group"))?.[0] ?? "open";
  function withParam(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    return next;
  }
  const loadTasks = useCallback(
    async (after: AssignedTasksCursor | undefined, signal: AbortSignal) => {
      const current = new URLSearchParams(query);
      const data = await taskClient.listAssignedTasks({
        pageSize: 20, after, ...readTaskFilters(query), workGroup: group,
        dueBefore: readDate(current, "due", true), overdueOnly: current.has("late"),
      }, { ...taskCallOptions, signal });
      if (!after && !signal.aborted) setCounts(data.groupCounts);
      return data;
    },
    [query, group],
  );

  return (
    <div className={dictionaryPage + " space-y-5"}>
      <h1 className="h1">В работе</h1>
      <nav aria-label="Назначенные заявки" className="flex flex-wrap gap-2">
        {groups.map(([code, title]) => (
          <Button key={code} asChild variant={group === code ? "default" : "outline"} className="min-h-11">
            <Link aria-current={group === code ? "page" : undefined} to={{ search: withParam("group", code).toString() }}>
              {title} {counts && <span className="tabular-nums">{counts[code] ?? 0}</span>}
            </Link>
          </Button>
        ))}
      </nav>
      <div className="flex flex-wrap items-end gap-3">
        <label className="grid min-w-0 gap-1 text-sm">Срок до включительно
          <Input type="date" value={params.get("due") ?? ""} onChange={event => setParams(withParam("due", event.target.value))} />
        </label>
        <Button variant={params.has("late") ? "default" : "outline"} aria-pressed={params.has("late")}
          onClick={() => setParams(withParam("late", params.has("late") ? "" : "1"))}>Только просроченные</Button>
        <Button variant="ghost" onClick={() => setParams({})}>Сбросить всё</Button>
      </div>
      <details>
        <summary className="cursor-pointer py-2 font-medium">Услуга, статус, приоритет и дата подачи</summary>
        <TaskFilters />
      </details>
      <TaskList key={JSON.stringify([userUuid, query])} loadTasks={loadTasks} taskPath={ROUTE.ASSIGNED_TASK}
        search={query} emptyMessage={query ? "В этой группе нет заявок по выбранным фильтрам." : "Вам пока не назначены заявки."} />
    </div>
  );
}
