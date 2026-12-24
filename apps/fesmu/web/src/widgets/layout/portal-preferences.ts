import { useEffect, useState } from "react";
import { createClient } from "@connectrpc/connect";
import type { UserRole } from "@fesmu/contract/fesmu/enum/v1/user.enum_pb";
import { UserService } from "@fesmu/contract/fesmu/service/v1/user.service_pb";
import { connectTransport } from "@/shared/config/api";

const client = createClient(UserService, connectTransport);
type Lists = { favorites?: string[]; quickActions?: string[] };
type State = { key: string; lists: Lists; loading?: boolean; failed?: boolean; pending?: Lists };

// Serialize rapid clicks, including writes still in flight when the user changes roles.
const queues = new Map<string, Promise<void>>();
function sync(key: string, expectedUuid: string, role: UserRole, lists: Lists, initializeOnly: boolean) {
  const request = (queues.get(key) ?? Promise.resolve()).then(() => client.portalPreferences({
    expectedUuid, role, initializeOnly,
    favorites: lists.favorites && { urls: lists.favorites },
    quickActions: lists.quickActions && { urls: lists.quickActions },
  }, { timeoutMs: 10000 }));
  const done = request.then(() => {}, () => {});
  queues.set(key, done);
  void done.then(() => { if (queues.get(key) === done) queues.delete(key); });
  return request;
}

function legacyList(key: string, limit: number) {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    if (Array.isArray(value) && value.every(url => typeof url === "string" && url.startsWith("/lk/") &&
      url.length <= 512 && !/[\\\r\n]/.test(url) && !url.includes(String.fromCharCode(0)))) {
      return [...new Set<string>(value)].slice(0, limit);
    }
  } catch {
    // Storage can be disabled or contain a value from an older portal.
  }
}

export function usePortalPreferences(key: string, uuid: string, role: UserRole) {
  const [state, setState] = useState<State>();
  const [attempt, setAttempt] = useState(0);
  const enabled = !!uuid;
  const current = state?.key === key ? state : undefined;

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const legacy = {
      favorites: legacyList(key + ":favorites", 200),
      quickActions: legacyList(key + ":quick-actions", 3),
    };
    void sync(key, uuid, role, legacy, true).then(result => {
      if (!active) return;
      setState({ key, lists: { favorites: result.favorites?.urls, quickActions: result.quickActions?.urls } });
      try {
        localStorage.removeItem(key + ":favorites");
        localStorage.removeItem(key + ":quick-actions");
      } catch {
        // A later import cannot replace existing database values.
      }
    }, () => {
      if (active) setState({ key, lists: legacy, failed: true });
    });
    return () => { active = false; };
  }, [key, uuid, role, enabled, attempt]);

  function update(change: Lists) {
    if (!enabled || !current || current.loading) return;
    const pending = { ...current.pending, ...change };
    const lists = { ...current.lists, ...change };
    setState({ key, lists, pending });
    void sync(key, uuid, role, pending, false).then(result => {
      setState(prev => prev?.pending === pending
        ? { key, lists: { favorites: result.favorites?.urls, quickActions: result.quickActions?.urls } }
        : prev);
    }, () => {
      setState(prev => prev?.pending === pending ? { ...prev, failed: true } : prev);
    });
  }

  return {
    ...current?.lists,
    ready: enabled && !!current && !current.loading && (!current.failed || !!current.pending),
    saving: !!current?.pending,
    failed: current?.failed,
    retry() {
      if (current?.pending) update(current.pending);
      else {
        setState({ key, lists: {}, loading: true });
        setAttempt(n => n + 1);
      }
    },
    update,
  };
}
