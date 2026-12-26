import type { MyTasksCursor } from "@fesmu/contract/tasks/service/task_service_pb";
import { PlusIcon } from "lucide-react";
import { Input } from "@/shared/ui/input";
import { useTaskAccess } from "@/features/tasks/task-access";
import { useCallback } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useUserProvider } from "@/features/provider/user.provider";
import { taskCallOptions, taskClient } from "@/features/tasks/api";
import { ROUTE } from "@/shared/config/path";
import { Button } from "@/shared/ui/button";
import { readTaskFilters } from "./read-task-filters";
import { dictionaryPage, selectClass } from "./dictionary-shared";
import { TaskFilters } from "./task-filters";
import { TaskList } from "./task-list";

export default function MyTasksPage() {
  const [params, setParams] = useSearchParams();
  const rights = useTaskAccess()?.rights;
  const completed = params.get("tab") === "completed";
  const search = params.get("q") || "";
  const latestFirst = params.get("sort") === "latest";
  function withParam(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    return next;
  }
  const applicantId = useUserProvider((state) => state.user?.uuid);
  const query = params.toString();

  const loadTasks = useCallback(
    (after: MyTasksCursor | undefined, signal: AbortSignal) =>
      taskClient.listMyTasks({ pageSize: 20, after, completed, search, latestFirst, ...readTaskFilters(query) }, { ...taskCallOptions, signal }),
    [query, completed, search, latestFirst],
  );

  return (
    <div className={`${dictionaryPage} space-y-5`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h1 className="h1">
          Мои заявки
        </h1>
        <Button asChild size="lg" className="min-h-12">
          <Link to={ROUTE.TASKS}><PlusIcon />Подать заявку</Link>
        </Button>
      </div>
      <nav aria-label="Мои заявки" className="flex flex-wrap gap-2 border-b">
        {[
          { value: "", label: "Активные", count: rights?.activeCount },
          { value: "completed", label: "Завершённые", count: rights?.completedCount },
        ].map(({ value, label, count }) => (
          <Link key={value} to={{ search: withParam("tab", value).toString() }}
            aria-current={completed === !!value ? "page" : undefined}
            className="inline-flex min-h-11 items-center gap-2 border-b-2 border-transparent px-2 text-sm font-medium text-muted-foreground hover:text-foreground aria-[current=page]:border-primary aria-[current=page]:text-foreground">
            {label} {count !== undefined && <span className="rounded-full bg-muted px-2 leading-5 tabular-nums">{count}</span>}
          </Link>
        ))}
      </nav>
      <form className="flex flex-wrap items-center gap-2" onSubmit={event => {
        event.preventDefault();
        setParams(withParam("q", String(new FormData(event.currentTarget).get("q") || "").trim()));
      }}>
        <Input key={search} type="search" name="q" maxLength={200} defaultValue={search} className="min-w-0 flex-[1_1_15rem]"
          aria-label="Название или номер заявки" placeholder="Название или номер заявки" />
        <Button type="submit" variant="outline">Найти</Button>
        {search && <Button variant="ghost" type="button" onClick={() => setParams(withParam("q", ""))}>Очистить</Button>}
        {!completed && <select aria-label="Сортировка" className={selectClass + " max-w-full sm:w-auto"} value={latestFirst ? "latest" : ""}
          onChange={event => setParams(withParam("sort", event.target.value))}>
          <option value="">Сначала требующие внимания</option>
          <option value="latest">По последнему изменению</option>
        </select>}
      </form>
      <details>
        <summary className="cursor-pointer py-2 font-medium">Фильтры</summary>
        <TaskFilters />
      </details>
      <TaskList
        key={JSON.stringify([applicantId, query])}
        loadTasks={loadTasks}
        taskPath={ROUTE.MY_TASK}
        search={query}
        groupAttention={!completed && !latestFirst}
        emptyMessage={search || ["serviceId", "statusId", "priorityId", "createdFrom", "createdTo"].some(k => params.has(k))
          ? "По этим фильтрам заявки не найдены." : completed ? "Завершённых заявок пока нет." : "Активных заявок нет. Вы можете подать новую заявку."}
      />
    </div>
  );
}
