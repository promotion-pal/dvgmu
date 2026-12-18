import { useEffect, useState } from "react";
import { getTaskServiceForm } from "@/features/tasks/api";
import type { TaskForms } from "./document-task-values";

export function useTaskForms(serviceIds: string[]) {
  const [loaded, setLoaded] = useState<{ key: string; forms: TaskForms }>();
  const [attempt, setAttempt] = useState(0);
  const key = serviceIds.join(",");
  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    const ids = key.split(",");
    Promise.allSettled(ids.map(id => getTaskServiceForm(BigInt(id), controller.signal))).then(results => {
      if (controller.signal.aborted) return;
      const forms: TaskForms = new Map(results.map((result, i) => [
        ids[i], result.status === "fulfilled" ? result.value.schema?.fields ?? [] : null,
      ]));
      setLoaded({ key, forms });
    });
    return () => controller.abort();
  }, [key, attempt]);
  const forms: TaskForms = loaded?.key === key ? loaded.forms : new Map();
  return { forms, retry: () => { setLoaded(undefined); setAttempt(n => n + 1); } };
}
