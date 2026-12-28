import { ROUTE } from "@/shared/config/path";
import type { TaskAccess } from "./task-access";

export function workSections(rights: TaskAccess | undefined, admin: boolean) {
  const links: { to: string; label: string; count?: number }[] = [];
  if (rights?.canDispatch) links.push({ to: ROUTE.TASK_DISPATCH, label: "Распределение", count: rights.dispatchCount });
  if (rights?.canViewQueues) links.push({ to: ROUTE.WORK_QUEUES, label: "Очереди" });
  if (rights?.canExecute) links.push({ to: ROUTE.ASSIGNED_TASKS, label: "В работе", count: rights.assignedCount });
  if (rights?.reviewCount || rights?.canExecute || rights?.canViewQueues) links.push({ to: ROUTE.TASK_REVIEW, label: "На проверке", count: rights.reviewCount });
  if (rights?.canExecute || rights?.canViewQueues) links.push({ to: ROUTE.TASK_ARCHIVE, label: "Архив" });
  if (rights?.canViewRegistry) links.push({ to: ROUTE.TASK_REGISTRY, label: "Все заявки" });
  if (rights?.canViewAnalytics) links.push({ to: ROUTE.TASK_SLA_REPORT, label: "Аналитика" });
  if (admin) links.push({ to: ROUTE.TASK_DICTIONARIES, label: "Настройки" });
  return links;
}
