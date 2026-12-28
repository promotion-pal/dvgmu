import { QueueTaskScope } from "@fesmu/contract/tasks/service/task_service_pb";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";

export function clearSearchDefaults(form: HTMLFormElement) {
  form.querySelectorAll<HTMLInputElement>('input[type="search"]').forEach((input) => {
    input.defaultValue = "";
  });
}

export function readId(params: URLSearchParams, key: string) {
  const value = params.get(key);
  if (!value || !/^[1-9]\d{0,18}$/.test(value)) return undefined;
  const id = BigInt(value);
  return id <= 9223372036854775807n ? id : undefined;
}

export function readDepartment(params: URLSearchParams, name: "assigneeDepartment" | "applicantDepartment") {
  const value = params.get(name);
  if (value === null || !/^\d{1,10}$/.test(value)) return undefined;
  const code = Number(value);
  return code <= 2147483647 ? code : undefined;
}

export function readDate(params: URLSearchParams, key: string, exclusive = false) {
  const value = params.get(key);
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const date = new Date(value + "T00:00:00");
  if (Number.isNaN(date.getTime())) return undefined;
  if (exclusive) date.setDate(date.getDate() + 1);
  return timestampFromDate(date);
}

export function readTaskFilters(query: string) {
  const params = new URLSearchParams(query);
  return {
    serviceId: readId(params, "serviceId"),
    statusId: readId(params, "statusId"),
    priorityId: readId(params, "priorityId"),
    createdFrom: readDate(params, "createdFrom"),
    createdBefore: readDate(params, "createdTo", true),
  };
}

export const queueTaskScopes = [
  { key: "open", label: "Открыто", scope: QueueTaskScope.OPEN },
  { key: "unassigned", label: "Без исполнителя", scope: QueueTaskScope.UNASSIGNED },
  { key: "overdue", label: "Просрочено", scope: QueueTaskScope.OVERDUE },
] as const;

export function readQueueTaskFilters(query: string) {
  const params = new URLSearchParams(query);
  return {
    ...readTaskFilters(query),
    directionId: readId(params, "directionId"),
    priorityFirst: params.get("sort") === "priority",
    assigneeDepartment: readDepartment(params, "assigneeDepartment"),
    applicantDepartment: readDepartment(params, "applicantDepartment"),
    scope: queueTaskScopes.find(({ key }) => key === params.get("scope"))?.scope,
  };
}
