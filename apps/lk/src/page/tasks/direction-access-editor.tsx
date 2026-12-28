import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Switch } from "@/shared/ui/switch";

import { groupAccessUrl, type Grant } from "./use-group-directory";

export type Person = { id: string; name: string; email?: string; disabled?: boolean };
export type Option = {
  scope: string;
  role: string;
  label: string;
  hint?: string;
  primary?: boolean;
  disabled?: boolean;
};
const key = ({ role, scope }: Pick<Option, "scope" | "role">) => (role === "view" ? "view:" + scope : role);

export function AccessEditor({
  inline,
  person,
  options,
  grants,
  busy,
  setBusy,
  close,
  saved,
}: {
  inline: boolean;
  person: Person;
  options: Option[];
  grants: Grant[];
  busy: boolean;
  setBusy: (value: boolean) => void;
  close: () => void;
  saved: () => void;
}) {
  const [original] = useState(() => new Map(grants.map((g) => [key(g), g])));
  const [selected, setSelected] = useState(() => new Set(original.keys()));
  const [renew, setRenew] = useState(new Set<string>());
  const [reason, setReason] = useState("");
  const [until, setUntil] = useState("");
  const [error, setError] = useState("");
  const queues = options.filter((o) => o.role === "view");
  const extra = options.filter((o) => !o.primary && o.role !== "view");
  const changes = options.filter(
    (o) => selected.has(key(o)) !== original.has(key(o)) || (selected.has(key(o)) && renew.has(key(o))),
  );
  const adding = changes.some((o) => selected.has(key(o)));
  const removing = changes.filter((o) => !selected.has(key(o)));
  const stale =
    grants.length !== original.size ||
    grants.some((g) => original.get(key(g))?.grantedAt !== g.grantedAt || !original.has(key(g)));
  const activeQueues = queues.filter((queue) => !queue.disabled);
  const dispatcherKey = key({ role: "assigner", scope: options.find((o) => o.role === "assigner")?.scope ?? "" });
  const dispatcherEnabled = selected.has(dispatcherKey) && activeQueues.every((queue) => selected.has(key(queue)));
  const advancedOpen = extra.some((o) => original.has(key(o))) ||
    (queues.some((o) => original.has(key(o))) && !dispatcherEnabled) ||
    (selected.has(dispatcherKey) && !dispatcherEnabled);
  function toggle(previous: Set<string>, id: string) {
    const next = new Set(previous);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  }
  function applyRole(role: "assigner" | "executor" | "registrar", enabled: boolean) {
    const roleOption = options.find((option) => option.role === role);
    if (!roleOption) return;
    setSelected((previous) => {
      const next = new Set(previous);
      const roleKey = key(roleOption);
      if (enabled) next.add(roleKey);
      else next.delete(roleKey);
      if (role === "assigner") {
        for (const queue of activeQueues) {
          const queueKey = key(queue);
          if (enabled) next.add(queueKey);
          else next.delete(queueKey);
        }
      }
      return next;
    });
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || stale || !changes.length) return;
    const expires = adding && until ? new Date(until) : null;
    if (expires && !(expires.getTime() > Date.now())) {
      setError("Укажите дату в будущем.");
      return;
    }
    if (
      removing.length &&
      !window.confirm(
        "Отозвать права у «" +
          person.name +
          "»?\n" +
          removing.map((o) => o.label).join("\n") +
          "\nДоступ по другим основаниям сохранится.",
      )
    )
      return;
    setError("");
    setBusy(true);
    try {
      const response = await fetch(groupAccessUrl, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          directionId: options.find(o => o.role !== "view")?.scope,
          changes: changes.map((o) => {
            const remove = !selected.has(key(o));
            return {
              scope: o.scope,
              role: o.role,
              groupId: person.id,
              remove,
              reason: remove ? "" : reason.trim(),
              expiresAt: remove ? null : expires,
            };
          }),
        }),
      });
      if (response.status !== 204) {
        setError("Не удалось сохранить права. Проверьте настройки и попробуйте ещё раз.");
        return;
      }
      toast.success("Права сохранены");
      saved();
    } catch {
      setError("Не удалось проверить результат. Обновите страницу перед повторной попыткой.");
    } finally {
      setBusy(false);
    }
  }
  function row(o: Option) {
    const id = key(o),
      old = original.get(id);
    const checked = selected.has(id);
    const inactive = person.disabled || o.disabled;
    return (
      <div key={id} className="min-w-0 wrap-anywhere">
        <label className="flex min-h-10 cursor-pointer items-start gap-3 rounded-lg px-2 py-2 hover:bg-muted">
          <input
            type="checkbox"
            className="mt-0.5 size-4 shrink-0 accent-primary"
            aria-label={o.label}
            checked={checked}
            disabled={inactive && !old}
            onChange={() => setSelected(toggle(selected, id))}
          />
          <span className="min-w-0">
            <span className="block font-medium">
              {o.label}
              {o.disabled ? " · отключена" : ""}
            </span>
            {o.hint && <span className="block text-muted-foreground">{o.hint}</span>}
            {old && (
              <span className="block text-muted-foreground">
                {!checked
                  ? "Будет отозвано"
                  : old.expired
                    ? "Срок истёк"
                    : !old.synced
                      ? "Состав группы не подтверждён"
                      : old.expiresAt
                        ? "До " + new Date(old.expiresAt).toLocaleString("ru-RU")
                        : "Бессрочно"}
                {old.reason && " · " + old.reason}
              </span>
            )}
          </span>
        </label>
        {old && checked && !inactive && (
          <label className="ml-9 flex items-center gap-2 pb-2 text-sm">
            <input
              type="checkbox"
              className="accent-primary"
              checked={renew.has(id)}
              onChange={() => setRenew(toggle(renew, id))}
            />
            Изменить срок или основание
          </label>
        )}
      </div>
    );
  }
  return (
    <form className="grid min-w-0 gap-4" onSubmit={submit}>
      <fieldset className="grid min-w-0 gap-4" disabled={busy}>
        <section className="grid gap-2">
          <h3 className="font-semibold">Роль группы</h3>
          <p className="text-sm text-muted-foreground">
            Выберите, что участники группы смогут делать с заявками этого направления.
          </p>
          <div className="grid gap-2 sm:grid-cols-3">
            {([
              ["assigner", "Диспетчер", "Видит очереди направления и назначает исполнителей"],
              ["executor", "Исполнитель", "Может выполнять назначенные ему заявки"],
              ["registrar", "Регистратор", "Может подать заявку от имени другого сотрудника"],
            ] as const).map(([role, title, description]) => {
              const roleOption = options.find((option) => option.role === role);
              const roleSelected = role === "assigner"
                ? dispatcherEnabled
                : !!roleOption && selected.has(key(roleOption));
              return (
                <div key={role} className="flex min-h-24 items-start justify-between gap-3 rounded-xl border p-3">
                  <span>
                    <span className="block font-medium">{title}</span>
                    <span className="mt-1 block text-sm text-muted-foreground">{description}</span>
                  </span>
                  <Switch
                    checked={roleSelected}
                    disabled={busy || person.disabled || !roleOption}
                    onCheckedChange={(enabled) => applyRole(role, enabled)}
                    aria-label={title}
                    className="mt-0.5"
                  />
                </div>
              );
            })}
          </div>
        </section>
        <details className="border-t pt-3" open={advancedOpen || undefined}>
          <summary className="cursor-pointer font-semibold">Дополнительные права</summary>
          <div className="grid gap-3 pt-3">
            <section>
              <h4 className="mb-1 font-medium">Очереди, которые группа может просматривать</h4>
              <p className="mb-2 text-sm text-muted-foreground">
                Роль «Диспетчер» автоматически включает все активные очереди направления. Здесь можно изменить список.
              </p>
              <div className="max-h-60 overflow-y-auto">{queues.map(row)}</div>
              {!queues.length && <p className="text-sm text-muted-foreground">Очередей пока нет.</p>}
            </section>
            <section className="border-t pt-3">
              <h4 className="mb-1 font-medium">Точечные разрешения</h4>
              {extra.map(row)}
            </section>
          </div>
        </details>
        {adding && (
          <div className="grid min-w-0 items-start gap-3 border-t pt-3 md:grid-cols-2">
            {original.size > 0 && (
              <p className="text-muted-foreground md:col-span-2">
                Срок и основание применятся только к новым и обновляемым правам.
              </p>
            )}
            <label className="grid gap-1 font-medium">
              Основание (необязательно)
              <Input
                maxLength={500}
                placeholder="Почему нужен доступ"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
            <label className="grid min-w-0 gap-1 font-medium">
              Доступ до
              <Input type="datetime-local" value={until} onChange={(e) => setUntil(e.target.value)} />
              <span className="font-normal text-muted-foreground">Без даты доступ бессрочный.</span>
            </label>
          </div>
        )}
      </fieldset>
      {(error || stale) && (
        <p role="alert" className="text-destructive">
          {stale ? "Права изменились. Откройте форму заново." : error}
        </p>
      )}
      <div
        className={
          "flex flex-wrap justify-end gap-2 border-t pt-3 " +
          (inline ? "" : "sticky -bottom-4 bg-popover pb-3 sm:-bottom-6")
        }
      >
        <Button type="button" variant="outline" disabled={busy} onClick={close}>
          Отмена
        </Button>
        <Button disabled={busy || stale || !changes.length}>
          {busy ? "Сохраняем…" : inline ? "Сохранить изменения" : "Сохранить"}
        </Button>
      </div>
    </form>
  );
}
