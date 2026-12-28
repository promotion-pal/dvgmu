import { useLayoutEffect, useRef, useState } from "react";
import { useTaskAccess } from "@/features/tasks/task-access";
import { RegistryRows } from "./RegistryRows";
import { QuickAssignment } from "./QuickAssignment";
import { TaskWorkspace } from "@fesmu/contract/tasks/service/task_service_pb";
import { TaskSlaState } from "@fesmu/contract/tasks/entity/task_pb";
import { generatePath, Link, useSearchParams } from "react-router-dom";
import type { CallOptions } from "@connectrpc/connect";
import { listMyQueues, taskClient } from "@/features/tasks/api";
import { CommonError } from "@/shared/components/state";
import { ROUTE } from "@/shared/config/path";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { dictionaryPage, dictionaryCard, selectClass } from "./dictionary-shared";
import { clearSearchDefaults, readDate, readId, readTaskFilters } from "./read-task-filters";
import { TaskFilters } from "./task-filters";
import { TaskTime } from "./task-time";
import { useTaskRequest } from "./use-task-request";

const pageSize = 25;
const loadQueues = (_: string, options: CallOptions) => listMyQueues(options.signal!);
function loadPage(query: string, options: CallOptions) {
  const params = new URLSearchParams(query);
  return taskClient.listTaskWorkspace({
    workspace: TaskWorkspace.DISPATCH, ...readTaskFilters(query),
    queueCode: params.get("queue") ?? "", directionId: readId(params, "directionId"),
    search: params.get("q") ?? "", dueBefore: readDate(params, "due", true),
    overdueOnly: params.has("late"), pageSize, offset: (pageNumber(params) - 1) * pageSize,
  }, options);
}

function pageNumber(params: URLSearchParams) {
  const page = Number(params.get("page"));
  return Number.isInteger(page) && page > 0 && page < 10000000 ? page : 1;
}

export function WorkspaceList({ registry = false }: { registry?: boolean }) {
  const [params, setParams] = useSearchParams();
  const queues = useTaskRequest(loadQueues, "");
  const page = pageNumber(params);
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
      <h1 className="h1">{registry ? "Все заявки" : "Распределение заявок"}</h1>
      <form className="flex flex-wrap gap-2" onReset={event => {
        clearSearchDefaults(event.currentTarget);
        setParams({});
      }} onSubmit={event => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const next = new URLSearchParams(params);
        next.delete("page");
        for (const key of ["q", "assignee"]) {
          const value = String(form.get(key) ?? "").trim();
          if (value) next.set(key, value);
          else next.delete(key);
        }
        setParams(next);
      }}>
        <Input type="search" key={params.get("q")} name="q" maxLength={200} defaultValue={params.get("q") ?? ""}
          className="min-w-0 flex-[1_1_18rem]" placeholder="Номер, название или заявитель" aria-label="Поиск заявок" />
        {registry && <Input type="search" key={"assignee-" + params.get("assignee")} name="assignee" maxLength={200}
          className="min-w-0 flex-[1_1_12rem]" defaultValue={params.get("assignee") ?? ""} placeholder="ФИО исполнителя" aria-label="Исполнитель" />}
        <Button type="submit">Найти</Button>
        <Button type="reset" variant="outline">Сбросить всё</Button>
      </form>
      <div className="grid items-end gap-3 @min-[42rem]/page:grid-cols-3">
        <label className="grid min-w-0 gap-1 text-sm">Очередь
          <select className={selectClass} value={params.get("queue") ?? ""} onChange={event => update("queue", event.target.value)}>
            <option value="">Все очереди</option>
            {queues.state.status === "ready" && queues.state.data.map(q => <option value={q.code} key={q.code}>{q.name}</option>)}
          </select>
        </label>
        <label className="grid min-w-0 gap-1 text-sm">Срок до включительно
          <Input type="date" value={params.get("due") ?? ""} onChange={event => update("due", event.target.value)} />
        </label>
        <Button variant={params.has("late") ? "default" : "outline"} aria-pressed={params.has("late")}
          onClick={() => update("late", params.has("late") ? "" : "1")}>Только просроченные</Button>
      </div>
      {queues.state.status === "error" && <CommonError title="Не удалось загрузить список очередей" onRetry={queues.retry} />}
      <details>
        <summary className="cursor-pointer py-2 font-medium">Дополнительные фильтры</summary>
        <TaskFilters workspace registry={registry} />
      </details>
      {registry
        ? <RegistryRows key={query} query={query} page={page} update={update} />
        : <WorkspaceRows key={query} query={query} page={page} change={n => update("page", String(n))} />}
    </div>
  );
}

