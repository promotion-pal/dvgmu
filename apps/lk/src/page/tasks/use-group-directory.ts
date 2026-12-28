import { useEffect, useState } from "react";
import { createClient } from "@connectrpc/connect";
import { UserService } from "@fesmu/contract/mdm/service/user.service_pb";
import { ENV } from "@/shared/config/env";
import { createAuthenticatedTransport } from "@/shared/lib/connect-transport";

const mdm = createClient(UserService, createAuthenticatedTransport(ENV.MDM));
export const groupAccessUrl = ENV.TASKS + "/task-group-access";
export type Target = { groupId?: string; userUuid?: string };
export type Grant = Target & {
  scope: string; role: string; expiresAt: string | null; reason: string;
  grantedBy?: string; grantedAt?: string; source: "legacy" | "group" | "individual"; synced: boolean; expired: boolean;
};
type Details = {
  groups: Grant[]; exceptions: Grant[];
  effective: { groupId?: string; userUuid: string; scope: string; role: string }[];
};

export function useGroupDirectory() {
  const [groups, setGroups] = useState(new Map<string, string>());
  const [details, setDetails] = useState<Details>();
  const [loadError, setLoadError] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number;
    async function load() {
      try {
        const [directory, response] = await Promise.all([
          mdm.permissionGroupsFetch({}, { signal }),
          fetch(groupAccessUrl + "?details=1", { credentials: "include", signal }),
        ]);
        if (!response.ok) throw Error();
        const data: Details = await response.json();
        if (!data.effective || signal.aborted) {
          if (!signal.aborted) setLoadError(true);
          return;
        }
        setGroups(new Map(directory.groups.map(g => [String(g.id), g.name])));
        setDetails(data);
        setLoadError(false);
        timer = window.setTimeout(load, 15000);
      } catch {
        if (!signal.aborted) setLoadError(true);
      }
    }
    void load();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [revision]);

  return { groups, details, loadError, setRevision };
}
