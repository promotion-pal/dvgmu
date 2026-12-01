import { Code, ConnectError } from "@connectrpc/connect";
import { useEffect, useState, type FormEvent } from "react";
import { listEligibleAssignees, type EligibleAssigneeOption } from "@/features/tasks/api";
import { Button } from "@/shared/ui/button";
import { dictionaryCard, selectClass } from "./dictionary-shared";

type Candidates =
  | { status: "loading" | "hidden" | "error" }
  | { status: "ready"; assignees: EligibleAssigneeOption[] };

function assigneeLabel({ userUuid, fullName }: EligibleAssigneeOption) {
  return fullName.trim() || userUuid;
}

export function TaskAssignment({ uuid, pending, onAssign }: {
  uuid: string;
  pending: boolean;
  onAssign: (userUuid: string) => void;
}) {
  const [candidates, setCandidates] = useState<Candidates>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [assignee, setAssignee] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    listEligibleAssignees(uuid, signal).then(
      (assignees) => {
        if (signal.aborted) return;
        assignees.sort((a, b) => assigneeLabel(a).localeCompare(assigneeLabel(b), "ru"));
        setCandidates({ status: "ready", assignees });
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

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (assignee && !pending) onAssign(assignee);
  }

  if (candidates.status === "loading" || candidates.status === "hidden") return null;
  if (candidates.status !== "ready") {
    return (
      <section className={`${dictionaryCard} space-y-2`}>
        <p role="alert" className="text-sm text-destructive">Не удалось загрузить список исполнителей.</p>
        <Button variant="outline" size="sm" onClick={() => {
          setCandidates({ status: "loading" });
          setAttempt((count) => count + 1);
        }}>Повторить</Button>
      </section>
    );
  }

  return (
    <section aria-labelledby="queue-task-assignment" className={`${dictionaryCard} space-y-3`}>
      <h2 id="queue-task-assignment" className="text-lg font-semibold">Назначение исполнителя</h2>
      {candidates.assignees.length > 0 ? (
        <form className="flex flex-wrap items-end gap-3" onSubmit={submit}>
          <label className="grid min-w-0 flex-1 gap-1.5 text-sm font-medium sm:max-w-sm">
            Исполнитель
            <select
              className={selectClass}
              value={assignee}
              onChange={({ target }) => setAssignee(target.value)}
              disabled={pending}
              required
            >
              <option value="">Выберите исполнителя</option>
              {candidates.assignees.map((candidate) => (
                <option key={candidate.userUuid} value={candidate.userUuid}>{assigneeLabel(candidate)}</option>
              ))}
            </select>
          </label>
          <Button type="submit" disabled={!assignee || pending}>{pending ? "Назначаем…" : "Назначить"}</Button>
        </form>
      ) : (
        <p className="text-sm text-muted-foreground">В направлении нет доступных исполнителей.</p>
      )}
    </section>
  );
}
