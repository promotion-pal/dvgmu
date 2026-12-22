import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { Notice } from "@fesmu/contract/notification/service/center.service_pb";
import { Code, ConnectError } from "@connectrpc/connect";

const changeEvent = "notifications:changed";
const updates = typeof window !== "undefined" && typeof BroadcastChannel !== "undefined"
  ? new BroadcastChannel(changeEvent) : undefined;

export function refreshInbox() {
  window.dispatchEvent(new Event(changeEvent));
  updates?.postMessage(null);
}

interface QueryState<T> {
  data?: T;
  error?: ConnectError;
  busy: boolean;
}

export function useInboxQuery<T>(request: (signal: AbortSignal) => Promise<T>, live = true, key = "") {
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<QueryState<T> & { key: string }>({ key, busy: true });
  const load = useEffectEvent(request);

  useEffect(() => {
    let current: AbortController | undefined;
    const fetch = async () => {
      current?.abort();
      current = new AbortController();
      const { signal } = current;
      setResult((prev) => ({ key, data: prev.key === key ? prev.data : undefined, busy: true }));
      try {
        const data = await load(signal);
        if (!signal.aborted) setResult({ key, data, busy: false });
      } catch (cause) {
        if (signal.aborted) return;
        const error = ConnectError.from(cause);
        const clear = [Code.Unauthenticated, Code.PermissionDenied, Code.NotFound, Code.FailedPrecondition].includes(error.code);
        setResult((prev) => ({ key, data: clear || prev.key !== key ? undefined : prev.data, busy: false, error }));
      }
    };
    const visible = () => {
      if (!document.hidden) void fetch();
    };
    void fetch();
    if (!live) return () => current?.abort();
    const timer = window.setInterval(visible, 60_000);
    updates?.addEventListener("message", visible);
    document.addEventListener("visibilitychange", visible);
    window.addEventListener(changeEvent, visible);
    return () => {
      window.clearInterval(timer);
      updates?.removeEventListener("message", visible);
      window.removeEventListener(changeEvent, visible);
      document.removeEventListener("visibilitychange", visible);
      current?.abort();
    };
  }, [live, revision, key]);

  const state: QueryState<T> = result.key === key ? result : { busy: true };
  const replace = (data: T) => setResult({ key, busy: false, data });
  return { ...state, replace, retry: () => setRevision((value) => value + 1) };
}

export function useNoticeTime(notice: Notice | undefined, fetchedAt: number) {
  const [tick, setTick] = useState(0);
  const now = Math.max(fetchedAt, tick);
  const due = Number(notice?.content?.dueAt ?? 0n) * 1000;
  const expires = Number(notice?.content?.expiresAt ?? 0n) * 1000;
  const next = Math.min(due > now ? due : Infinity, expires > now ? expires : Infinity);
  useEffect(() => {
    if (!Number.isFinite(next)) return;
    const delay = Math.min(2_147_483_647, Math.max(0, next - Date.now()));
    const timer = window.setTimeout(() => setTick(Date.now()), delay);
    return () => window.clearTimeout(timer);
  }, [next, tick]);
  return now;
}

export function useInboxAction() {
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = async (execute: () => Promise<unknown>) => {
    if (lock.current) return;
    lock.current = true;
    setError("");
    setBusy(true);
    try {
      await execute();
      refreshInbox();
    } catch (cause) {
      const { code } = ConnectError.from(cause);
      setError([Code.NotFound, Code.FailedPrecondition, Code.PermissionDenied].includes(code)
        ? "Действие больше недоступно. Обновите уведомления."
        : "Изменения не сохранены. Повторите попытку.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  return { busy, error, run };
}
