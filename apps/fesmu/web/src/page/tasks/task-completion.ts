import type { CompleteTaskResponse } from "@fesmu/contract/tasks/service/task_service_pb";

export function taskCompletion({ reviewDueAt, completedAt }: Pick<CompleteTaskResponse, "reviewDueAt" | "completedAt">) {
  if (reviewDueAt) return { handedOff: false, message: "Результат отправлен. Ожидает проверки." };
  if (completedAt) return { handedOff: false, message: "Заявка завершена." };
  return { handedOff: true, message: "Заявка передана на следующий этап." };
}
