import { Code, ConnectError } from "@connectrpc/connect";
import type { Queue } from "@fesmu/contract/tasks/entity/queue_pb";
import { useEffect, useState, type FormEvent } from "react";
import { listTransferTargets } from "@/features/tasks/api";
import { Button } from "@/shared/ui/button";
import { Textarea } from "@/shared/ui/textarea";
import { dictionaryCard, selectClass } from "./dictionary-shared";

type Targets =
  | { status: "loading" | "hidden" | "error" }
  | { status: "ready"; queues: Queue[] };

export function TaskTransfer({ uuid, pending, onTransfer }: {
  uuid: string;
  pending: boolean;
  onTransfer: (queueCode: string, reason: string) => void;
}) {
  const [targets, setTargets] = useState<Targets>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [queueCode, setQueueCode] = useState("");
  const [reason, setReason] = useState("");
  const trimmedReason = reason.trim();
  const reasonLength = [...trimmedReason].length;
  const valid = queueCode && reasonLength > 0 && reasonLength <= 4000 && !trimmedReason.includes("\x00");

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    listTransferTargets(uuid, signal).then(
      (queues) => {
        if (!signal.aborted) setTargets({ status: "ready", queues });
      },
      (error: unknown) => {
        if (signal.aborted) return;
        const { code } = ConnectError.from(error);
        const hidden = code === Code.NotFound || code === Code.PermissionDenied || code === Code.FailedPrecondition;
        setTargets({ status: hidden ? "hidden" : "error" });
      },
    );
    return () => controller.abort();
  }, [uuid, attempt]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (valid && !pending) onTransfer(queueCode, trimmedReason);
  }

  if (targets.status === "hidden" || targets.status === "loading") return null;
  if (targets.status !== "ready") {
    return (
      <section className={`${dictionaryCard} space-y-2`}>
        <p role="alert" className="text-sm text-destructive">Не удалось загрузить очереди для передачи.</p>
        <Button variant="outline" size="sm" onClick={() => {
          setTargets({ status: "loading" });
          setAttempt((count) => count + 1);
        }}>Повторить</Button>
      </section>
    );
  }

  return (
    <section aria-labelledby="queue-task-transfer" className={`${dictionaryCard} space-y-3`}>
      <h2 id="queue-task-transfer" className="text-lg font-semibold">Передача заявки</h2>
      {targets.queues.length ? (
        <form className="grid max-w-lg gap-3" onSubmit={submit}>
          <label className="grid gap-1.5 text-sm font-medium">
            Целевая очередь
            <select className={selectClass} value={queueCode} required disabled={pending}
              onChange={({ target }) => setQueueCode(target.value)}>
              <option value="">Выберите очередь</option>
              {targets.queues.map(({ code, name }) => <option key={code} value={code}>{name}</option>)}
            </select>
          </label>
          <label className="grid gap-1.5 text-sm font-medium">
            Причина передачи
            <Textarea value={reason} required disabled={pending}
              onChange={({ target }) => setReason(target.value)} />
          </label>
          {reasonLength > 4000 && (
            <p role="alert" className="text-sm text-destructive">Причина должна содержать не больше 4000 символов.</p>
          )}
          <Button type="submit" disabled={!valid || pending} className="w-fit">
            {pending ? "Передаём…" : "Передать"}
          </Button>
        </form>
      ) : (
        <p className="text-sm text-muted-foreground">Для этой услуги нет других разрешённых очередей.</p>
      )}
    </section>
  );
}
