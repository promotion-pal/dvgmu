import { Code, ConnectError } from "@connectrpc/connect";
import { useEffect, useState } from "react";
import { listEligibleAssignees, type EligibleAssigneeOption } from "@/features/tasks/api";

export type AssigneeCandidates =
  | { status: "loading" | "hidden" | "error" }
  | { status: "ready"; assignees: EligibleAssigneeOption[] };

export function useTaskAssignees(uuid?: string) {
  const [candidates, setCandidates] = useState<AssigneeCandidates>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!uuid) return;
    const controller = new AbortController();
    const { signal } = controller;
    listEligibleAssignees(uuid, signal).then(
      (assignees) => {
        if (!signal.aborted) setCandidates({ status: "ready", assignees });
      },
      (cause: unknown) => {
        if (signal.aborted) return;
        const { code } = ConnectError.from(cause);
        // The assignment API can return NotFound when the caller has no direction grant.
        setCandidates({ status: code === Code.NotFound || code === Code.PermissionDenied ? "hidden" : "error" });
      },
    );
    return () => controller.abort();
  }, [uuid, attempt]);

  function reload() {
    setCandidates({ status: "loading" });
    setAttempt((count) => count + 1);
  }

  return { candidates, reload };
}
