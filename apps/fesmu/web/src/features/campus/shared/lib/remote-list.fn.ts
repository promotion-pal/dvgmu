import { useCallback, useEffect, useState } from "react";

export function useRemoteList<T>(fetchItems: (signal: AbortSignal) => Promise<T[]>) {
  const [version, setVersion] = useState(0);
  const [result, setResult] = useState<{ version: number; items: T[]; error: boolean }>();
  const reload = useCallback(() => setVersion((previous) => previous + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    fetchItems(signal).then(
      (items) => { if (!signal.aborted) setResult({ version, items, error: false }); },
      () => { if (!signal.aborted) setResult({ version, items: [], error: true }); },
    );
    return () => controller.abort();
  }, [fetchItems, version]);

  return {
    items: result?.items ?? [],
    loading: result?.version !== version,
    error: result?.version === version && result.error,
    reload,
  };
}
