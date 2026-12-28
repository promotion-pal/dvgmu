import { useEffect, useState } from "react";
import { createClient } from "@connectrpc/connect";
import { UserService } from "@fesmu/contract/mdm/service/user.service_pb";
import { connectTransport } from "@/shared/config/api";
import { ENV } from "@/shared/config/env";

const mdm = createClient(UserService, connectTransport);
export const groupAccessUrl = ENV.API + "/task-group-access";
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
    async function load(retry = false) {
      try {
        const [directory, response] = await Promise.all([
          mdm.userPermissionGroupFetch({}, { signal }),
          fetch(groupAccessUrl + "?details=1", { credentials: "include", signal }),
        ]);
        if (!response.ok) throw Error();
        const data: Details = await response.json();
        if (signal.aborted) return;
        if (!Array.isArray(data.effective) || !Array.isArray(data.groups) || !Array.isArray(data.exceptions)) throw Error();
        setGroups(new Map(directory.groups.map(g => [String(g.id), g.name])));
        setDetails(data);
        setLoadError(false);
        timer = window.setTimeout(() => void load(), 15000);
      } catch {
        if (signal.aborted) return;
        if (retry) setLoadError(true);
        timer = window.setTimeout(() => void load(true), retry ? 15000 : 1500);
      }
    }
    void load();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [revision]);

  return { groups, details, loadError, setRevision };
}
