import { useState, type FormEvent } from "react";
import type { EligibleAssigneeOption } from "@/features/tasks/api";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/shared/ui/dialog";
import { Textarea } from "@/shared/ui/textarea";
import { selectClass } from "./dictionary-shared";
import { validTaskText } from "./task-text";
import type { AssigneeCandidates } from "./use-task-assignees";

function assigneeLabel({ userUuid, fullName }: EligibleAssigneeOption) {
  return fullName.trim() || userUuid;
}

type AssignmentFormProps = {
  candidates: AssigneeCandidates;
  currentAssigneeUuid: string;
  pending: boolean;
  onRetry: () => void;
  onAssign: (userUuid: string, reason: string) => void;
};

export function TaskAssignment({ open, onOpenChange, error, ...props }: AssignmentFormProps & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  error: string;
}) {
  const { candidates, currentAssigneeUuid, pending } = props;
  if (candidates.status === "hidden" || (!open && candidates.status === "loading")) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant={currentAssigneeUuid ? "outline" : "default"} disabled={pending}>
          {currentAssigneeUuid ? "Сменить" : "Назначить"}
        </Button>
      </DialogTrigger>
      <DialogContent aria-describedby={undefined}>
        <DialogTitle className="pr-8">
          {currentAssigneeUuid ? "Замена исполнителя" : "Назначение исполнителя"}
        </DialogTitle>
        <AssignmentForm {...props} />
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </DialogContent>
    </Dialog>
  );
}

function AssignmentForm({ candidates, currentAssigneeUuid, pending, onRetry, onAssign }: AssignmentFormProps) {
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

  if (candidates.status === "loading") {
    return <p role="status" className="text-muted-foreground">Загружаем исполнителей…</p>;
  }
  if (candidates.status === "hidden") return null;
  if (candidates.status !== "ready") {
    return (
      <div className="space-y-2">
        <p role="alert" className="text-sm text-destructive">Не удалось загрузить список исполнителей.</p>
        <Button variant="outline" size="sm" onClick={onRetry}>Повторить</Button>
      </div>
    );
  }

  const available = candidates.assignees
    .filter(({ userUuid }) => userUuid !== currentAssigneeUuid)
    .sort((a, b) => assigneeLabel(a).localeCompare(assigneeLabel(b), "ru"));

  if (available.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        {replacing ? "В направлении нет других доступных исполнителей." : "В направлении нет доступных исполнителей."}
      </p>
    );
  }

  return (
    <form className="grid gap-3" onSubmit={submit}>
      <label className="grid min-w-0 gap-1.5 text-sm font-medium">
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
        <label className="grid min-w-0 gap-1.5 text-sm font-medium">
          Причина смены исполнителя
          <Textarea rows={2} value={reason} onChange={({ target }) => setReason(target.value)} required disabled={pending} />
          <span className="text-muted-foreground">До 4000 символов</span>
        </label>
      )}
      <Button type="submit" className="justify-self-end" disabled={!canAssign}>
        {pending ? "Сохраняем…" : replacing ? "Сменить исполнителя" : "Назначить"}
      </Button>
    </form>
  );
}
