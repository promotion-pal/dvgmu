import type { AssignedTasksCursor } from "@fesmu/contract/tasks/service/task_service_pb";
import { useCallback } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useUserProvider } from "@/features/provider/user.provider";
import { taskCallOptions, taskClient } from "@/features/tasks/api";
import { ROUTE } from "@/shared/config/path";
import { Button } from "@/shared/ui/button";
import { dictionaryPage } from "./dictionary-shared";
import { readTaskFilters } from "./read-task-filters";
import { TaskFilters } from "./task-filters";
import { TaskList } from "./task-list";

export default function AssignedTasksPage() {
  const [params] = useSearchParams();
  const userUuid = useUserProvider((state) => state.user?.uuid);
  const query = params.toString();
  const loadTasks = useCallback(
    (after: AssignedTasksCursor | undefined, signal: AbortSignal) =>
      taskClient.listAssignedTasks({ pageSize: 20, after, ...readTaskFilters(query) }, { ...taskCallOptions, signal }),
    [query],
  );

  return (
    <div className={`${dictionaryPage} space-y-5`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h1 className="text-[clamp(1.6rem,3vw,1.875rem)] leading-tight font-semibold tracking-[-0.035em]">
          Назначено мне
        </h1>
        <Button asChild variant="outline"><Link to={ROUTE.TASK_REVIEW}>Проверить результат по UUID</Link></Button>
      </div>
      <TaskFilters />
      <TaskList
        key={JSON.stringify([userUuid, query])}
        loadTasks={loadTasks}
        taskPath={ROUTE.ASSIGNED_TASK}
        search={query}
        emptyMessage={query ? "По этим фильтрам заявки не найдены." : "Вам пока не назначены заявки."}
      />
    </div>
  );
}
