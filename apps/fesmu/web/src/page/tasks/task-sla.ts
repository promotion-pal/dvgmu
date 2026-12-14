import { TaskSlaState } from "@fesmu/contract/tasks/entity/task_pb";

const stateLabels = new Map([
  [TaskSlaState.NO_DEADLINE, "Без срока"],
  [TaskSlaState.IN_TIME, "В сроке"],
  [TaskSlaState.OVERDUE, "Просрочена"],
  [TaskSlaState.COMPLETED_IN_TIME, "Выполнена в срок"],
  [TaskSlaState.COMPLETED_LATE, "Выполнена с опозданием"],
]);

export function slaStateLabel(state: TaskSlaState) {
  return stateLabels.get(state) ?? "—";
}

export function formatResponseTime(value: bigint | number) {
  const seconds = Math.round(Number(value));
  const parts: string[] = [];
  if (seconds >= 86400) parts.push(`${Math.floor(seconds / 86400)} д`);
  if (seconds % 86400 >= 3600) parts.push(`${Math.floor(seconds % 86400 / 3600)} ч`);
  if (seconds % 3600 >= 60) parts.push(`${Math.floor(seconds % 3600 / 60)} мин`);
  if (seconds % 60 !== 0 || !parts.length) parts.push(`${seconds % 60} с`);
  return parts.join(" ");
}
