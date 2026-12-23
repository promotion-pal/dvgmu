import { useId, useState } from "react";
import { useGroupDirectory, groupAccessUrl, type Target, type Grant } from "./use-group-directory";
import { UserStatus } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Label } from "@/shared/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select";
import type { useAccessDirectory } from "./use-access-directory";
import { UserAccessList } from "./user-access-list";

function formatDate(value: string) {
  return new Date(value).toLocaleString("ru-RU", { dateStyle: "short", timeStyle: "short" });
}

function inputDate(value?: string | null) {
  if (!value) return "";
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export function GroupAccess({ scope, role, directoryState }: {
  scope: string; role: string; directoryState: ReturnType<typeof useAccessDirectory>;
}) {
  const groupInputId = useId();
  const [groupId, setGroupId] = useState("");
  const [until, setUntil] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const { groups, details, loadError, setRevision } = useGroupDirectory();
  if (loadError) return (
    <div className="space-y-2">
      <p role="alert" className="text-sm text-destructive">Не удалось загрузить права заявок. Проверьте подключение к сервису и права администратора.</p>
      <Button variant="outline" onClick={() => setRevision(n => n + 1)}>Повторить</Button>
    </div>
  );
  if (!details) return <p role="status">Загружаем права…</p>;

  const inScope = (row: { scope: string; role: string }) => row.scope === scope && row.role === role;
  const grants = details.groups.filter(inScope);
  const exceptions = details.exceptions.filter(inScope);
  const effective = details.effective.filter(inScope);
  const personal = new Map(exceptions.map(g => [g.userUuid!, g]));
  const groupName = (id: string) => groups.get(id) ?? "Группа #" + id;
  function person(id: string) {
    const user = directoryState.users.get(id);
    return user ? [user.lastName, user.firstName, user.patronymic].filter(Boolean).join(" ") : id;
  }
  const sources = new Map<string, string[]>();
  for (const { userUuid, groupId } of effective) {
    const user = directoryState.users.get(userUuid);
    if (user && user.status !== UserStatus.ACTIVE) continue;
    const exception = personal.get(userUuid);
    const source = groupId ? groupName(groupId) : "Индивидуально · " + (exception?.reason || "прежнее назначение");
    sources.set(userUuid, [...(sources.get(userUuid) ?? []), source]);
  }

  async function change(target: Target, remove: boolean, reason: string, until: string) {
    if (busy) return false;
    const expiresAt = !remove && until ? new Date(until) : null;
    if (expiresAt && !(expiresAt.getTime() > Date.now())) {
      setError("Выберите дату в будущем.");
      return false;
    }
    if (remove) {
      const remaining = effective.filter(row => (target.groupId
        ? row.groupId === target.groupId
        : !row.groupId && row.userUuid === target.userUuid) && (sources.get(row.userUuid)?.length ?? 0) > 1);
      const note = remaining.length ? " Сохранят доступ по другим основаниям — " +
        remaining.slice(0, 5).map(row => person(row.userUuid)).join(", ") +
        (remaining.length > 5 ? " и ещё " + (remaining.length - 5) : "") + "." : "";
      const name = target.groupId ? groupName(target.groupId) : person(target.userUuid!);
      if (!window.confirm("Отозвать назначение «" + name + "»?" + note)) return false;
    }
    setBusy(true);
    setError("");
    try {
      const response = await fetch(groupAccessUrl, {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scope, role, ...target, remove, reason: remove ? "" : reason.trim(), expiresAt }),
      });
      if (response.status !== 204) throw Error();
      setRevision(n => n + 1);
      if (target.groupId && !remove) {
        setGroupId("");
        setReason("");
        setUntil("");
      }
      return true;
    } catch {
      setError("Не удалось изменить права. Проверьте основание, срок и доступность MDM.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  function info(grant: Grant) {
    return (
      <div className="wrap-anywhere text-sm text-muted-foreground">
        {grant.reason && <p>{grant.reason}</p>}
        {grant.source === "legacy" && <p>Прежнее назначение без основания</p>}
        {grant.grantedBy && <p>Выдал {person(grant.grantedBy)}{grant.grantedAt && " · " + formatDate(grant.grantedAt)}</p>}
        {grant.expiresAt
          ? <p>{grant.expired ? "Истекло " : "До "}{formatDate(grant.expiresAt)}</p>
          : <p>Бессрочно</p>}
        {grant.groupId && !grant.synced && !grant.expired &&
          <p className="text-destructive">Состав группы не подтверждён MDM. Доступ через неё приостановлен.</p>}
      </div>
    );
  }

  return (
    <div className="@container/access min-w-0 space-y-4 wrap-anywhere" aria-busy={busy}>
      <section className="space-y-3 rounded-2xl border bg-card p-4 text-sm">
        <h3 className="h4">Группы MDM</h3>
        <fieldset disabled={busy} className="grid min-w-0 gap-3">
          <div className="grid min-w-0 gap-2">
            <Label htmlFor={groupInputId}>Группа MDM</Label>
            <Select value={groupId} disabled={busy} onValueChange={(value) => {
              const id = value === "none" ? "" : value;
              setGroupId(id);
              const grant = grants.find(g => g.groupId === id);
              setReason(grant?.reason ?? "");
              setUntil(inputDate(grant?.expiresAt));
            }}>
              <SelectTrigger id={groupInputId} className="w-full min-w-0 text-left">
                <SelectValue placeholder="Выберите группу" />
              </SelectTrigger>
              <SelectContent className="w-(--radix-select-trigger-width) min-w-0">
                <SelectItem value="none">Выберите группу</SelectItem>
                {[...groups].map(([id, name]) => <SelectItem key={id} value={id}>{name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="grid min-w-0 gap-3 @min-[45rem]/access:grid-cols-2">
            <label className="grid min-w-0 gap-2 font-medium">
              Основание (необязательно)
              <Input value={reason} maxLength={500} onChange={event => setReason(event.target.value)} />
            </label>
            <label className="grid min-w-0 gap-2 font-medium">
              До даты (необязательно)
              <Input type="datetime-local" value={until} onChange={event => setUntil(event.target.value)} />
            </label>
          </div>
          <Button className="w-fit" disabled={!groupId} onClick={() => void change({ groupId }, false, reason, until)}>
            {grants.some(g => g.groupId === groupId) ? "Обновить назначение" : "Выдать группе"}
          </Button>
        </fieldset>
        {!grants.length && <p className="text-muted-foreground">Группы пока не назначены.</p>}
        {grants.map(grant => (
          <div key={grant.groupId} className="portal-action-row flex flex-wrap items-center justify-between gap-2 rounded-xl border-t p-2">
            <div className="min-w-0 wrap-anywhere">{groupName(grant.groupId!)}{info(grant)}</div>
            <Button disabled={busy} variant="outline" size="sm" aria-label={`Отозвать назначение группы «${groupName(grant.groupId!)}»`}
              onClick={() => void change({ groupId: grant.groupId }, true, "", "")}>Отозвать</Button>
          </div>
        ))}
      </section>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <section className="space-y-2 text-sm">
        <h3 className="h4">Итоговый доступ · {sources.size}</h3>
        {directoryState.directoryError && <p className="text-destructive">Каталог MDM не загружен. Активность профилей не проверена.</p>}
        <ul aria-label="Итоговый доступ" tabIndex={sources.size ? 0 : undefined} className="max-h-60 divide-y overflow-y-auto">
          {[...sources].map(([uuid, names]) => (
            <li className="wrap-anywhere py-2" key={uuid}>
              {person(uuid)}
              <p className="text-muted-foreground">{names.join(" · ")}</p>
            </li>
          ))}
        </ul>
        {!sources.size && <p className="text-muted-foreground">Действующих назначений нет.</p>}
      </section>
      <details className="space-y-3 rounded-2xl border bg-card px-4 py-1 open:pb-4">
        <summary className="portal-action-row -mx-4 min-h-11 rounded-xl px-4 py-3 text-lg font-semibold">Индивидуальные исключения · {exceptions.length}</summary>
        <UserAccessList directoryState={directoryState} uuids={[...personal.keys()]}
          initial={uuid => ({ reason: personal.get(uuid)?.reason ?? "", until: inputDate(personal.get(uuid)?.expiresAt) })}
          info={uuid => info(personal.get(uuid)!)}
          change={(userUuid, action, reason, until) => change({ userUuid }, action === "revoke", reason, until)} />
      </details>
    </div>
  );
}
