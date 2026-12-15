import { GroupAccess } from "./group-access";
import { useCallback } from "react";
import { listQueueViewers, queueAccess, taskCallOptions } from "@/features/tasks/api";
import { UserAccessList } from "./user-access-list";
import { useAccessDirectory } from "./use-access-directory";

export function QueueViewAccess({ queueCode }: { queueCode: string }) {
  const directoryState = useAccessDirectory();
  const load = useCallback((signal: AbortSignal) => listQueueViewers(queueCode, signal), [queueCode]);

  return (
    <>
    <GroupAccess scope={queueCode} role="view" />
    <UserAccessList
      directoryState={directoryState}
      title="У кого есть доступ"
      emptyMessage="Права просмотра ещё никому не выданы."
      load={load}
      change={(userUuid, action) => {
        const request = { queueCode, userUuid };
        return action === "grant"
          ? queueAccess.grantQueueViewAccess(request, taskCallOptions)
          : queueAccess.revokeQueueViewAccess(request, taskCallOptions);
      }}
    />
    </>
  );
}
