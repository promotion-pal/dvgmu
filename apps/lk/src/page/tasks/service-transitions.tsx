import { Code, ConnectError } from "@connectrpc/connect";
import type { Status } from "@fesmu/contract/tasks/entity/status_pb";
import { useCallback, useId, useState, type FormEvent } from "react";
import { taskCallOptions } from "@/features/tasks/api";
import { Button } from "@/shared/ui/button";
import { DictionaryData, dictionaryCard, selectClass } from "./dictionary-shared";
import {
  availableStatuses,
  canSaveTransition,
  emptyTransition,
  transitions,
  type Transition,
  type TransitionConfig,
  type TransitionDraft,
  type TransitionDrafts,
  type TransitionKind,
} from "./service-transition-settings";

export function NewServiceTransitions({ statuses, drafts, values, saved, onChange }: {
  statuses: Status[];
  drafts: TransitionDrafts;
  values: Record<TransitionKind, Transition>;
  saved: TransitionKind[];
  onChange: (kind: TransitionKind, draft: TransitionDraft) => void;
}) {
  const fromStatuses = availableStatuses(statuses, false);
  return (
    <section aria-labelledby="task-service-transitions" className={`${dictionaryCard} grid gap-3`}>
      <h2 id="task-service-transitions" className="text-lg font-semibold">Переходы статусов</h2>
      <p className="text-sm text-muted-foreground">Оба перехода необязательны.</p>
      {transitions.map(({ kind, title, terminal }) => {
        const { fromStatusId, toStatusId } = values[kind];
        const manualSource = drafts[kind]?.fromStatusId;
        const sourceStatus = statuses.find(({ id }) => id === fromStatusId);
        return (
          <fieldset key={kind} disabled={saved.includes(kind)} className="grid min-w-0 gap-3 rounded-lg border p-3">
            <legend className="px-1 text-sm font-semibold">{title}</legend>
            <div className="grid items-start gap-3 @min-[45rem]/page:grid-cols-2">
              <div className="grid min-w-0 gap-1">
                {manualSource === undefined ? (
                  <div className="grid gap-1.5 text-sm">
                    <span className="font-medium">Исходный статус</span>
                    <span className="wrap-anywhere">{sourceStatus?.name ?? "Выберите начальный статус услуги"}</span>
                  </div>
                ) : (
                  <StatusSelect
                    label="Исходный статус"
                    statuses={fromStatuses}
                    value={fromStatusId}
                    onChange={(fromStatusId) => onChange(kind, { fromStatusId, toStatusId })}
                  />
                )}
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  className="h-auto w-fit px-0"
                  onClick={() => onChange(kind, {
                    fromStatusId: manualSource === undefined ? fromStatusId : undefined,
                    toStatusId,
                  })}
                >
                  {manualSource === undefined ? "Изменить" : "Подставить автоматически"}
                </Button>
              </div>
              <StatusSelect
                label="Целевой статус"
                statuses={availableStatuses(statuses, terminal)}
                value={toStatusId}
                onChange={(toStatusId) => onChange(kind, { fromStatusId: manualSource, toStatusId })}
              />
            </div>
            {toStatusId !== 0n && fromStatusId === toStatusId && (
              <p className="text-sm text-muted-foreground">Выберите два разных статуса.</p>
            )}
            {saved.includes(kind) && <p className="text-sm text-muted-foreground">Переход сохранён.</p>}
          </fieldset>
        );
      })}
    </section>
  );
}

export function ServiceTransitions({ serviceId, statuses }: { serviceId: bigint; statuses: Status[] }) {
  return (
    <section aria-labelledby="task-service-transitions" className={`${dictionaryCard} grid gap-3`}>
      <h2 id="task-service-transitions" className="text-lg font-semibold">Переходы статусов</h2>
      {transitions.map((config) => (
        <TransitionSettings key={config.title} config={config} serviceId={serviceId} statuses={statuses} />
      ))}
    </section>
  );
}

function TransitionSettings({ config, serviceId, statuses }: {
  config: TransitionConfig;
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
            fromStatuses={availableStatuses(statuses, false)}
            toStatuses={availableStatuses(statuses, config.terminal)}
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
  const [value, setValue] = useState(transition ?? emptyTransition);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const valid = canSaveTransition(value, fromStatuses, toStatuses);
  const changed = value.fromStatusId !== (saved?.fromStatusId ?? 0n) ||
    value.toStatusId !== (saved?.toStatusId ?? 0n);

  async function save(value?: Transition) {
    if (pending) return;
    setPending(true);
    setError("");
    setNotice("");
    try {
      const updated = await update(value);
      setSaved(updated);
      setValue(updated ?? emptyTransition);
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
    if (valid && changed) void save(value);
  }

  return (
    <form aria-labelledby={headingId} onSubmit={submit}>
      <fieldset className="grid gap-3" disabled={pending}>
        <TransitionFields value={value} fromStatuses={fromStatuses} toStatuses={toStatuses} onChange={setValue} />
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

function TransitionFields({ value, fromStatuses, toStatuses, onChange }: {
  value: Transition;
  fromStatuses: Status[];
  toStatuses: Status[];
  onChange: (value: Transition) => void;
}) {
  const { fromStatusId, toStatusId } = value;
  return (
    <>
      <div className="grid gap-3 @min-[45rem]/page:grid-cols-2">
        <StatusSelect
          label="Исходный статус"
          statuses={fromStatuses}
          value={fromStatusId}
          onChange={(fromStatusId) => onChange({ ...value, fromStatusId })}
        />
        <StatusSelect
          label="Целевой статус"
          statuses={toStatuses}
          value={toStatusId}
          onChange={(toStatusId) => onChange({ ...value, toStatusId })}
        />
      </div>
      {fromStatusId !== 0n && fromStatusId === toStatusId && (
        <p className="text-sm text-muted-foreground">Выберите два разных статуса.</p>
      )}
    </>
  );
}

export function StatusSelect({ label, statuses, value, onChange }: {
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