function WorkspaceRows({ query, page, change }: { query: string; page: number; change: (n: number) => void }) {
  const access = useTaskAccess();
  const [selected, setSelected] = useState<number>();
  const { state, retry } = useTaskRequest(loadPage, query);
  const scroll = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (state.status !== "ready" || scroll.current === null) return;
    window.scrollTo(0, scroll.current);
    scroll.current = null;
  }, [state]);
  if (state.status === "loading") return <p role="status">Загружаем заявки…</p>;
  if (state.status !== "ready") return <CommonError title="Не удалось загрузить заявки" onRetry={retry} />;
  const { rows, total, highestPriority, overdue } = state.data;
  return (
    <>
      <dl className="grid grid-cols-3 gap-2">
        {[["Всего", total], ["Высший приоритет", highestPriority], ["Просрочено", overdue]].map(([label, count]) => (
          <div className="min-w-0 rounded-xl bg-muted p-3" key={label}>
            <dt className="text-sm text-muted-foreground wrap-anywhere">{label}</dt>
            <dd className="text-2xl font-semibold tabular-nums">{count}</dd>
          </div>
        ))}
      </dl>
      {!rows.length && <p role="status">{query ? "Заявок не найдено. Попробуйте сбросить фильтры." : "Все доступные заявки распределены."}</p>}
      <ul className="grid gap-3">
        {rows.map(({ task, queueCode, queueName, applicant }, index) => task && (
          <li key={task.uuid} className={dictionaryCard + " grid items-center gap-3 wrap-anywhere @min-[48rem]/page:grid-cols-[2fr_1fr_1fr_auto]"}>
            <div>
              <p className="font-semibold">{task.title}</p>
              <p className="text-sm text-muted-foreground">№ {task.number}{applicant && " · " + applicant}</p>
            </div>
            <div>{queueName}<p className="text-sm text-muted-foreground">{task.priorityName}</p></div>
            <div className="text-sm">
              {task.sla?.state === TaskSlaState.OVERDUE && <p className="font-semibold text-destructive">Просрочена</p>}
              {task.sla?.dueAt ? "До " : "Подана "}<TaskTime value={task.sla?.dueAt ?? task.createdAt} />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" asChild><Link to={{ pathname: generatePath(ROUTE.QUEUE_TASK, { uuid: task.uuid }),
                search: new URLSearchParams({ queue: queueCode, dispatch: query }).toString() }}>Открыть</Link></Button>
              <Button onClick={() => setSelected(index)}>Назначить</Button>
            </div>
          </li>
        ))}
      </ul>
      {selected !== undefined && rows[selected] && (
        <QuickAssignment key={rows[selected].task?.uuid} row={rows[selected]} close={() => setSelected(undefined)}
          refresh={next => {
            scroll.current = window.scrollY;
            setSelected(next && total > 1 ? Math.min(selected, total - 2) : undefined);
            access?.retry();
            if (page > 1 && rows.length === 1) change(page - 1);
            else retry();
          }} />
      )}
      {(total > pageSize || page > 1) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button variant="outline" disabled={page === 1} onClick={() => change(page - 1)}>Назад</Button>
          <span>Страница {page}</span>
          <Button variant="outline" disabled={page * pageSize >= total} onClick={() => change(page + 1)}>Далее</Button>
        </div>
      )}
    </>
  );
}
