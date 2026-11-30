import { Code, ConnectError } from "@connectrpc/connect";
import { useState } from "react";

export function useTaskAction(refresh: () => void) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function run(action: () => Promise<unknown>, fallback: string) {
    if (pending) return;
    setPending(true);
    setError("");
    try {
      await action();
      refresh();
    } catch (cause) {
      const rpcError = ConnectError.from(cause);
      if (rpcError.code === Code.Aborted) {
        setError("Заявку уже изменили. Проверьте актуальные данные карточки.");
        refresh();
      } else {
        setError(rpcError.code === Code.FailedPrecondition ? rpcError.rawMessage || fallback : fallback);
      }
    } finally {
      setPending(false);
    }
  }

  return { pending, error, run };
}
