import { useEffect, useState, type ReactNode } from "react";
import { Navigate, Outlet, useLocation } from "react-router-dom";
import { ROUTE } from "@/shared/config/path";
import { Button } from "@/shared/ui/button";
import { taskCallOptions, taskClient } from "./api";
import { TaskAccessContext, useTaskAccess, type TaskAccess, type TaskCapability } from "./task-access";

export function TaskAccessProvider({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const taskPage = pathname.startsWith(ROUTE.TASKS) ? pathname : "";
  const [rights, setRights] = useState<TaskAccess>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current: AbortController | undefined;
    function refresh() {
      current?.abort();
      current = new AbortController();
      const { signal } = current;
      taskClient.getMyTaskAccess({ includeCounts: !!taskPage }, { ...taskCallOptions, signal }).then(
        (data) => {
          if (signal.aborted) return;
          setRights(data);
          setFailed(false);
        },
        () => {
          if (signal.aborted) return;
          setRights(undefined);
          setFailed(true);
        },
      );
    }
    refresh();
    window.addEventListener("focus", refresh);
    return () => {
      current?.abort();
      window.removeEventListener("focus", refresh);
    };
  }, [attempt, taskPage]);

  function retry() {
    setFailed(false);
    setAttempt((n) => n + 1);
  }

  return <TaskAccessContext.Provider value={{ rights, failed, retry }}>{children}</TaskAccessContext.Provider>;
}

export function TaskAccessGate({ requires }: { requires: TaskCapability }) {
  const access = useTaskAccess();
  if (access?.failed) {
    return <div role="alert">Не удалось проверить доступ к заявкам. <Button onClick={access.retry}>Повторить</Button></div>;
  }
  if (!access?.rights) return <p role="status">Проверяем доступ…</p>;
  return access.rights[requires] ? <Outlet /> : <Navigate to={ROUTE.MY_TASKS} replace />;
}
