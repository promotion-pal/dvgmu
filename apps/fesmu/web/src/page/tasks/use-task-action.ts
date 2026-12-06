import { Code, ConnectError } from "@connectrpc/connect";
import { useEffect, useRef, useState } from "react";

export function useTaskAction(refresh: () => void) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const mounted = useRef(false);
  const inFlight = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  async function run(action: () => Promise<unknown>, fallback: string, onSuccess = refresh) {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setError("");
    try {
      await action();
      if (mounted.current) onSuccess();
    } catch (cause) {
      if (!mounted.current) return;
      const rpcError = ConnectError.from(cause);
      if (rpcError.code === Code.Aborted) {
        setError("Заявку уже изменили. Проверьте актуальные данные карточки.");
        refresh();
      } else {
        setError(rpcError.code === Code.FailedPrecondition ? rpcError.rawMessage || fallback : fallback);
      }
    } finally {
      inFlight.current = false;
      if (mounted.current) setPending(false);
    }
  }

  return { pending, error, run };
}
