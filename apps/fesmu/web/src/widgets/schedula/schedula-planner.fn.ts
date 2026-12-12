import { useEffect, useState } from "react";
import { ConnectError } from "@connectrpc/connect";

export function usePlannerQuery<I, O>(method: (input: I, options: { signal: AbortSignal }) => Promise<O>, request: I | undefined, version = 0) {
    const key = JSON.stringify(request);
    const [state, setState] = useState<{ key: string; version: number; data?: O; error?: string }>();
    useEffect(() => {
        if (key === undefined) return;
        const controller = new AbortController();
        method(JSON.parse(key), { signal: controller.signal }).then(data => {
            if (!controller.signal.aborted) setState({ key, version, data });
        }, cause => {
            if (controller.signal.aborted) return;
            const error = ConnectError.from(cause);
            setState({ key, version, error: error.rawMessage || error.message });
        });
        return () => controller.abort();
    }, [method, key, version]);
    return state && state.key === key && (state.version === version || state.data !== undefined) ? state : undefined;
}
