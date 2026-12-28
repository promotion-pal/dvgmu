import { Code, ConnectError } from "@connectrpc/connect";
import { useEffect, useState } from "react";
import { taskCallOptions, taskClient } from "./api";

type Preview = { key: string } & (
  | { status: "ready"; code: string; name: string }
  | { status: "waiting" }
  | { status: "error"; message: string }
);

export function useTaskRecipient(serviceId: bigint, delegated: boolean, applicant: string, choices: Record<string, string>) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<Preview>();
  const applicantUuid = delegated ? applicant : "";
  const key = delegated && !applicant ? "" : `${serviceId}:${applicantUuid}:${attempt}:${JSON.stringify(choices)}`;
  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    const signal = controller.signal;
    taskClient.previewTaskRecipient({ serviceId, applicantUuid, choices }, { ...taskCallOptions, signal }).then(
      ({ queueCode, queueName, waitingForChoice }) => {
        if (waitingForChoice) {
          if (!signal.aborted) setResult({ key, status: "waiting" });
          return;
        }
        if (!signal.aborted) setResult({ key, status: "ready", code: queueCode, name: queueName });
      },
      (error: unknown) => {
        if (signal.aborted) return;
        const { code, rawMessage } = ConnectError.from(error);
        const message = code === Code.PermissionDenied
          ? "Проверьте доступ заявителя к услуге."
          : rawMessage === "required route unavailable"
            ? "Отправка временно недоступна. Не удалось определить получателя. Обратитесь к администратору услуги."
            : "Не удалось проверить получателя.";
        setResult({ key, status: "error", message });
      },
    );
    return () => controller.abort();
  }, [key, serviceId, applicantUuid, choices]);
  return {
    recipient: result?.key === key ? result : undefined,
    waitingForApplicant: !key,
    refreshRecipient: () => setAttempt((value) => value + 1),
  };
}
