import { Code, ConnectError } from "@connectrpc/connect";
import type { MyTaskHistoryEvent } from "@fesmu/contract/tasks/service/task_service_pb";
import { useEffect, useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { useUserProvider } from "@/features/provider/user.provider";
import { taskClient } from "@/features/tasks/api";
import { CommonError } from "@/shared/components/state";
import { ROUTE } from "@/shared/config/path";
import { Button } from "@/shared/ui/button";
import { TaskDetails } from "./task-details";
import { TaskTime } from "./task-time";

type LoadState<T> = { status: "loading" | "error" | "missing" } | { status: "ready"; data: T };

function useTaskRequest<T>(request: (uuid: string, options: { signal: AbortSignal }) => Promise<T>, uuid: string) {
  const [state, setState] = useState<LoadState<T>>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    request(uuid, { signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) }).then(
      (data) => {
        if (!signal.aborted) setState({ status: "ready", data });
      },
      (error: unknown) => {
        if (!signal.aborted) {
          setState({ status: ConnectError.from(error).code === Code.NotFound ? "missing" : "error" });
        }
      },
    );
    return () => controller.abort();
  }, [request, uuid, attempt]);

  function retry() {
    setState({ status: "loading" });
    setAttempt((count) => count + 1);
  }

  return { state, retry };
}

export default function MyTaskPage() {
  const { uuid = "" } = useParams<"uuid">();
  const { search } = useLocation();
  const applicantId = useUserProvider((state) => state.user?.uuid);

  return (
    <div className="w-full max-w-[1400px] min-w-0 space-y-5 px-3.5 pt-[17px] pb-8 min-[851px]:px-6 min-[851px]:pt-[23px] min-[851px]:pb-11">
      <Button asChild variant="outline" size="sm">
        <Link to={{ pathname: ROUTE.MY_TASKS, search }}>К списку заявок</Link>
      </Button>
      <MyTaskContent key={JSON.stringify([applicantId, uuid])} uuid={uuid} />
    </div>
  );
}

const getTask = (uuid: string, options: { signal: AbortSignal }) => taskClient.getMyTask({ uuid }, options);
const getHistory = (uuid: string, options: { signal: AbortSignal }) => taskClient.getMyTaskHistory({ uuid }, options);

function MyTaskContent({ uuid }: { uuid: string }) {
  const { state, retry } = useTaskRequest(getTask, uuid);

  if (state.status === "loading") {
    return <p role="status" className="text-sm text-muted-foreground">Загружаем заявку…</p>;
  }
  if (state.status === "missing") {
    return <h1 className="text-xl font-semibold">Заявка не найдена</h1>;
  }
  if (state.status !== "ready" || !state.data.task) {
    return <CommonError title="Не удалось загрузить заявку" onRetry={retry} />;
  }

  const { task } = state.data;
  return (
    <>
      <div className="space-y-1">
        <p className="text-sm text-muted-foreground">Заявка № {task.number}</p>
        <h1 className="wrap-anywhere text-[clamp(1.6rem,3vw,1.875rem)] leading-tight font-semibold tracking-[-0.035em]">
          {task.title}
        </h1>
      </div>
      <TaskDetails data={state.data} />
      <MyTaskHistory uuid={uuid} />
    </>
  );
}

function MyTaskHistory({ uuid }: { uuid: string }) {
  const { state, retry } = useTaskRequest(getHistory, uuid);

  return (
    <section aria-labelledby="task-history-title" className="space-y-3 rounded-xl border bg-card p-4 text-card-foreground shadow-xs sm:p-5">
      <h2 id="task-history-title" className="text-lg font-semibold">История заявки</h2>
      {state.status === "loading" && <p role="status" className="text-sm text-muted-foreground">Загружаем историю…</p>}
      {state.status === "missing" && <p className="text-sm text-muted-foreground">Заявка не найдена.</p>}
      {state.status === "error" && <CommonError title="Не удалось загрузить историю" onRetry={retry} />}
      {state.status === "ready" && <HistoryEvents events={state.data.events} />}
    </section>
  );
}

function HistoryEvents({ events }: { events: MyTaskHistoryEvent[] }) {
  if (!events.length) {
    return <p className="text-sm text-muted-foreground">Событий пока нет.</p>;
  }

  return (
    <ol className="space-y-3 border-s pl-4">
      {events.map((event, index) => (
        <li key={index} className="space-y-0.5 text-sm">
          <p className="font-medium">{event.kind === "registered" ? "Заявка зарегистрирована" : "Событие заявки"}</p>
          <p className="text-muted-foreground"><TaskTime value={event.createdAt} /></p>
        </li>
      ))}
    </ol>
  );
}
