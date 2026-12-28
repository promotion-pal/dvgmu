import { createClient } from "@connectrpc/connect";
import type { User } from "@fesmu/contract/mdm/entity/user.entity_pb";
import { UserService } from "@fesmu/contract/mdm/service/user.service_pb";
import { useEffect, useMemo, useState } from "react";
import { taskCallOptions } from "@/features/tasks/api";
import { ENV } from "@/shared/config/env";
import { createAuthenticatedTransport } from "@/shared/lib/connect-transport";

const usersClient = createClient(UserService, createAuthenticatedTransport(ENV.MDM));

export function useAccessDirectory() {
  const [directory, setDirectory] = useState<User[]>();
  const [directoryError, setDirectoryError] = useState(false);
  const [directoryRevision, setDirectoryRevision] = useState(0);
  const users = useMemo(() => new Map(directory?.map((user) => [user.uuid, user])), [directory]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    usersClient.userFetch({}, { ...taskCallOptions, signal }).then(
      ({ users }) => { if (!signal.aborted) setDirectory(users); },
      () => { if (!signal.aborted) setDirectoryError(true); },
    );
    return () => controller.abort();
  }, [directoryRevision]);

  function retryDirectory() {
    setDirectoryError(false);
    setDirectoryRevision((value) => value + 1);
  }

  return { directory, directoryError, retryDirectory, users };
}
