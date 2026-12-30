import type { CallOptions } from "@connectrpc/connect";
import { Code, ConnectError } from "@connectrpc/connect";
import type { Queue } from "@fesmu/contract/tasks/entity/queue_pb";
import type { GetQueueTaskResponse, QueueTasksCursor } from "@fesmu/contract/tasks/service/task_service_pb";
import { SlidersHorizontal } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import { toast } from "sonner";
import { usePayrollAccess } from "@/features/salaria/payroll-access";
import { useUserProvider } from "@/widgets/session";
import { listMyQueues, listTaskPriorities, taskCallOptions, taskClient } from "@/features/tasks/api";
import { CommonError } from "@/shared/components/state";
import { ROUTE, ROUTER } from "@/shared/config/path";
import { Button } from "@/shared/ui/button";
import { readQueueTaskFilters } from "./read-task-filters";
import { ActivityFilter, dictionaryCard, dictionaryPage, selectClass } from "./dictionary-shared";
import { TaskAssignment } from "./task-assignment";
import { StatusBadge } from "./status-badge";
import { TaskDetails } from "./task-details";
import { TaskFilters } from "./task-filters";
import { QueueTaskHistory } from "./task-history";
import { TaskList } from "./task-list";
import { TaskSchedule } from "./task-schedule";
import { useTaskRequest } from "./use-task-request";
import { TaskTransfer } from "./task-transfer";
import { useTaskAction } from "./use-task-action";
import { useTaskAssignees } from "./use-task-assignees";

type QueuesResult = { active?: boolean } & ({ status: "error" } | { status: "ready"; queues: Queue[] });

export default function WorkQueuesPage() {
  const payroll = usePayrollAccess();
  const userUuid = useUserProvider((state) => state.user?.uuid);
  return <>
    {payroll?.canAnswerQuestions && <Link className="block p-4 underline" to={ROUTER.PAYSLIPS + "?view=question-queue"}>Вопросы по расчётным листкам</Link>}
    <WorkQueues key={userUuid} />
  </>;
}

function listSearch(search: string) {
  const params = new URLSearchParams(search);
  if (params.get("allQueues") === "1") {
    params.delete("queue");
    params.delete("allQueues");
  }
  return params.toString();
}

