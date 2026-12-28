import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";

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
  group,
  options,
  grants,
  inherited,
  busy,
  setBusy,
  close,
  saved,
}: {
  inline: boolean;
  person: Person;
  group: boolean;
  options: Option[];
  grants: Grant[];
  inherited?: Map<string, string[]>;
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
  const noRole =
    ![...selected].some((k) => !k.startsWith("view:")) &&
    !options.some((o) => o.role !== "view" && inherited?.has(o.role));
  const onlyQueues = noRole && adding && !removing.length;
  function toggle(previous: Set<string>, id: string) {
    const next = new Set(previous);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || stale || !changes.length || onlyQueues) return;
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
              ...(group ? { groupId: person.id } : { userUuid: person.id }),
              remove,
              reason: remove ? "" : reason.trim(),
              expiresAt: remove ? null : expires,
            };
          }),
        }),
      });
      if (response.status !== 204) {
        setError(
          response.status === 422
            ? "Сотрудник неактивен. Проверьте его профиль."
            : "Не удалось сохранить права. Проверьте настройки и попробуйте ещё раз.",
        );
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
      old = original.get(id),
      via = inherited?.get(id);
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
            {via && (
              <span className="block text-primary">Доступ через группу «{via.join("», «")}» сохранится</span>
            )}
            {old && (
              <span className="block text-muted-foreground">
                {!checked
                  ? "Будет отозвано"
                  : old.expired
                    ? "Срок истёк"
                    : group && !old.synced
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
        <div className="grid min-w-0 items-start gap-3 md:grid-cols-2">
          <section>
            <h3 className="mb-1 font-semibold">{group ? "Роли группы" : "Роли сотрудника"}</h3>
            {!!inherited?.size && (
              <p className="mb-2 text-muted-foreground">
                Галочки показывают личные назначения. Права группы меняются на вкладке «Группы».
              </p>
            )}
            {options.filter((o) => o.primary).map(row)}
          </section>
          <section className="border-t pt-3 md:border-t-0 md:border-l md:pt-0 md:pl-3">
            <h3 className="font-semibold">Просмотр очередей</h3>
            <p className="my-1 text-muted-foreground">
              {group
                ? "Выберите очереди, заявки из которых смогут просматривать участники группы."
                : "Выберите очереди, заявки из которых сможет просматривать сотрудник."}
            </p>
            <div className="max-h-60 overflow-y-auto">{queues.map(row)}</div>
            {!queues.length && <p>Очередей пока нет.</p>}
          </section>
        </div>
        <details
          className="border-t pt-3"
          open={extra.some((o) => original.has(key(o)) || inherited?.has(key(o))) || undefined}
        >
          <summary className="cursor-pointer font-semibold">Дополнительные права</summary>
          {extra.map(row)}
        </details>
        {adding && (
          <div className="grid min-w-0 items-start gap-3 border-t pt-3 md:grid-cols-2">
            {original.size > 0 && (
              <p className="text-muted-foreground md:col-span-2">
                Срок и основание применятся только к новым и обновляемым правам.
              </p>
            )}
            <label className="grid gap-1 font-medium">
              Основание{group ? " (необязательно)" : " *"}
              <Input
                required={!group}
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
      {onlyQueues && (
        <p role="status">
          Выберите роль или дополнительное право. Только просмотр очереди можно назначить в «Очередях».
        </p>
      )}
      {noRole && removing.length > 0 && selected.size > 0 && (
        <p role="status">Просмотр отмеченных очередей сохранится. Управлять им можно в «Очередях».</p>
      )}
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
        <Button disabled={busy || stale || onlyQueues || !changes.length || (adding && !group && !reason.trim())}>
          {busy ? "Сохраняем…" : inline ? "Сохранить изменения" : "Сохранить"}
        </Button>
      </div>
    </form>
  );
}
