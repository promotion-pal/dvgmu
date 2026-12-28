import type { CallOptions } from "@connectrpc/connect";
import { TaskWorkspace } from "@fesmu/contract/tasks/service/task_service_pb";
import { Link, Navigate, generatePath, useSearchParams } from "react-router-dom";
import { useTaskAccess } from "@/features/tasks/task-access";
import { taskClient } from "@/features/tasks/api";
import { CommonError } from "@/shared/components/state";
import { ROUTE } from "@/shared/config/path";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { dictionaryPage, dictionaryCard } from "./dictionary-shared";
import { clearSearchDefaults, readId, readTaskFilters } from "./read-task-filters";
import { StatusBadge } from "./status-badge";
import { TaskFilters } from "./task-filters";
import { TaskTime } from "./task-time";
import { useTaskRequest } from "./use-task-request";

const actions: Record<string, string> = {
  completed: "Завершил обработку", result_submitted: "Подготовил результат",
  stage_advanced: "Передал на следующий этап", transferred: "Передал в другую очередь",
  reassigned: "Заменил исполнителя", result_accepted: "Принял результат", result_returned: "Вернул на доработку",
};
const groups = [["", "Все"], ["done", "Выполненные"], ["sent", "Переданные"], ["review", "Решения по результату"]];
const pageSize = 25;
function pageOf(params: URLSearchParams) {
  const page = Number(params.get("page"));
  return Number.isInteger(page) && page > 0 && page < 10000000 ? page : 1;
}
function loadArchive(query: string, options: CallOptions) {
  const params = new URLSearchParams(query);
  return taskClient.listTaskWorkspace({
    workspace: TaskWorkspace.ARCHIVE, ...readTaskFilters(query),
    directionId: readId(params, "directionId"), participation: params.get("action") ?? "",
    search: params.get("q") ?? "", pageSize, offset: (pageOf(params) - 1) * pageSize,
  }, options);
}

export function TaskArchive() {
  const access = useTaskAccess();
  const [params, setParams] = useSearchParams();
  if (access?.rights && !access.rights.canExecute && !access.rights.canViewQueues) return <Navigate to={ROUTE.MY_TASKS} replace />;
  if (!access?.rights) return null;
  const query = params.toString();
  function update(key: string, value: string) {
    const next = new URLSearchParams(params);
    next.delete("page");
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next);
  }
  return (
    <div className={dictionaryPage + " space-y-4"}>
      <h1 className="h1">Архив моей работы</h1>
      <p className="text-sm text-muted-foreground">По каждой заявке показано ваше последнее действие. Если доступ закрыт, видны только действие и дата.</p>
      <div className="flex flex-wrap gap-2">
        {groups.map(([key, title]) => (
          <Button key={key} className="min-h-11" variant={(params.get("action") ?? "") === key ? "default" : "outline"}
            onClick={() => update("action", key)}>{title}</Button>
        ))}
      </div>
      <form className="flex flex-wrap gap-2" onReset={event => {
        clearSearchDefaults(event.currentTarget);
        setParams({});
      }} onSubmit={event => {
        event.preventDefault();
        update("q", String(new FormData(event.currentTarget).get("q") ?? "").trim());
      }}>
        <Input type="search" key={params.get("q")} className="min-w-0 flex-[1_1_16rem]" name="q" maxLength={200}
          aria-label="Поиск по архиву" placeholder="Номер, название или заявитель" defaultValue={params.get("q") ?? ""} />
        <Button type="submit">Найти</Button>
        <Button type="reset" variant="outline">Сбросить всё</Button>
      </form>
      <details>
        <summary className="cursor-pointer py-2 font-medium">Период работы и фильтры</summary>
        <TaskFilters workspace archive />
      </details>
      <ArchiveRows key={query} query={query} page={pageOf(params)} change={page => update("page", String(page))} />
    </div>
  );
}

export function ArchiveRows({ query, page, change }: { query: string; page: number; change: (page: number) => void }) {
  const { state, retry } = useTaskRequest(loadArchive, query);
  if (state.status === "loading") return <p role="status">Загружаем архив…</p>;
  if (state.status !== "ready") return <CommonError title="Не удалось загрузить архив" onRetry={retry} />;
  const { rows, total } = state.data;
  return (
    <>
      {!rows.length && <p role="status">{query ? "Совпадений нет. Измените условия поиска." : "Обработанных заявок пока нет."}</p>}
      <ul className="grid gap-3">
        {rows.map(({ task, queueCode, myAction, actedAt, assignedToMe, applicant, resultExcerpt }, index) => !task ? (
          <li key={index} className={dictionaryCard + " grid gap-1 text-sm"}>
            <p className="font-medium">{actions[myAction]}</p>
            <TaskTime value={actedAt} />
            <p className="text-muted-foreground">Доступ к заявке закрыт</p>
          </li>
        ) : (
          <li key={task.uuid} className={dictionaryCard + " grid gap-3 wrap-anywhere @min-[44rem]/page:grid-cols-[2fr_1fr_1fr]"}>
            <div className="space-y-1">
              <Link className="font-semibold text-brand hover:underline" to={{
                pathname: generatePath(assignedToMe ? ROUTE.ASSIGNED_TASK : ROUTE.QUEUE_TASK, { uuid: task.uuid }),
                search: new URLSearchParams(assignedToMe ? { archive: query } : { archive: query, queue: queueCode }).toString(),
              }}>{task.title}</Link>
              <p className="text-sm text-muted-foreground">№ {task.number}{applicant && " · " + applicant}</p>
              {resultExcerpt && <p className="line-clamp-3 text-sm">{resultExcerpt}</p>}
            </div>
            <div className="text-sm">
              <p className="font-medium">{actions[myAction]}</p>
              <TaskTime value={actedAt} />
            </div>
            <div><StatusBadge name={task.statusName} color={task.statusColor} /></div>
          </li>
        ))}
      </ul>
      {(total > pageSize || page > 1) && <div className="flex flex-wrap items-center justify-between gap-2">
        <Button variant="outline" disabled={page === 1} onClick={() => change(page - 1)}>Назад</Button>
        <span>Страница {page}</span>
        <Button variant="outline" disabled={page * pageSize >= total} onClick={() => change(page + 1)}>Далее</Button>
      </div>}
    </>
  );
}
