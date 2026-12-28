import { createContext, useContext, useEffect } from "react";
import { createStore, useStore } from "zustand";
import { createClient } from "@connectrpc/connect";
import { timestampNow, timestampDate, type Timestamp } from "@bufbuild/protobuf/wkt";
import { InboxService, type InboxItem } from "@fesmu/contract/notification/service/inbox.service_pb";
import { ENV } from "@/shared/config/env";
import { createAuthenticatedTransport } from "@/shared/lib/connect-transport";

const client = createClient(InboxService, createAuthenticatedTransport(ENV.NOTIFICATIONS));
export type HistoryView = "all" | "unread" | "archive";
type View = "preview" | HistoryView;
type Feed = {
  items: InboxItem[];
  through: bigint;
  next: bigint;
  loading?: boolean;
  failed?: boolean;
};
type State = {
  feeds: Record<View, Feed>;
  count?: bigint;
  saving?: boolean;
  saveFailed?: boolean;
  offline?: boolean;
};
const empty: Feed = { items: [], through: 0n, next: 0n, loading: false, failed: false };

// Each mounted cabinet owns a separate store and its in-flight requests.
export function createInbox() {
  const store = createStore<State>(() => ({ feeds: { preview: empty, all: empty, unread: empty, archive: empty } }));
  const requests = new Map<string, AbortController>();
  const visible = new Set<View>();
  let version = 0;
  let nextArchive = 0;
  let archiveTimer: number | undefined;

  // A read item expiring changes the lists without changing the badge.
  function scheduleArchive(next?: Timestamp) {
    const at = next ? timestampDate(next).getTime() : 0;
    const changed = nextArchive !== at;
    nextArchive = at;
    window.clearTimeout(archiveTimer);
    const delay = at - Date.now();
    // The regular poll covers longer waits and clock skew.
    if (delay > 0 && delay <= 60_000) {
      archiveTimer = window.setTimeout(refresh, delay + 100);
    }
    return changed;
  }

  function start(key: string) {
    requests.get(key)?.abort();
    const controller = new AbortController();
    requests.set(key, controller);
    return controller.signal;
  }
  function update(view: View, patch: Partial<Feed>) {
    store.setState(({ feeds }) => ({ feeds: { ...feeds, [view]: { ...feeds[view], ...patch } } }));
  }
  async function load(view: View, more = false) {
    const current = store.getState().feeds[view];
    const signal = start(view);
    const revision = ++version;
    update(view, { loading: true, failed: false });
    try {
      const page = await client.inboxFetch({
        limit: view === "preview" ? 5 : 25,
        unreadOnly: view === "unread",
        archived: view === "archive",
        beforeId: more ? current.next : 0n,
      }, { signal, timeoutMs: 10000 });
      if (signal.aborted) return;
      update(view, {
        items: more ? current.items.concat(page.items) : page.items,
        through: more ? current.through : page.throughId,
        next: page.nextBeforeId, loading: false,
      });
      if (revision === version) {
        const changed = scheduleArchive(page.nextArchiveAt) || store.getState().count !== page.unread;
        store.setState({ count: page.unread, offline: false });
        if (changed) for (const other of visible) {
          if (other !== view && !store.getState().feeds[other].loading) void load(other);
        }
      }
    } catch {
      if (!signal.aborted) update(view, { loading: false, failed: true });
    }
  }
  async function refresh() {
    if (document.hidden || store.getState().saving) return;
    const signal = start("count");
    const revision = ++version;
    try {
      const result = await client.unreadFetch({}, { signal, timeoutMs: 10000 });
      if (signal.aborted || revision !== version) return;
      const changed = scheduleArchive(result.nextArchiveAt) || store.getState().count !== result.unread;
      store.setState({ count: result.unread, offline: false });
      if (changed) for (const view of visible) void load(view);
    } catch {
      if (!signal.aborted && revision === version) store.setState({ offline: true });
    }
  }
  async function mark(id: bigint, all = false) {
    if (!id || store.getState().saving) return false;
    const signal = start("write");
    store.setState({ saving: true, saveFailed: false });
    try {
      const options = { signal, timeoutMs: 10000 };
      const result = all
        ? await client.markAllRead({ throughId: id }, options)
        : await client.markRead({ id }, options);
      if (signal.aborted) return false;
      version++;
      const readAt = timestampNow();
      const previous = store.getState().count;
      const concurrent = scheduleArchive(result.nextArchiveAt) || (previous !== undefined && result.unread !== previous - 1n);
      store.setState({ count: result.unread, saving: false, offline: false });
      for (const view of visible) {
        const feed = store.getState().feeds[view];
        if (feed.loading || all || concurrent) {
          void load(view);
          continue;
        }
        const items = view === "unread"
          ? feed.items.filter((item) => item.id !== id)
          : feed.items.map((item) => item.id === id ? { ...item, readAt } : item);
        update(view, { items });
        if (!items.length && feed.next) void load(view);
      }
      return true;
    } catch {
      if (!signal.aborted) store.setState({ saving: false, saveFailed: true });
      return false;
    }
  }
  return {
    store, mark, load, refresh,
    watch(view: View) {
      visible.add(view);
      void load(view);
      return () => {
        visible.delete(view);
        requests.get(view)?.abort();
        update(view, empty);
      };
    },
    connect() {
      void refresh();
      const timer = window.setInterval(refresh, 60_000);
      document.addEventListener("visibilitychange", refresh);
      return () => {
        window.clearInterval(timer);
        window.clearTimeout(archiveTimer);
        document.removeEventListener("visibilitychange", refresh);
        for (const request of requests.values()) request.abort();
      };
    },
  };
}

export const InboxContext = createContext<ReturnType<typeof createInbox> | null>(null);
export function useInbox(view?: View) {
  const session = useContext(InboxContext);
  if (!session) throw new Error("Missing inbox provider");
  const state = useStore(session.store);
  useEffect(() => view && session.watch(view), [session, view]);
  return { ...state, ...session };
}
