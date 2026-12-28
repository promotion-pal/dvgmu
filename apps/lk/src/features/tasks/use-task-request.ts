import { Code, ConnectError, type CallOptions } from "@connectrpc/connect";
import { useEffect, useState } from "react";
import { taskCallOptions } from "@/features/tasks/api";

type LoadState<T> = { status: "loading" | "error" | "missing" } | { status: "ready"; data: T };

export function useTaskRequest<T>(request: (uuid: string, options: CallOptions) => Promise<T>, uuid: string) {
  const [state, setState] = useState<LoadState<T>>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    request(uuid, { ...taskCallOptions, signal }).then(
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
