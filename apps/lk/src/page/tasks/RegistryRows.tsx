import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import type { CallOptions } from "@connectrpc/connect";
import { timestampDate, type Timestamp } from "@bufbuild/protobuf/wkt";
import { TaskWorkspace, type TaskWorkspaceRow } from "@fesmu/contract/tasks/service/task_service_pb";
import { TaskSlaState } from "@fesmu/contract/tasks/entity/task_pb";
import type { UserEmployeeDepartment } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { toast } from "sonner";
import { useUserProvider } from "@/widgets/session";
import { useTaskAccess } from "@/features/tasks/task-access";
import { taskClient } from "@/features/tasks/api";
import { CommonError } from "@/shared/components/state";
import { DEPARTMENT_LABEL } from "@/shared/config/departments";
import { ROUTE } from "@/shared/config/path";
import { Button } from "@/shared/ui/button";
import { Table, TableHeader, TableHead, TableBody, TableRow, TableCell } from "@/shared/ui/table";
import { readDate, readDepartment, readId, readTaskFilters } from "./read-task-filters";
import { StatusBadge } from "./status-badge";
import { useTaskRequest } from "./use-task-request";

const pageSize = 25;
function fetchRows(query: string, options: CallOptions, exportOffset?: number) {
  const params = new URLSearchParams(query);
  const page = Number(params.get("page"));
  return taskClient.listTaskWorkspace({
    workspace: TaskWorkspace.REGISTRY, ...readTaskFilters(query),
    queueCode: params.get("queue") ?? "", directionId: readId(params, "directionId"),
    search: params.get("q") ?? "", dueBefore: readDate(params, "due", true),
    assignee: params.get("assignee") ?? "", state: params.get("state") ?? "",
    applicantDepartment: readDepartment(params, "applicantDepartment"),
    assigneeDepartment: readDepartment(params, "assigneeDepartment"),
    overdueOnly: params.has("late"), exportRows: exportOffset !== undefined,
    pageSize: exportOffset === undefined ? pageSize : 100,
    offset: exportOffset ?? (Number.isInteger(page) && page > 0 && page < 10000000 ? (page - 1) * pageSize : 0),
  }, options);
}
const date = (value?: Timestamp) => value ? timestampDate(value).toLocaleString("ru-RU") : "";
const department = (code: number) => DEPARTMENT_LABEL[code as UserEmployeeDepartment] ?? "";
const columns: [string, string, (row: TaskWorkspaceRow) => string | undefined][] = [
  ["number", "Номер", r => r.task?.number],
  ["title", "Название", r => r.task?.title],
  ["service", "Услуга", r => r.task?.serviceName],
  ["applicant", "Заявитель", r => r.applicant],
  ["applicantDepartment", "Подразделение заявителя", r => department(r.applicantDepartment)],
  ["department", "Подразделения исполнителя", r => r.assigneeDepartments.map(department).join(", ")],
  ["queue", "Очередь", r => r.queueName],
  ["assignee", "Исполнитель", r => r.task?.assigneeFullName || (r.task?.assigneeUuid ? "Имя недоступно" : "Не назначен")],
  ["stage", "Этап", r => r.stage],
  ["status", "Статус", r => r.task?.statusName],
  ["priority", "Приоритет", r => r.task?.priorityName],
  ["created", "Дата подачи", r => date(r.task?.createdAt)],
  ["due", "Срок", r => date(r.task?.sla?.dueAt)],
  ["completed", "Завершение", r => date(r.completedAt)],
  ["late", "Просрочка", r => [TaskSlaState.OVERDUE, TaskSlaState.COMPLETED_LATE].includes(r.task?.sla?.state ?? 0) ? "Да" : "Нет"],
];
const defaults = ["number", "title", "queue", "assignee", "status", "due"];
function readColumns(key: string) {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) || "null");
    if (Array.isArray(saved) && saved.includes("number")) return columns.map(([id]) => id).filter(id => saved.includes(id));
  } catch { /* Storage is optional. */ }
  return defaults;
}

