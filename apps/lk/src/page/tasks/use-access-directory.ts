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

export function executorName(key: string, users: ReadonlyMap<string, User>, groups: ReadonlyMap<string, string>) {
  if (key.startsWith("group:")) return groups.get(key.slice(6)) ?? "Группа № " + key.slice(6);
  const u = users.get(key);
  return u ? [u.lastName, u.firstName, u.patronymic].filter(Boolean).join(" ") || u.email : "Сотрудник";
}
