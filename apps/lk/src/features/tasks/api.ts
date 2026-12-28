import { createClient } from "@connectrpc/connect";
import type { Service } from "@fesmu/contract/tasks/entity/service_pb";
import { CatalogService } from "@fesmu/contract/tasks/service/catalog_service_pb";
import { DirectionAccessService, type DirectionAccessRole } from "@fesmu/contract/tasks/service/direction_access_service_pb";
import { DocumentTemplateService } from "@fesmu/contract/tasks/service/document_template_service_pb";
import { DirectionService } from "@fesmu/contract/tasks/service/direction_service_pb";
import {
  PriorityService,
  type PriorityCursor,
} from "@fesmu/contract/tasks/service/priority_service_pb";
import { ServiceFormService } from "@fesmu/contract/tasks/service/service_form_service_pb";
import { ServiceRoutesService } from "@fesmu/contract/tasks/service/service_routes_service_pb";
import { ServiceSettingsService, type ServiceRoom } from "@fesmu/contract/tasks/service/service_settings_service_pb";
import { QueueService } from "@fesmu/contract/tasks/service/queue_service_pb";
import { QueueAccessService } from "@fesmu/contract/tasks/service/queue_access_service_pb";
import { StatusService, type StatusCursor } from "@fesmu/contract/tasks/service/status_service_pb";
import { TaskService, type EligibleAssignee } from "@fesmu/contract/tasks/service/task_service_pb";
import { ENV } from "@/shared/config/env";
import { createAuthenticatedTransport } from "@/shared/lib/connect-transport";

const connectTransport = createAuthenticatedTransport(ENV.TASKS);

export const documentTemplates = createClient(DocumentTemplateService, connectTransport);
export const taskCatalog = createClient(CatalogService, connectTransport);
export const taskDirections = createClient(DirectionService, connectTransport);
export const taskPriorities = createClient(PriorityService, connectTransport);
export const taskStatuses = createClient(StatusService, connectTransport);
export const taskServiceRoutes = createClient(ServiceRoutesService, connectTransport);
export const queueCatalog = createClient(QueueService, connectTransport);
export const queueClient = createClient(QueueService, connectTransport);
export const queueAccess = createClient(QueueAccessService, connectTransport);
export const directionAccess = createClient(DirectionAccessService, connectTransport);
export const taskServiceSettings = createClient(ServiceSettingsService, connectTransport);
export const taskCallOptions = { timeoutMs: 5000 };

const taskForms = createClient(ServiceFormService, connectTransport);
export const taskClient = createClient(TaskService, connectTransport);

export function getTaskServiceForm(serviceId: bigint, signal: AbortSignal) {
  return taskForms.getServiceForm({ serviceId }, { ...taskCallOptions, signal });
}

async function collectPages<Item, Cursor>(
  read: (cursor?: Cursor) => Promise<{ items: Item[]; next?: Cursor }>,
): Promise<Item[]> {
  const items: Item[] = [];
  let cursor: Cursor | undefined;

  do {
    const page = await read(cursor);
    items.push(...page.items);
    cursor = page.next;
  } while (cursor !== undefined);

  return items;
}

export function listTaskServiceRooms(signal?: AbortSignal) {
  return collectPages(async (afterId: string = "") => {
    const page = await taskServiceSettings.listAvailableRooms({ afterId }, { ...taskCallOptions, signal });
    return { items: page.rooms, next: page.nextAfterId || undefined };
  });
}

export async function listRequestServices(signal: AbortSignal, roomId: string) {
  let room: ServiceRoom | undefined;
  const services = await collectPages(async (afterId: bigint = 0n) => {
    const page = await taskCatalog.listRequestServices({ afterId, roomId, pageSize: 100 }, { ...taskCallOptions, signal });
    room = page.room;
    return { items: page.services, next: page.nextAfterId || undefined };
  });
  return { services, room };
}

export function listTaskServices(signal: AbortSignal, directionId?: bigint): Promise<Service[]> {
  return collectPages(async (afterId: bigint = 0n) => {
    const page = await taskCatalog.listServices(
      { afterId, pageSize: 100, directionId },
      { ...taskCallOptions, signal },
    );
    return { items: page.services, next: page.nextAfterId || undefined };
  });
}

export function listTaskDirections(signal: AbortSignal) {
  return collectPages(async (afterId: bigint = 0n) => {
    const page = await taskDirections.listDirections(
      { afterId, pageSize: 100 },
      { ...taskCallOptions, signal },
    );
    return { items: page.directions, next: page.nextAfterId || undefined };
  });
}

export function listTaskQueues(signal: AbortSignal, active?: boolean) {
  return collectPages(async (afterCode: string = "") => {
    const page = await queueCatalog.listQueues({ afterCode, pageSize: 100, active }, { ...taskCallOptions, signal });
    return { items: page.queues, next: page.nextAfterCode || undefined };
  });
}

export function listMyQueues(signal: AbortSignal, active?: boolean) {
  return collectPages(async (afterCode?: string) => {
    const page = await queueClient.listMyQueues({ afterCode, active }, { ...taskCallOptions, signal });
    return { items: page.queues, next: page.nextAfterCode || undefined };
  });
}

export function listQueueViewers(queueCode: string, signal: AbortSignal) {
  return collectPages(async (afterUserUuid: string = "") => {
    const page = await queueAccess.listQueueViewAccess(
      { queueCode, afterUserUuid, pageSize: 100 },
      { ...taskCallOptions, signal },
    );
    return { items: page.userUuids, next: page.nextAfterUserUuid || undefined };
  });
}

export function listDirectionUsers(directionId: bigint, role: DirectionAccessRole, signal: AbortSignal) {
  return collectPages(async (afterUserUuid: string = "") => {
    const page = await directionAccess.listDirectionAccess(
      { directionId, role, afterUserUuid, pageSize: 100 },
      { ...taskCallOptions, signal },
    );
    return { items: page.userUuids, next: page.nextAfterUserUuid || undefined };
  });
}

export type EligibleAssigneeOption = Pick<EligibleAssignee, "userUuid" | "fullName" | "openTasks">;

export function listEligibleAssignees(uuid: string, signal: AbortSignal) {
  return collectPages<EligibleAssigneeOption, string>(async (afterUserUuid = "") => {
    const page = await taskClient.listEligibleAssignees({ uuid, afterUserUuid }, { ...taskCallOptions, signal });
    const items = page.assignees.length
      ? page.assignees
      : page.userUuids.map((userUuid) => ({ userUuid, fullName: "", openTasks: 0 }));
    return { items, next: page.nextAfterUserUuid || undefined };
  });
}

export function listTransferTargets(uuid: string, signal: AbortSignal) {
  return collectPages(async (afterCode: string = "") => {
    const page = await taskClient.listTransferTargets({ uuid, afterCode }, { ...taskCallOptions, signal });
    return { items: page.queues, next: page.nextAfterCode || undefined };
  });
}

export function listTaskStatuses(signal: AbortSignal, active?: boolean) {
  return collectPages(async (after?: StatusCursor) => {
    const page = await taskStatuses.listStatuses(
      { after, pageSize: 100, active },
      { ...taskCallOptions, signal },
    );
    return { items: page.statuses, next: page.nextCursor };
  });
}

export function listTaskPriorities(signal: AbortSignal, active?: boolean) {
  return collectPages(async (after?: PriorityCursor) => {
    const page = await taskPriorities.listPriorities(
      { after, pageSize: 100, active },
      { ...taskCallOptions, signal },
    );
    return { items: page.priorities, next: page.nextCursor };
  });
}