export function RegistryRows({ query, page, update }: {
  query: string; page: number; update: (key: string, value: string) => void;
}) {
  const access = useTaskAccess();
  const user = useUserProvider(s => s.user?.uuid);
  const key = "fesmu:tasks:registry:columns:" + user;
  const [selected, setSelected] = useState(() => readColumns(key));
  const [busy, setBusy] = useState(false);
  const current = useRef<AbortController | null>(null);
  useEffect(() => () => current.current?.abort(), []);
  const { state, retry } = useTaskRequest(fetchRows, query);
  const visible = columns.filter(([id]) => selected.includes(id));
  const params = new URLSearchParams(query);
  function save(list: string[]) {
    setSelected(list);
    try { localStorage.setItem(key, JSON.stringify(list)); } catch { /* Current page only. */ }
  }
  async function download() {
    if (current.current) return;
    const controller = new AbortController();
    current.current = controller;
    setBusy(true);
    try {

      const data = [visible.map(([, title]) => title)];
      const ids = new Set<string>();
      let total: number | undefined;
      do {
        const result = await fetchRows(query, { signal: controller.signal }, ids.size);
        if (total !== undefined && result.total !== total) throw new Error("registry changed");
        total = result.total;
        if (total && !result.rows.length) throw new Error("missing rows");
        for (const row of result.rows) {
          if (!row.task || ids.has(row.task.uuid)) throw new Error("registry changed");
          ids.add(row.task.uuid);
          data.push(visible.map(([, , get]) => get(row) || ""));
        }
      } while (ids.size < total);
      if (controller.signal.aborted) return;
      if (!ids.size) { toast.info("Нет записей, разрешённых для выгрузки."); return; }
      const csv = data.map(row => row.map(value => {
        const cell = String(value ?? "");
        const safe = /^[=+@\-\t\r]/.test(cell.trimStart()) ? "'" + cell : cell;
        return '"' + safe.replaceAll('"', '""') + '"';
      }).join(";")).join("\r\n");
      const url = URL.createObjectURL(new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = "Заявки.csv";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast.success("Выгружено заявок: " + ids.size);
    } catch {
      if (!controller.signal.aborted) toast.error("Не удалось выгрузить реестр. Обновите список и повторите попытку.");
    } finally {
      current.current = null;
      setBusy(false);
    }
  }
  if (state.status === "loading") return <p role="status">Загружаем реестр…</p>;
  if (state.status !== "ready") return <CommonError title="Не удалось загрузить реестр" onRetry={retry} />;
  const { total, rows, inProgress, unassigned, overdue, completed } = state.data;
  const stats = [["Всего", total], ["В работе", inProgress], ["Просрочено", overdue], ["Завершено", completed], ["Без исполнителя", unassigned]];
  return (
    <>
      <dl className="grid grid-cols-2 gap-2 @min-[42rem]/page:grid-cols-5">
        {stats.map(([label, count]) => (
          <div className="min-w-0 rounded-xl bg-muted p-3" key={label}>
            <dt className="text-sm text-muted-foreground wrap-anywhere">{label}</dt>
            <dd className="text-2xl font-semibold tabular-nums">{count}</dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-wrap items-start gap-3">
        <select aria-label="Состояние заявки" className="min-h-11 max-w-full rounded-lg border bg-background px-2"
          value={params.get("state") ?? ""} onChange={event => update("state", event.target.value)}>
          <option value="">Все состояния</option><option value="open">В работе</option>
          <option value="unassigned">Без исполнителя</option><option value="completed">Завершены</option>
        </select>
        <details className="min-w-0 flex-1">
          <summary className="cursor-pointer py-2 font-medium">Колонки</summary>
          <div className="grid gap-2 py-2 @min-[48rem]/page:grid-cols-2">
            {columns.map(([id, title]) => (
              <label key={id} className="flex items-center gap-2 text-sm wrap-anywhere">
                <input type="checkbox" checked={selected.includes(id)} disabled={id === "number"}
                  onChange={event => save(event.target.checked ? [...selected, id] : selected.filter(item => item !== id))} />
                {title}
              </label>
            ))}
            <Button variant="outline" onClick={() => save(defaults)}>По умолчанию</Button>
          </div>
        </details>
        {access?.rights?.canExportRegistry && (
          <Button disabled={!total || busy} onClick={() => void download()}>{busy ? "Подготовка…" : "Скачать CSV"}</Button>
        )}
      </div>
      {access?.rights?.canExportRegistry && <p className="text-sm text-muted-foreground">В CSV попадут выбранные колонки и только направления с правом выгрузки.</p>}
      {!rows.length ? <p role="status">Доступных заявок по этим условиям нет.</p> : (
        <div className="min-w-0 [&_[data-slot=table-container]]:max-h-[65dvh]">
          <Table aria-label="Реестр заявок">
            <TableHeader className="sticky top-0 z-10 bg-muted">
              <TableRow>{visible.map(([id, title]) => <TableHead key={id}>{title}</TableHead>)}<TableHead className="w-px whitespace-nowrap text-right">Действия</TableHead></TableRow>
            </TableHeader>
            <TableBody>
              {rows.map(row => row.task && (
                <TableRow key={row.task.uuid}>
                  {visible.map(([id, , get]) => (
                    <TableCell key={id} className={id === "number" ? "whitespace-nowrap tabular-nums" : "min-w-32 max-w-72 whitespace-normal wrap-anywhere"}>
                      {id === "status" ? (
                        <div className="w-max max-w-64">
                          <StatusBadge name={row.task!.statusName} color={row.task!.statusColor} />
                        </div>
                      ) : get(row) || "—"}
                    </TableCell>
                  ))}
                  <TableCell className="w-px whitespace-nowrap text-right">
                    <Button variant="outline" asChild><Link to={{
                      pathname: ROUTE.QUEUE_TASK.replace(":uuid", row.task.uuid),
                      search: new URLSearchParams({ queue: row.queueCode, registry: query }).toString(),
                    }}>Открыть</Link></Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {(total > pageSize || page > 1) && <div className="flex flex-wrap items-center justify-between gap-2">
        <Button variant="outline" disabled={page === 1} onClick={() => update("page", String(page - 1))}>Назад</Button>
        <span>Страница {page}</span>
        <Button variant="outline" disabled={page * pageSize >= total} onClick={() => update("page", String(page + 1))}>Далее</Button>
      </div>}
    </>
  );
}
