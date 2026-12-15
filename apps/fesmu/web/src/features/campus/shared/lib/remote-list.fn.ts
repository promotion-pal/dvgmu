import { useCallback, useEffect, useRef, useState } from "react";

export interface RemoteListState<T> {
  items: T[];
  loading: boolean;
  error: boolean;
  setItems: React.Dispatch<React.SetStateAction<T[]>>;
  setError: React.Dispatch<React.SetStateAction<boolean>>;
  reload: () => Promise<void>;
}

/** Loads a remote list and shares the standard loading/error/reload lifecycle. */
export function useRemoteList<T>(
  fetchItems: () => Promise<T[]>,
  enabled = true,
): RemoteListState<T> {
  const [items, setItems] = useState<T[]>([]);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState(false);
  const requestId = useRef(0);

  const reload = useCallback(async () => {
    if (!enabled) {
      setLoading(false);
      setError(false);
      return;
    }

    const currentRequestId = ++requestId.current;
    setLoading(true);
    setError(false);

    try {
      const result = await fetchItems();
      if (currentRequestId === requestId.current) setItems(result);
    } catch {
      if (currentRequestId === requestId.current) setError(true);
    } finally {
      if (currentRequestId === requestId.current) setLoading(false);
    }
  }, [enabled, fetchItems]);

  useEffect(() => {
    void reload();
    return () => {
      requestId.current += 1;
    };
  }, [reload]);

  return { items, loading, error, setItems, setError, reload };
}
