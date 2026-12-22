import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Code, ConnectError } from "@connectrpc/connect";

function errorMessage(error: unknown) {
  const { code, rawMessage } = ConnectError.from(error);
  if (code === Code.PermissionDenied) return "Нет доступа. Проверьте права на эту аудиторию.";
  if (code === Code.Unauthenticated) return "Сессия истекла. Войдите в портал заново.";
  if (code === Code.NotFound) return "Запись не найдена или больше недоступна.";
  if (code === Code.Aborted) return "Данные изменились. Обновите страницу перед продолжением.";
  if ([Code.InvalidArgument, Code.FailedPrecondition, Code.AlreadyExists, Code.ResourceExhausted].includes(code)) {
    return rawMessage;
  }
  return "Не удалось выполнить запрос. Повторите попытку.";
}

export function useAdminQuery<T>(key: string, fetch: (signal: AbortSignal) => Promise<T>, delay = 0) {
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{ key: string; revision: number; data?: T; error?: string }>();
  const load = useEffectEvent(fetch);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const data = await load(controller.signal);
        if (!controller.signal.aborted) setResult({ key, revision, data });
      } catch (error) {
        if (!controller.signal.aborted) setResult({ key, revision, error: errorMessage(error) });
      }
    }, delay);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [key, revision, delay]);

  const current = result?.key === key ? result : undefined;
  return {
    data: current?.data,
    error: current?.error,
    busy: current?.revision !== revision,
    refresh: () => setRevision((value) => value + 1),
  };
}

export function useAdminAction() {
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = async (action: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  return { busy, error, run };
}
