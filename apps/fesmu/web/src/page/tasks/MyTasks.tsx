import type { MyTasksCursor } from "@fesmu/contract/tasks/service/task_service_pb";
import { useCallback } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useUserProvider } from "@/features/provider/user.provider";
import { taskCallOptions, taskClient } from "@/features/tasks/api";
import { ROUTE } from "@/shared/config/path";
import { Button } from "@/shared/ui/button";
import { readTaskFilters } from "./read-task-filters";
import { dictionaryPage } from "./dictionary-shared";
import { TaskFilters } from "./task-filters";
import { TaskList } from "./task-list";

export default function MyTasksPage() {
  const [params] = useSearchParams();
  const applicantId = useUserProvider((state) => state.user?.uuid);
  const query = params.toString();

  const loadTasks = useCallback(
    (after: MyTasksCursor | undefined, signal: AbortSignal) =>
      taskClient.listMyTasks({ pageSize: 20, after, ...readTaskFilters(query) }, { ...taskCallOptions, signal }),
    [query],
  );

  return (
    <div className={`${dictionaryPage} space-y-5`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h1 className="h1">
          Мои заявки
        </h1>
        <Button asChild>
          <Link to={ROUTE.TASKS}>Каталог услуг</Link>
        </Button>
      </div>
      <TaskFilters />
      <TaskList
        key={JSON.stringify([applicantId, query])}
        loadTasks={loadTasks}
        taskPath={ROUTE.MY_TASK}
        search={query}
        emptyMessage={query ? "По этим фильтрам заявки не найдены." : "У вас пока нет заявок."}
      />
    </div>
  );
}
