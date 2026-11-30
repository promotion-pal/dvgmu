import { Code, ConnectError } from "@connectrpc/connect";
import type { User } from "@fesmu/contract/mdm/entity/user.entity_pb";
import { UserStatus } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { useEffect, useId, useState, type FormEvent } from "react";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { selectClass } from "./dictionary-shared";
import type { useAccessDirectory } from "./use-access-directory";

type AccessState =
  | { status: "loading" | "denied" | "error" }
  | { status: "ready"; uuids: string[] };

function fullName(user: User) {
  return [user.lastName, user.firstName, user.patronymic].filter(Boolean).join(" ") || user.uuid;
}

export function UserAccessList({ directoryState, title, emptyMessage, load, change }: {
  directoryState: ReturnType<typeof useAccessDirectory>;
  title: string;
  emptyMessage: string;
  load: (signal: AbortSignal) => Promise<string[]>;
  change: (uuid: string, action: "grant" | "revoke") => Promise<unknown>;
}) {
  const { directory, directoryError, retryDirectory, users } = directoryState;
  const [access, setAccess] = useState<AccessState>({ status: "loading" });
  const [revision, setRevision] = useState(0);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState("");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const headingId = useId();

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    load(signal).then(
      (uuids) => { if (!signal.aborted) setAccess({ status: "ready", uuids }); },
      (error: unknown) => {
        if (!signal.aborted) {
          setAccess({ status: ConnectError.from(error).code === Code.PermissionDenied ? "denied" : "error" });
        }
      },
    );
    return () => controller.abort();
  }, [load, revision]);

  function refresh() {
    setAccess({ status: "loading" });
    setRevision((value) => value + 1);
  }

  async function changeAccess(userUuid: string, action: "grant" | "revoke") {
    if (!userUuid || pending || access.status !== "ready") return;
    setPending(true);
    setMessage("");
    try {
      await change(userUuid, action);
      if (action === "grant") {
        setSelected("");
        setQuery("");
      }
      refresh();
    } catch (error) {
      const rpcError = ConnectError.from(error);
      switch (rpcError.code) {
        case Code.PermissionDenied:
          setAccess({ status: "denied" });
          break;
        case Code.NotFound:
        case Code.FailedPrecondition:
          setMessage(rpcError.rawMessage || "Не удалось изменить доступ. Попробуйте ещё раз.");
          break;
        default:
          setMessage("Не удалось изменить доступ. Попробуйте ещё раз.");
      }
    } finally {
      setPending(false);
    }
  }

  function grant(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void changeAccess(selected, "grant");
  }

  if (access.status === "loading") return <p role="status" className="text-sm text-muted-foreground">Загружаем список пользователей…</p>;
  if (access.status === "denied") return <p role="alert" className="text-sm text-destructive">Для управления доступом нужны права администратора FESMU.</p>;
  if (access.status !== "ready") {
    return (
      <div className="space-y-2">
        <p role="alert" className="text-sm text-destructive">Не удалось загрузить список пользователей.</p>
        <Button variant="outline" size="sm" onClick={refresh}>Повторить</Button>
      </div>
    );
  }

  const term = query.trim().toLocaleLowerCase("ru");
  const granted = new Set(access.uuids);
  const matches = term ? directory?.filter((user) =>
    user.status === UserStatus.ACTIVE && user.uuid && !granted.has(user.uuid)
      && `${fullName(user)} ${user.email ?? ""} ${user.uuid}`.toLocaleLowerCase("ru").includes(term),
  ) ?? [] : [];

  return (
    <div className="grid min-w-0 gap-4">
      {directory ? (
        <form onSubmit={grant}>
          <fieldset disabled={pending} className="grid min-w-0 gap-2">
            <label className="grid gap-1.5 text-sm font-medium">
              Найти пользователя MDM
              <Input
                type="search"
                value={query}
                placeholder="ФИО, логин или UUID"
                onChange={({ target }) => { setQuery(target.value); setSelected(""); }}
              />
            </label>
            {matches.length > 0 ? (
              <label className="grid gap-1.5 text-sm font-medium">
                Пользователь
                <select className={selectClass} value={selected} onChange={({ target }) => setSelected(target.value)} required>
                  <option value="">Выберите пользователя</option>
                  {matches.slice(0, 50).map((user) => (
                    <option key={user.uuid} value={user.uuid}>{fullName(user)} · {user.email || user.uuid}</option>
                  ))}
                </select>
              </label>
            ) : term && <p role="status" className="text-sm text-muted-foreground">Нет подходящих активных пользователей.</p>}
            {matches.length > 50 && <p className="text-sm text-muted-foreground">Показаны первые 50 пользователей. Уточните поиск.</p>}
            <Button className="w-fit" type="submit" size="sm" disabled={!selected}>Выдать доступ</Button>
          </fieldset>
        </form>
      ) : directoryError ? (
        <div className="space-y-2">
          <p role="alert" className="text-sm text-destructive">Не удалось загрузить каталог MDM.</p>
          <Button variant="outline" size="sm" onClick={retryDirectory}>Повторить</Button>
        </div>
      ) : <p role="status" className="text-sm text-muted-foreground">Загружаем каталог MDM…</p>}
      {message && <p role="alert" className="text-sm text-destructive">{message}</p>}
      <section aria-labelledby={headingId} className="space-y-2 border-t pt-4">
        <h3 id={headingId} className="text-sm font-semibold">{title}</h3>
        {access.uuids.length ? (
          <ul className="divide-y">
            {access.uuids.map((uuid) => {
              const user = users.get(uuid);
              return (
                <li key={uuid} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <div className="min-w-0 wrap-anywhere text-sm">
                    {user && <p>{fullName(user)}{user.status !== UserStatus.ACTIVE && " (неактивен)"}</p>}
                    <p className="text-xs text-muted-foreground">{uuid}</p>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={pending}
                    aria-label={`Отозвать доступ у ${user ? fullName(user) : uuid}`}
                    onClick={() => void changeAccess(uuid, "revoke")}
                  >
                    Отозвать
                  </Button>
                </li>
              );
            })}
          </ul>
        ) : <p className="text-sm text-muted-foreground">{emptyMessage}</p>}
      </section>
    </div>
  );
}
