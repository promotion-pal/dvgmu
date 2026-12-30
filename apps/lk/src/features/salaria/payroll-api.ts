import { useEffect, useState } from "react";
import { Code, ConnectError, createClient } from "@connectrpc/connect";
import { SalariaService } from "@fesmu/contract/fesmu/salaria/v1/salaria_pb";
import { connectTransport } from "@/features/salaria/transport";

export const payrollClient = createClient(SalariaService, connectTransport);

type RequestState<T> =
  | { status: "loading" }
  | { status: "ready"; data: T }
  | { status: "denied" | "missing" | "error" };

export function payrollDenied(error: unknown) {
  const { code } = ConnectError.from(error);
  return code === Code.PermissionDenied || code === Code.Unauthenticated;
}

export function usePayrollRequest<T>(load: (signal: AbortSignal) => Promise<T>, generation = 0): RequestState<T> {
  const [result, setResult] = useState<{ load: typeof load; generation: number; state: RequestState<T> }>();
  useEffect(() => {
    const controller = new AbortController();
    const finish = (state: RequestState<T>) => {
      if (!controller.signal.aborted) setResult({ load, generation, state });
    };
    load(controller.signal).then(
      (data) => finish({ status: "ready", data }),
      (error: unknown) => finish({
        status: payrollDenied(error) ? "denied" : ConnectError.from(error).code === Code.NotFound ? "missing" : "error",
      }),
    );
    return () => controller.abort();
  }, [load, generation]);
  return result?.load === load && result.generation === generation ? result.state : { status: "loading" };
}
