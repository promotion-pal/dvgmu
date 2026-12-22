import { createClient } from "@connectrpc/connect";
import { NotificationCampaignService } from "@fesmu/contract/notification/service/center.service_pb";
import type { Access } from "@fesmu/contract/notification/service/center.service_pb";
import { notificationTransport } from "../notifications.api";

export const campaigns = createClient(NotificationCampaignService, notificationTransport);

export function canSend(access?: Access) {
  return !!(access?.admin || access?.global || access?.departmentIds.length || access?.facultyCodes.length);
}
