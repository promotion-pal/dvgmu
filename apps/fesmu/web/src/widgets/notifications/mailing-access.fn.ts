import { createContext, useContext } from "react";
import type { Access } from "@fesmu/contract/notification/service/center.service_pb";
import { canSend } from "./admin/admin.api";
import type { useInboxQuery } from "./notifications.fn";

export const MailingAccess = createContext<ReturnType<typeof useInboxQuery<Access>> | null>(null);

export function useCanSendMailings() {
  return canSend(useContext(MailingAccess)?.data);
}
