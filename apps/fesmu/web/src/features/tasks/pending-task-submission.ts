import { create, fromJsonString, toJsonString } from "@bufbuild/protobuf";
import {
  CreateTaskRequestSchema,
  RegisterTaskForApplicantRequestSchema,
  type CreateTaskRequest,
  type RegisterTaskForApplicantRequest,
} from "@fesmu/contract/tasks/service/task_service_pb";

export type TaskSubmission = {
  task: CreateTaskRequest;
  intake?: Pick<RegisterTaskForApplicantRequest, "applicantUuid" | "channel" | "receivedAt">;
};

export function pendingTaskKey(applicantId: string | undefined, serviceId: bigint, roomId = "") {
  const roomKey = roomId ? `:${encodeURIComponent(roomId)}` : "";
  return applicantId ? `tasks.pending.v1:${applicantId}:${serviceId}${roomKey}` : undefined;
}

export function readPendingTask(key: string | undefined, serviceId: bigint) {
  if (!key) return;
  try {
    const saved = sessionStorage.getItem(key);
    if (!saved) return;
    const json: unknown = JSON.parse(saved);
    if (json && typeof json === "object" && "task" in json) {
      const { task, applicantUuid, channel, receivedAt } = fromJsonString(RegisterTaskForApplicantRequestSchema, saved);
      if (task?.serviceId === serviceId && task.idempotencyKey && task.title && applicantUuid && channel && receivedAt) {
        return { task, intake: { applicantUuid, channel, receivedAt } } satisfies TaskSubmission;
      }
    } else {
      const task = fromJsonString(CreateTaskRequestSchema, saved);
      if (task.serviceId === serviceId && task.idempotencyKey && task.title) return { task } satisfies TaskSubmission;
    }
  } catch {
    // A blocked store or an unreadable entry still allows submitting from the form.
  }
}

export function savePendingTask(key: string | undefined, { task, intake }: TaskSubmission) {
  if (!key) return;
  try {
    const json = intake
      ? toJsonString(RegisterTaskForApplicantRequestSchema, create(RegisterTaskForApplicantRequestSchema, { task, ...intake }))
      : toJsonString(CreateTaskRequestSchema, task);
    sessionStorage.setItem(key, json);
  } catch {
    // The catalog retains the request if storage is unavailable.
  }
}

export function clearPendingTask(key: string | undefined, { task }: TaskSubmission) {
  if (!key) return;
  try {
    if (readPendingTask(key, task.serviceId)?.task.idempotencyKey === task.idempotencyKey) {
      sessionStorage.removeItem(key);
    }
  } catch {
    // Storage may be unavailable even if the submission itself succeeded.
  }
}
