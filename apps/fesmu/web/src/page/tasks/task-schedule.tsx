import { timestampDate, timestampFromDate } from "@bufbuild/protobuf/wkt";
import type { Priority } from "@fesmu/contract/tasks/entity/priority_pb";
import type { GetQueueTaskResponse, UpdateTaskDeadlineRequest } from "@fesmu/contract/tasks/service/task_service_pb";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { dictionaryCard, selectClass } from "./dictionary-shared";

export function TaskSchedule({ data, priorities, pending, onPriority, onDeadline }: {
  data: GetQueueTaskResponse;
  priorities?: Priority[];
  pending: boolean;
  onPriority: (id: bigint) => void;
  onDeadline: (change: UpdateTaskDeadlineRequest["deadlineChange"]) => void;
}) {
  const { task, canUpdatePriority, canUpdateDeadline } = data;
  if (!task || (!canUpdatePriority && !canUpdateDeadline)) return null;

  const dueAt = task.sla?.dueAt;
  const currentPriority = priorities?.find(({ id, active }) => id === task.priorityId && active);
  const localDue = dueAt ? toLocalDateTime(timestampDate(dueAt)) : "";

  return (
    <section aria-label="Приоритет и срок" className={`${dictionaryCard} space-y-3`}>
      <h2 className="text-lg font-semibold">Приоритет и срок</h2>
      {canUpdatePriority && priorities && (
        <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => {
          event.preventDefault();
          const value = new FormData(event.currentTarget).get("priorityId");
          if (typeof value !== "string" || !value) return;
          const id = BigInt(value);
          if (id !== task.priorityId) onPriority(id);
        }}>
          <label className="grid gap-1.5 text-sm font-medium">
            Приоритет
            <select className={selectClass} name="priorityId" required disabled={pending} defaultValue={currentPriority ? String(task.priorityId) : ""}>
              {!currentPriority && <option value="">Выберите приоритет</option>}
              {priorities.filter(({ active }) => active).map(({ id, name }) => <option key={String(id)} value={String(id)}>{name}</option>)}
            </select>
          </label>
          <Button type="submit" disabled={pending}>Сохранить приоритет</Button>
        </form>
      )}
      {canUpdateDeadline && (
        <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => {
          event.preventDefault();
          const value = new FormData(event.currentTarget).get("dueAt");
          if (typeof value !== "string" || !value || value === localDue) return;
          const date = new Date(value);
          if (Number.isFinite(date.getTime())) onDeadline({ case: "dueAt", value: timestampFromDate(date) });
        }}>
          <label className="grid gap-1.5 text-sm font-medium">
            Срок выполнения
            <Input type="datetime-local" name="dueAt" defaultValue={localDue} required disabled={pending} />
          </label>
          <Button type="submit" disabled={pending}>Сохранить срок</Button>
          {dueAt && (
            <Button type="button" variant="outline" disabled={pending} onClick={() => onDeadline({ case: "clear", value: true })}>
              Снять срок
            </Button>
          )}
        </form>
      )}
    </section>
  );
}

function toLocalDateTime(value: Date) {
  return new Date(value.getTime() - value.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
