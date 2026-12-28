import { createClient } from "@connectrpc/connect";
import { DormitoryService } from "@fesmu/contract/dormitory/service/dormitory.service_pb";
import type { AccessRequest, AccessRequestableGroupsFetchResponse } from "@fesmu/contract/dormitory/service/dormitory.service_pb";
import { ENV } from "@/shared/config/env";
import { createAuthenticatedTransport } from "@/shared/lib/connect-transport";

const client = createClient(DormitoryService, createAuthenticatedTransport(ENV.DORMITORY));

export function fetchEmployeeDutyRequestableGroups(): Promise<AccessRequestableGroupsFetchResponse["groups"]> {
  return client.accessRequestableGroupsFetch({}).then((response) => response.groups);
}

export function fetchDutyAccessRequests(includeAll = false): Promise<AccessRequest[]> {
  return client.accessRequestsFetch({ includeAll }).then((response) => response.requests);
}

export function createDutyAccessRequest(groupId: bigint, reason: string): Promise<AccessRequest> {
  return client.accessRequestCreate({ groupId, reason }).then((response) => {
    if (!response.request) throw new Error("Сервер не вернул созданную заявку");
    return response.request;
  });
}

export function reviewDutyAccessRequest(input: { id: bigint; approve: boolean; comment: string }): Promise<AccessRequest> {
  return client.accessRequestReview(input).then((response) => {
    if (!response.request) throw new Error("Сервер не вернул результат рассмотрения");
    return response.request;
  });
}
