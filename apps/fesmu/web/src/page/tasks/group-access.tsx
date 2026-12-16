import { useEffect, useState } from "react";
import { createClient } from "@connectrpc/connect";
import { UserStatus } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { UserService } from "@fesmu/contract/mdm/service/user.service_pb";
import { connectTransport } from "@/shared/config/api";
import { ENV } from "@/shared/config/env";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import type { useAccessDirectory } from "./use-access-directory";
import { UserAccessList } from "./user-access-list";

const mdm = createClient(UserService, connectTransport);
const url = ENV.API + "/task-group-access";
type Target = { groupId?: string; userUuid?: string };
type Grant = Target & {
  scope: string; role: string; expiresAt: string | null; reason: string;
  grantedBy?: string; grantedAt?: string; source: "legacy" | "group" | "individual"; synced: boolean; expired: boolean;
};
type Details = {
  groups: Grant[]; exceptions: Grant[];
  effective: { groupId?: string; userUuid: string; scope: string; role: string }[];
};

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
  const [groups, setGroups] = useState(new Map<string, string>());
  const [details, setDetails] = useState<Details>();
  const [groupId, setGroupId] = useState("");
  const [until, setUntil] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number;
    async function load() {
      try {
        const [directory, response] = await Promise.all([
          mdm.userPermissionGroupFetch({}, { signal }),
          fetch(url + "?details=1", { credentials: "include", signal }),
        ]);
        if (!response.ok) throw Error();
        const data: Details = await response.json();
        if (!data.effective || signal.aborted) {
          if (!signal.aborted) setLoadError(true);
          return;
        }
        setGroups(new Map(directory.groups.map(g => [String(g.id), g.name])));
        setDetails(data);
        setLoadError(false);
        timer = window.setTimeout(load, 15000);
      } catch {
        if (!signal.aborted) setLoadError(true);
      }
    }
    void load();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [revision]);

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
      const response = await fetch(url, {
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
      <div className="wrap-anywhere text-xs text-muted-foreground">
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
    <div className="space-y-4">
      <section className="space-y-2 rounded-lg border p-3 text-sm">
        <h3 className="font-semibold">Группы MDM</h3>
        <fieldset disabled={busy} className="grid min-w-0 gap-2">
          <select aria-label="Группа MDM" className="h-9 w-full rounded-md border bg-background px-2"
            value={groupId} onChange={event => {
              const id = event.target.value;
              setGroupId(id);
              const grant = grants.find(g => g.groupId === id);
              setReason(grant?.reason ?? "");
              setUntil(inputDate(grant?.expiresAt));
            }}>
            <option value="">Выберите группу</option>
            {[...groups].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
          <label className="grid gap-1">
            Основание (необязательно)
            <Input value={reason} maxLength={500} onChange={event => setReason(event.target.value)} />
          </label>
          <label className="grid gap-1">
            До даты (необязательно)
            <Input type="datetime-local" value={until} onChange={event => setUntil(event.target.value)} />
          </label>
          <Button className="w-fit" size="sm" disabled={!groupId} onClick={() => void change({ groupId }, false, reason, until)}>
            {grants.some(g => g.groupId === groupId) ? "Обновить назначение" : "Выдать группе"}
          </Button>
        </fieldset>
        {!grants.length && <p className="text-muted-foreground">Группы пока не назначены.</p>}
        {grants.map(grant => (
          <div key={grant.groupId} className="flex flex-wrap items-center justify-between gap-2 border-t pt-2">
            <div className="min-w-0 wrap-anywhere">{groupName(grant.groupId!)}{info(grant)}</div>
            <Button disabled={busy} variant="outline" size="sm"
              onClick={() => void change({ groupId: grant.groupId }, true, "", "")}>Отозвать</Button>
          </div>
        ))}
      </section>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <section className="space-y-2 text-sm">
        <h3 className="font-semibold">Итоговый доступ · {sources.size}</h3>
        {directoryState.directoryError && <p className="text-destructive">Каталог MDM не загружен. Активность профилей не проверена.</p>}
        <ul className="max-h-60 divide-y overflow-auto">
          {[...sources].map(([uuid, names]) => (
            <li className="wrap-anywhere py-1" key={uuid}>
              {person(uuid)}
              <p className="text-muted-foreground">{names.join(" · ")}</p>
            </li>
          ))}
        </ul>
        {!sources.size && <p className="text-muted-foreground">Действующих назначений нет.</p>}
      </section>
      <details className="space-y-3 rounded-lg border p-3">
        <summary className="cursor-pointer text-sm font-medium">Индивидуальные исключения · {exceptions.length}</summary>
        <UserAccessList directoryState={directoryState} uuids={[...personal.keys()]}
          initial={uuid => ({ reason: personal.get(uuid)?.reason ?? "", until: inputDate(personal.get(uuid)?.expiresAt) })}
          info={uuid => info(personal.get(uuid)!)}
          change={(userUuid, action, reason, until) => change({ userUuid }, action === "revoke", reason, until)} />
      </details>
    </div>
  );
}
