import { useState, type FormEvent } from "react";
import type { EligibleAssigneeOption } from "@/features/tasks/api";
import { Button } from "@/shared/ui/button";
import { Textarea } from "@/shared/ui/textarea";
import { dictionaryCard, selectClass } from "./dictionary-shared";
import { validTaskText } from "./task-text";
import type { AssigneeCandidates } from "./use-task-assignees";

function assigneeLabel({ userUuid, fullName }: EligibleAssigneeOption) {
  return fullName.trim() || userUuid;
}

export function TaskAssignment({ candidates, currentAssigneeUuid, pending, onRetry, onAssign }: {
  candidates: AssigneeCandidates;
  currentAssigneeUuid: string;
  pending: boolean;
  onRetry: () => void;
  onAssign: (userUuid: string, reason: string) => void;
}) {
  const [assignee, setAssignee] = useState("");
  const [reason, setReason] = useState("");
  const replacing = Boolean(currentAssigneeUuid);
  const trimmedReason = reason.trim();
  const validReason = validTaskText(trimmedReason);
  const canAssign = assignee !== "" && assignee !== currentAssigneeUuid && !pending && (!replacing || validReason);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (canAssign) onAssign(assignee, replacing ? trimmedReason : "");
  }

  if (candidates.status === "loading" || candidates.status === "hidden") return null;
  if (candidates.status !== "ready") {
    return (
      <section className={`${dictionaryCard} space-y-2`}>
        <p role="alert" className="text-sm text-destructive">Не удалось загрузить список исполнителей.</p>
        <Button variant="outline" size="sm" onClick={onRetry}>Повторить</Button>
      </section>
    );
  }

  const available = candidates.assignees
    .filter(({ userUuid }) => userUuid !== currentAssigneeUuid)
    .sort((a, b) => assigneeLabel(a).localeCompare(assigneeLabel(b), "ru"));

  return (
    <section aria-labelledby="queue-task-assignment" className={`${dictionaryCard} space-y-3`}>
      <h2 id="queue-task-assignment" className="text-lg font-semibold">
        {replacing ? "Замена исполнителя" : "Назначение исполнителя"}
      </h2>
      {available.length > 0 ? (
        <form className="flex flex-wrap items-end gap-3" onSubmit={submit}>
          <label className="grid min-w-0 flex-1 gap-1.5 text-sm font-medium sm:max-w-sm">
            {replacing ? "Новый исполнитель" : "Исполнитель"}
            <select
              className={selectClass}
              value={assignee}
              onChange={({ target }) => setAssignee(target.value)}
              disabled={pending}
              required
            >
              <option value="">Выберите исполнителя</option>
              {available.map((candidate) => (
                <option key={candidate.userUuid} value={candidate.userUuid}>{assigneeLabel(candidate)}</option>
              ))}
            </select>
          </label>
          {replacing && (
            <label className="grid min-w-0 basis-full gap-1.5 text-sm font-medium">
              Причина смены исполнителя
              <Textarea rows={2} value={reason} onChange={({ target }) => setReason(target.value)} required disabled={pending} />
              <span className="text-muted-foreground">До 4000 символов</span>
            </label>
          )}
          <Button type="submit" disabled={!canAssign}>
            {pending ? "Сохраняем…" : replacing ? "Сменить исполнителя" : "Назначить"}
          </Button>
        </form>
      ) : (
        <p className="text-sm text-muted-foreground">
          {replacing ? "В направлении нет других доступных исполнителей." : "В направлении нет доступных исполнителей."}
        </p>
      )}
    </section>
  );
}