function WorkQueues() {
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [params, setParams] = useSearchParams();
  const { uuid } = useParams<"uuid">();
  const [result, setResult] = useState<QueuesResult>();
  const [attempt, setAttempt] = useState(0);
  const [checkedAccess, setCheckedAccess] = useState(false);
  const queueActivity = params.get("queueActive");
  const active = queueActivity === "true" || queueActivity === "false" ? queueActivity === "true" : undefined;
  const state = result && result.active === active ? result : { status: "loading" as const };
  const queueCode = params.get("queue") ?? "";
  const query = params.toString();
  const queues = state.status === "ready" ? state.queues : [];
  const selectedQueue = queues.find(({ code }) => code === queueCode);
  const registry = params.get("registry");
  const archive = params.get("archive");
  const origin = params.get("dispatch");
  const filterCount = [...params.keys()].filter(key => key !== "queue").length;
  const activityQuery = active === undefined ? "" : `queueActive=${active}`;

  const refreshQueues = useCallback(() => {
    setResult(undefined);
    setAttempt((count) => count + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    listMyQueues(signal, active).then(
      (queues) => {
        if (signal.aborted) return;
        setResult({ status: "ready", active, queues });
        setCheckedAccess(true);
      },
      () => {
        if (!signal.aborted) setResult({ status: "error", active });
      },
    );
    return () => controller.abort();
  }, [active, attempt]);

  function changeActivity(value: boolean | undefined) {
    const keepQueue = selectedQueue && (value === undefined || selectedQueue.active === value);
    const next = new URLSearchParams(params);
    if (!keepQueue) next.delete("queue");
    if (value === undefined) next.delete("queueActive");
    else next.set("queueActive", String(value));
    setParams(next);
  }

  function changeQueue(value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set("queue", value);
    else next.delete("queue");
    setParams(next);
  }

  return (
    <div className={`${dictionaryPage} space-y-5`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h1 className="h1">
          Рабочие очереди
        </h1>
      </div>
      {state.status === "loading" && (
        <p role="status" className="text-sm text-muted-foreground">Загружаем доступные очереди…</p>
      )}
      {state.status === "error" && (
        <CommonError title="Не удалось загрузить доступные очереди" onRetry={refreshQueues} />
      )}
      {uuid && (
        <Button asChild variant="outline">
          <Link to={registry !== null ? { pathname: ROUTE.TASK_REGISTRY, search: registry } : archive !== null ? { pathname: ROUTE.TASK_ARCHIVE, search: archive } : origin !== null ? { pathname: ROUTE.TASK_DISPATCH, search: origin } : { pathname: ROUTE.WORK_QUEUES, search: selectedQueue || params.has("allQueues") ? listSearch(query) : activityQuery }}>
            {selectedQueue ? "К списку заявок" : "К рабочим очередям"}
          </Link>
        </Button>
      )}
      {state.status === "ready" && !queues.length && (
        <p role="status" className={`${dictionaryCard} text-sm text-muted-foreground`}>
          {active === undefined ? "Нет доступных очередей" : active
            ? "Нет доступных активных очередей"
            : "Нет доступных неактивных очередей"}
        </p>
      )}
      {!uuid && (
        <>
          <div className="portal-filters flex flex-wrap items-end gap-3">
            <label className="grid min-w-0 flex-1 basis-56 gap-1 text-sm font-medium text-muted-foreground">
              Очередь
              <select className={selectClass} value={queueCode} onChange={({ target }) => changeQueue(target.value)}>
                <option value="">Все доступные очереди</option>
                {queueCode && !selectedQueue && <option value={queueCode} disabled>Очередь недоступна</option>}
                {queues.map(({ code, name, active }) => (
                  <option key={code} value={code}>{name}{active ? "" : " (неактивна)"}</option>
                ))}
              </select>
            </label>
            <Button variant="outline" aria-expanded={filtersOpen} onClick={() => setFiltersOpen(open => !open)}>
              <SlidersHorizontal aria-hidden="true" /> Фильтры{filterCount > 0 && ` · ${filterCount}`}
            </Button>
          </div>
          {filtersOpen && (
            <TaskFilters queueCode={queueCode}>
              <ActivityFilter label="Состояние очереди" value={active} onChange={changeActivity} allLabel="Все очереди" />
            </TaskFilters>
          )}
        </>
      )}
      {checkedAccess && uuid && queueCode && (
        <QueueTaskCard key={JSON.stringify([queueCode, uuid])} queueCode={queueCode} uuid={uuid} onDenied={refreshQueues} />
      )}
      {!uuid && (selectedQueue || (!queueCode && queues.length > 0)) && (
        <QueueTasks key={query} queueCode={queueCode} active={active} queues={queues} query={query} onDenied={refreshQueues} />
      )}
      {!uuid && state.status === "ready" && queueCode && !selectedQueue && (
        <p role="alert" className="text-sm text-destructive">
          {active === undefined ? "У вас больше нет доступа к этой очереди." : "Выбранная очередь недоступна с текущим фильтром."}
        </p>
      )}
      {uuid && !queueCode && <p role="alert">В ссылке не указана очередь заявки.</p>}
    </div>
  );
}

function QueueTasks({ queueCode, active, queues, query, onDenied }: { active?: boolean; queues: Queue[]; queueCode: string; query: string; onDenied: () => void }) {
  const loadTasks = useCallback(
    (after: QueueTasksCursor | undefined, signal: AbortSignal) =>
      taskClient.listQueueTasks(
        { queueCode, allQueues: !queueCode, queueActive: queueCode ? undefined : active, pageSize: 20, after, ...readQueueTaskFilters(query) },
        { ...taskCallOptions, signal },
      ),
    [queueCode, query, active],
  );
  const hasFilters = [...new URLSearchParams(query).keys()].some((key) => key !== "queue" && key !== "queueActive");

  return (
    <TaskList
      queueNames={queueCode ? undefined : new Map(queues.map(q => [q.code, q.name]))}
      loadTasks={loadTasks}
      onDenied={onDenied}
      showAssignee
      taskPath={ROUTE.QUEUE_TASK}
      search={query}
      emptyMessage={hasFilters ? "По этим фильтрам заявки не найдены." : queueCode ? "В очереди пока нет заявок" : "В доступных очередях пока нет заявок"}
    />
  );
}

type CardState =
  | { status: "loading" | "error" | "denied" | "missing" }
  | { status: "ready"; data: GetQueueTaskResponse };

const getPriorities = (_: string, { signal }: CallOptions) => listTaskPriorities(signal ?? new AbortController().signal);

function QueueTaskCard({ queueCode, uuid, onDenied }: {
  queueCode: string;
  uuid: string;
  onDenied: () => void;
}) {
  const navigate = useNavigate();
  const { search } = useLocation();
  const [state, setState] = useState<CardState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [assignmentOpen, setAssignmentOpen] = useState(false);
  const task = state.status === "ready" ? state.data.task : undefined;
  const assigneeUuid = state.status === "ready" ? state.data.assigneeUuid ?? "" : "";
  const { candidates, reload: reloadAssignees } = useTaskAssignees(task && (!task.completedAt || assigneeUuid) ? uuid : undefined);
  const assigneeName = candidates.status === "ready"
    ? candidates.assignees.find(({ userUuid }) => userUuid === assigneeUuid)?.fullName.trim()
    : undefined;

  function refresh() {
    setAssignmentOpen(false);
    setState({ status: "loading" });
    setAttempt((count) => count + 1);
    reloadAssignees();
  }

  const { pending: actionPending, error, run } = useTaskAction(refresh);
  const { pending: assignmentPending, error: assignmentError, run: assign } = useTaskAction(refresh);
  const pending = actionPending || assignmentPending;
  const priorities = useTaskRequest(getPriorities, uuid);
  const priorityEntries = priorities.state.status === "ready" ? priorities.state.data : undefined;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    taskClient.getQueueTask({ queueCode, uuid }, { ...taskCallOptions, signal }).then(
      (data) => {
        if (!signal.aborted) setState({ status: "ready", data });
      },
      (error: unknown) => {
        if (signal.aborted) return;
        const code = ConnectError.from(error).code;
        if (code === Code.PermissionDenied) {
          setState({ status: "denied" });
          onDenied();
        } else {
          setState({ status: code === Code.NotFound ? "missing" : "error" });
        }
      },
    );
    return () => controller.abort();
  }, [queueCode, uuid, attempt, onDenied]);

  const assignment = task && !task.completedAt && (
    <TaskAssignment
      candidates={candidates}
      open={assignmentOpen}
      onOpenChange={setAssignmentOpen}
      currentAssigneeUuid={assigneeUuid}
      replacing={task.hasAssignee || Boolean(assigneeUuid)}
      pending={pending}
      error={assignmentError}
      onRetry={reloadAssignees}
      onAssign={(userUuid, reason) => void assign(
        () => taskClient.assignTask({
          uuid,
          assigneeUuid: userUuid,
          expectedVersion: task.version,
          replaceExisting: task.hasAssignee || Boolean(assigneeUuid),
          reason,
        }, taskCallOptions),
        task.hasAssignee || assigneeUuid
          ? "Не удалось заменить исполнителя. Попробуйте ещё раз."
          : "Не удалось назначить исполнителя. Попробуйте ещё раз.",
      )}
    />
  );

  return (
    <>
      {state.status === "loading" && <p role="status" className="text-sm text-muted-foreground">Загружаем заявку…</p>}
      {state.status === "denied" && <p role="alert" className="text-sm text-destructive">У вас больше нет доступа к этой очереди.</p>}
      {state.status === "missing" && <p role="alert" className="text-sm">Заявка больше недоступна в выбранной очереди.</p>}
      {(state.status === "error" || (state.status === "ready" && !task)) && (
        <CommonError title="Не удалось загрузить заявку" onRetry={refresh} />
      )}
      {state.status === "ready" && task && (
        <>
          <div className="space-y-1">
            <h2 className="h1 wrap-anywhere">{task.title}</h2>
            {state.data.statusName && <StatusBadge name={state.data.statusName} color={state.data.statusColor} />}
            <p className="text-sm text-muted-foreground">Заявка № {task.number}</p>
          </div>
          {task.assignmentOnly ? (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">
                Содержание и файлы доступны только автору и назначенному специалисту.
              </p>
              {assignment}
            </div>
          ) : (
            <>
              <TaskDetails
                data={state.data}
                assignee={assigneeName || assigneeUuid}
                assigneeAction={assignment}
                routingOutcome={state.data.routingOutcome}
              />
              <TaskSchedule
                data={state.data} priorities={priorityEntries} pending={pending}
                onPriority={(priorityId) => void run(
                  () => taskClient.updateTaskPriority({ uuid, expectedVersion: task.version, priorityId }, taskCallOptions),
                  "Не удалось изменить приоритет.",
                )}
                onDeadline={(deadlineChange) => void run(
                  () => taskClient.updateTaskDeadline({ uuid, expectedVersion: task.version, deadlineChange }, taskCallOptions),
                  "Не удалось изменить срок.",
                )}
              />
              {state.data.canUpdatePriority && (priorities.state.status === "error" || priorities.state.status === "missing") && (
                <CommonError title="Не удалось загрузить приоритеты" onRetry={priorities.retry} />
              )}
              <QueueTaskHistory queueCode={queueCode} uuid={uuid} priorityNames={new Map(priorityEntries?.map(({ id, name }) => [id, name]))} />
            </>
          )}
        </>
      )}
      {state.status === "ready" && task && !task.assignmentOnly && !task.completedAt && (
        <TaskTransfer uuid={uuid} pending={pending} onTransfer={(targetQueueCode, reason) => void run(
          async () => {
            await taskClient.transferTask({ uuid, targetQueueCode, expectedVersion: task.version, reason }, taskCallOptions);
          },
          "Не удалось передать заявку. Попробуйте ещё раз.",
          () => {
            toast.success("Заявка передана в другую очередь.");
            navigate({ pathname: ROUTE.WORK_QUEUES, search: listSearch(search) }, { replace: true });
          },
        )} />
      )}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {state.status === "ready" && assignmentError && !assignmentOpen && <p role="alert" className="text-sm text-destructive">{assignmentError}</p>}
    </>
  );
}
