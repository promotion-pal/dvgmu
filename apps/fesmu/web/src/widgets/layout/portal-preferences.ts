import { useEffect, useState } from "react";
import { createClient } from "@connectrpc/connect";
import type { UserRole } from "@fesmu/contract/fesmu/enum/v1/user.enum_pb";
import { UserService } from "@fesmu/contract/fesmu/service/v1/user.service_pb";
import { connectTransport } from "@/shared/config/api";

const client = createClient(UserService, connectTransport);
type Lists = { favorites?: string[]; quickActions?: string[] };
type Changes = { favorites?: Record<string, boolean>; quickActions?: string[] };
type State = { key: string; lists: Lists; loading?: boolean; failed?: boolean; pending?: Changes };

export function applyFavoriteChanges(urls: string[], changes: Record<string, boolean>) {
  const next = new Set(urls);
  for (const [url, selected] of Object.entries(changes)) {
    if (selected) next.add(url);
    else next.delete(url);
  }
  return [...next];
}

const channel = typeof window !== "undefined" && typeof BroadcastChannel !== "undefined"
  ? new BroadcastChannel("fesmu-portal-preferences")
  : undefined;

async function request(expectedUuid: string, role: UserRole, lists: Lists, initializeOnly = false) {
  const result = await client.portalPreferences({
    expectedUuid, role, initializeOnly,
    favorites: lists.favorites && { urls: lists.favorites },
    quickActions: lists.quickActions && { urls: lists.quickActions },
  }, { timeoutMs: 10000 });
  return { favorites: result.favorites?.urls, quickActions: result.quickActions?.urls };
}

// Serialize rapid clicks, including writes still in flight when the user changes roles.
const queues = new Map<string, Promise<void>>();
function sync(key: string, run: () => Promise<Lists>) {
  const result = (queues.get(key) ?? Promise.resolve()).then(() => navigator.locks?.request(key, run) ?? run());
  const done = result.then(() => {}, () => {});
  queues.set(key, done);
  void done.then(() => { if (queues.get(key) === done) queues.delete(key); });
  return result;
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

export function usePortalPreferences(key: string, uuid: string, role: UserRole, normalize: (urls?: string[]) => string[]) {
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
    const refresh = (event: MessageEvent) => {
      if (event.data === key) setAttempt(n => n + 1);
    };
    channel?.addEventListener("message", refresh);
    void sync(key, () => request(uuid, role, legacy, true)).then(lists => {
      if (!active) return;
      setState(prev => prev?.key === key && prev.pending ? prev : { key, lists });
      try {
        localStorage.removeItem(key + ":favorites");
        localStorage.removeItem(key + ":quick-actions");
      } catch {
        // A later import cannot replace existing database values.
      }
    }, () => {
      if (active) setState(prev => prev?.key === key && prev.pending
        ? prev : { key, lists: prev?.key === key ? prev.lists : legacy, failed: true });
    });
    return () => {
      active = false;
      channel?.removeEventListener("message", refresh);
    };
  }, [key, uuid, role, enabled, attempt]);

  function update(change: Changes) {
    if (!enabled || !current || current.loading) return;
    const pending = { ...current.pending, ...change };
    const lists = { ...current.lists };
    if (change.favorites) {
      pending.favorites = { ...current.pending?.favorites, ...change.favorites };
      lists.favorites = applyFavoriteChanges(normalize(lists.favorites), change.favorites);
    }
    if (change.quickActions) lists.quickActions = change.quickActions;
    setState({ key, lists, pending });
    void sync(key, async () => {
      const next: Lists = { quickActions: pending.quickActions };
      if (pending.favorites) {
        const latest = await request(uuid, role, {});
        next.favorites = applyFavoriteChanges(normalize(latest.favorites), pending.favorites);
      }
      const saved = await request(uuid, role, next);
      channel?.postMessage(key);
      return saved;
    }).then(saved => {
      setState(prev => prev?.pending === pending ? { key, lists: saved } : prev);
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
