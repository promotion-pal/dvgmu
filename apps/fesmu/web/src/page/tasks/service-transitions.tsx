import { Code, ConnectError } from "@connectrpc/connect";
import type { Status } from "@fesmu/contract/tasks/entity/status_pb";
import { useCallback, useId, useState, type FormEvent } from "react";
import { taskCallOptions, taskServiceSettings } from "@/features/tasks/api";
import { Button } from "@/shared/ui/button";
import { DictionaryData, dictionaryCard, selectClass } from "./dictionary-shared";

type Transition = { fromStatusId: bigint; toStatusId: bigint };

const transitions = [
  {
    title: "Взятие в работу",
    terminal: false,
    read: taskServiceSettings.getStartTaskTransition,
    update: taskServiceSettings.updateStartTaskTransition,
  },
  {
    title: "Завершение заявки",
    terminal: true,
    read: taskServiceSettings.getCompleteTaskTransition,
    update: taskServiceSettings.updateCompleteTaskTransition,
  },
];

export function ServiceTransitions({ serviceId, statuses }: { serviceId: bigint; statuses: Status[] }) {
  return (
    <section aria-labelledby="task-service-transitions" className={`${dictionaryCard} mt-4 grid gap-3`}>
      <h2 id="task-service-transitions" className="text-lg font-semibold">Переходы статусов</h2>
      {transitions.map((config) => (
        <TransitionSettings key={config.title} config={config} serviceId={serviceId} statuses={statuses} />
      ))}
    </section>
  );
}

function TransitionSettings({ config, serviceId, statuses }: {
  config: typeof transitions[number];
  serviceId: bigint;
  statuses: Status[];
}) {
  const headingId = useId();
  const load = useCallback(
    async (signal: AbortSignal) => (await config.read({ serviceId }, { ...taskCallOptions, signal })).transition,
    [config, serviceId],
  );

  return (
    <div className="grid gap-3 rounded-lg border p-3">
      <h3 id={headingId} className="text-sm font-semibold">{config.title}</h3>
      <DictionaryData load={load}>
        {(transition) => (
          <TransitionForm
            headingId={headingId}
            transition={transition}
            fromStatuses={statuses.filter((status) => status.active && !status.terminal)}
            toStatuses={statuses.filter((status) => status.active && Boolean(status.terminal) === config.terminal)}
            update={async (transition) => (await config.update({ serviceId, transition }, taskCallOptions)).transition}
          />
        )}
      </DictionaryData>
    </div>
  );
}

function TransitionForm({ headingId, transition, fromStatuses, toStatuses, update }: {
  headingId: string;
  transition?: Transition;
  fromStatuses: Status[];
  toStatuses: Status[];
  update: (transition?: Transition) => Promise<Transition | undefined>;
}) {
  const [saved, setSaved] = useState(transition);
  const [from, setFrom] = useState(transition?.fromStatusId ?? 0n);
  const [to, setTo] = useState(transition?.toStatusId ?? 0n);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const valid = from !== to && fromStatuses.some(({ id }) => id === from) && toStatuses.some(({ id }) => id === to);
  const changed = from !== (saved?.fromStatusId ?? 0n) || to !== (saved?.toStatusId ?? 0n);

  async function save(value?: Transition) {
    if (pending) return;
    setPending(true);
    setError("");
    setNotice("");
    try {
      const updated = await update(value);
      setSaved(updated);
      setFrom(updated?.fromStatusId ?? 0n);
      setTo(updated?.toStatusId ?? 0n);
      setNotice(updated ? "Переход сохранён." : "Переход удалён.");
    } catch (cause) {
      const rpcError = ConnectError.from(cause);
      setError(rpcError.code === Code.FailedPrecondition ? rpcError.rawMessage : "Не удалось сохранить переход. Попробуйте ещё раз.");
    } finally {
      setPending(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (valid && changed) void save({ fromStatusId: from, toStatusId: to });
  }

  return (
    <form aria-labelledby={headingId} onSubmit={submit}>
      <fieldset className="grid gap-3" disabled={pending}>
        <div className="grid gap-3 sm:grid-cols-2">
          <StatusSelect label="Исходный статус" statuses={fromStatuses} value={from} onChange={setFrom} />
          <StatusSelect label="Целевой статус" statuses={toStatuses} value={to} onChange={setTo} />
        </div>
        {from !== 0n && from === to && <p className="text-sm text-muted-foreground">Выберите два разных статуса.</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" size="sm" disabled={!valid || !changed}>Сохранить переход</Button>
          {saved && (
            <Button type="button" size="sm" variant="outline" onClick={() => void save()}>
              Удалить переход
            </Button>
          )}
        </div>
      </fieldset>
    </form>
  );
}

function StatusSelect({ label, statuses, value, onChange }: {
  label: string;
  statuses: Status[];
  value: bigint;
  onChange: (value: bigint) => void;
}) {
  return (
    <label className="grid min-w-0 gap-1.5 text-sm font-medium">
      {label}
      <select className={selectClass} value={String(value)} onChange={({ target }) => onChange(BigInt(target.value))}>
        <option value="0">{statuses.length ? "Выберите статус" : "Нет подходящих активных статусов"}</option>
        {value !== 0n && !statuses.some(({ id }) => id === value) && (
          <option value={String(value)} disabled>Статус № {String(value)} недоступен</option>
        )}
        {statuses.map(({ id, name }) => <option key={String(id)} value={String(id)}>{name}</option>)}
      </select>
    </label>
  );
}
