import type { MyTasksCursor } from "@fesmu/contract/tasks/service/task_service_pb";
import { useCallback } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useUserProvider } from "@/features/provider/user.provider";
import { taskCallOptions, taskClient } from "@/features/tasks/api";
import { ROUTE } from "@/shared/config/path";
import { Button } from "@/shared/ui/button";
import { readTaskFilters } from "./read-task-filters";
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
    <div className="w-full max-w-[1400px] min-w-0 space-y-5 px-3.5 pt-[17px] pb-8 min-[851px]:px-6 min-[851px]:pt-[23px] min-[851px]:pb-11">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h1 className="text-[clamp(1.6rem,3vw,1.875rem)] leading-tight font-semibold tracking-[-0.035em]">
          Мои заявки
        </h1>
        <Button asChild variant="outline">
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
