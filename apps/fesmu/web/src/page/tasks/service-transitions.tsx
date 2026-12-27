import type { Status } from "@fesmu/contract/tasks/entity/status_pb";
import { Input } from "@/shared/ui/input";
import { Switch } from "@/shared/ui/switch";
import { TaskToggleRow } from "@/features/tasks/task-toggle-row";
import { dictionaryCard, selectClass } from "./dictionary-shared";
import {
  availableStatuses,
  transitions,
  type Transition,
  type TransitionDrafts,
  type TransitionKind,
} from "./service-transition-settings";

export function ServiceTransitions({
  journal,
  statuses,
  drafts,
  values,
  onChange,
}: {
  journal: boolean;
  statuses: Status[];
  drafts: TransitionDrafts;
  values: Record<TransitionKind, Transition>;
  onChange: (drafts: TransitionDrafts) => void;
}) {
  const sources = availableStatuses(statuses, false);
  return (
    <section className={dictionaryCard + " grid gap-4"}>
      <h2 className="font-semibold">Что меняется при работе с заявкой</h2>
      {transitions.filter(({ terminal }) => !journal || !terminal).map(({ kind, terminal, title }) => {
        const { fromStatusId, toStatusId } = values[kind];
        const source = drafts[kind]?.fromStatusId;
        const set = (fromStatusId: bigint | undefined, toStatusId: bigint) =>
          onChange({ ...drafts, [kind]: { fromStatusId, toStatusId } });
        return (
          <div key={kind} className="grid gap-3 border-t pt-3 @min-[40rem]/page:grid-cols-2">
            <div>
              <p className="font-medium">{title}</p>
              <details className="mt-1 text-sm text-muted-foreground">
                <summary className="cursor-pointer">
                  Из статуса «{statuses.find((s) => s.id === fromStatusId)?.name || "Не выбран"}»
                </summary>
                <div className="mt-2 grid gap-2">
                  <StatusSelect
                    label="Исходный статус"
                    statuses={sources}
                    value={fromStatusId}
                    onChange={(id) => set(id || undefined, toStatusId)}
                  />
                  {source !== undefined && (
                    <button
                      type="button"
                      className="text-left text-primary"
                      onClick={() => set(undefined, toStatusId)}
                    >
                      Подставить автоматически
                    </button>
                  )}
                </div>
              </details>
            </div>
            <StatusSelect
              label={terminal ? "Статус после завершения" : "Статус в работе"}
              statuses={availableStatuses(statuses, terminal).filter((s) => s.id !== fromStatusId)}
              value={toStatusId}
              onChange={(id) => set(source, id)}
              emptyLabel="Не использовать действие"
            />
          </div>
        );
      })}
    </section>
  );
}

export type Deadline = { amount: string; unit: number; warning: string; inherit: boolean; overdue: boolean };

export function DeadlineFields({ value, onChange }: { value: Deadline; onChange: (value: Deadline) => void }) {
  const patch = (change: Partial<Deadline>) => onChange({ ...value, ...change });
  return (
    <section className={dictionaryCard + " grid gap-4"} id="task-service-alerts">
      <h2 className="font-semibold">За сколько нужно выполнить заявку?</h2>
      <div className="grid grid-cols-2 gap-3">
        <label className="grid gap-1.5 text-sm font-medium">
          Срок выполнения
          <Input
            type="number"
            min={0}
            required
            max={Math.floor(2147483647 / value.unit)}
            value={value.amount}
            onChange={(e) => patch({ amount: e.target.value })}
          />
        </label>
        <label className="grid gap-1.5 text-sm font-medium">
          Единица срока
          <select
            className={selectClass}
            value={value.unit}
            onChange={(e) => patch({ unit: Number(e.target.value) })}
          >
            <option value={1}>Минуты</option>
            <option value={60}>Часы</option>
            <option value={1440}>Дни</option>
          </select>
        </label>
      </div>
      <p className="text-sm text-muted-foreground">Укажите 0, если для новых заявок нет срока.</p>
      <h3 className="border-t pt-4 font-semibold">Напоминания исполнителю</h3>
      <TaskToggleRow>
        <Switch checked={value.inherit} onCheckedChange={(inherit) => patch({ inherit })} />
        Использовать общие настройки портала
      </TaskToggleRow>
      {!value.inherit && (
        <>
          <label className="grid gap-1.5 text-sm font-medium">
            Предупредить за сколько часов до срока (0 — отключить)
            <Input
              type="number"
              min={0}
              max={8760}
              required
              value={value.warning}
              onChange={(e) => patch({ warning: e.target.value })}
            />
          </label>
          <TaskToggleRow>
            <Switch checked={value.overdue} onCheckedChange={(overdue) => patch({ overdue })} />
            Уведомить о просрочке
          </TaskToggleRow>
        </>
      )}
      <p className="text-sm text-muted-foreground">
        Для назначенных заявок со сроком, кроме конфиденциальных обращений и справок с отдельным порядком выдачи.
        Обязательные уведомления не меняются.
      </p>
    </section>
  );
}

export function StatusSelect({
  label,
  emptyLabel,
  statuses,
  value,
  onChange,
}: {
  label: string;
  emptyLabel?: string;
  statuses: Status[];
  value: bigint;
  onChange: (value: bigint) => void;
}) {
  return (
    <label className="grid min-w-0 gap-1.5 text-sm font-medium">
      {label}
      <select
        className={selectClass}
        value={String(value)}
        onChange={({ target }) => onChange(BigInt(target.value))}
      >
        <option value="0">
          {emptyLabel ?? (statuses.length ? "Выберите статус" : "Нет подходящих активных статусов")}
        </option>
        {value !== 0n && !statuses.some(({ id }) => id === value) && (
          <option value={String(value)} disabled>
            Статус № {String(value)} недоступен
          </option>
        )}
        {statuses.map(({ id, name }) => (
          <option key={String(id)} value={String(id)}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
}
