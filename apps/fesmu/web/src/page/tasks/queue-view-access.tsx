import { Code, ConnectError, createClient } from "@connectrpc/connect";
import type { User } from "@fesmu/contract/mdm/entity/user.entity_pb";
import { UserStatus } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { UserService } from "@fesmu/contract/mdm/service/user.service_pb";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { listQueueViewers, queueAccess, taskCallOptions } from "@/features/tasks/api";
import { connectTransport } from "@/shared/config/api";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { selectClass } from "./service-configuration-fields";

const usersClient = createClient(UserService, connectTransport);

type ViewersState =
  | { status: "loading" | "denied" | "error" }
  | { status: "ready"; uuids: string[] };

function fullName(user: User) {
  return [user.lastName, user.firstName, user.patronymic].filter(Boolean).join(" ") || user.uuid;
}

export function QueueViewAccess({ queueCode }: { queueCode: string }) {
  const [viewers, setViewers] = useState<ViewersState>({ status: "loading" });
  const [revision, setRevision] = useState(0);
  const [directory, setDirectory] = useState<User[]>();
  const [directoryError, setDirectoryError] = useState(false);
  const [directoryRevision, setDirectoryRevision] = useState(0);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState("");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const users = useMemo(() => new Map(directory?.map((user) => [user.uuid, user])), [directory]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    listQueueViewers(queueCode, signal).then(
      (uuids) => { if (!signal.aborted) setViewers({ status: "ready", uuids }); },
      (error: unknown) => {
        if (!signal.aborted) {
          setViewers({ status: ConnectError.from(error).code === Code.PermissionDenied ? "denied" : "error" });
        }
      },
    );
    return () => controller.abort();
  }, [queueCode, revision]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    usersClient.userFetch({}, { ...taskCallOptions, signal }).then(
      ({ users }) => { if (!signal.aborted) setDirectory(users); },
      () => { if (!signal.aborted) setDirectoryError(true); },
    );
    return () => controller.abort();
  }, [directoryRevision]);

  function refresh() {
    setViewers({ status: "loading" });
    setRevision((value) => value + 1);
  }

  async function changeAccess(userUuid: string, action: "grant" | "revoke") {
    if (!userUuid || pending || viewers.status !== "ready") return;
    setPending(true);
    setMessage("");
    try {
      const request = { queueCode, userUuid };
      if (action === "grant") {
        await queueAccess.grantQueueViewAccess(request, taskCallOptions);
        setSelected("");
        setQuery("");
      } else {
        await queueAccess.revokeQueueViewAccess(request, taskCallOptions);
      }
      refresh();
    } catch (error) {
      switch (ConnectError.from(error).code) {
        case Code.PermissionDenied:
          setViewers({ status: "denied" });
          break;
        case Code.NotFound:
          setMessage(action === "grant" ? "Очередь или активный пользователь MDM больше недоступны." : "Очередь больше недоступна.");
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

  if (viewers.status === "loading") return <p role="status" className="text-sm text-muted-foreground">Загружаем права просмотра…</p>;
  if (viewers.status === "denied") return <p role="alert" className="text-sm text-destructive">Для управления доступом нужны права администратора FESMU.</p>;
  if (viewers.status !== "ready") {
    return (
      <div className="space-y-2">
        <p role="alert" className="text-sm text-destructive">Не удалось загрузить права просмотра.</p>
        <Button variant="outline" size="sm" onClick={refresh}>Повторить</Button>
      </div>
    );
  }

  const term = query.trim().toLocaleLowerCase("ru");
  const granted = new Set(viewers.uuids);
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
            ) : term && <p role="status" className="text-sm text-muted-foreground">Нет подходящих активных пользователей без доступа к очереди.</p>}
            {matches.length > 50 && <p className="text-sm text-muted-foreground">Показаны первые 50 пользователей. Уточните поиск.</p>}
            <Button className="w-fit" type="submit" size="sm" disabled={!selected}>Выдать доступ</Button>
          </fieldset>
        </form>
      ) : directoryError ? (
        <div className="space-y-2">
          <p role="alert" className="text-sm text-destructive">Не удалось загрузить каталог MDM.</p>
          <Button variant="outline" size="sm" onClick={() => {
            setDirectoryError(false);
            setDirectoryRevision((value) => value + 1);
          }}>Повторить</Button>
        </div>
      ) : <p role="status" className="text-sm text-muted-foreground">Загружаем каталог MDM…</p>}
      {message && <p role="alert" className="text-sm text-destructive">{message}</p>}
      <section aria-labelledby="queue-viewers" className="space-y-2 border-t pt-4">
        <h3 id="queue-viewers" className="text-sm font-semibold">У кого есть доступ</h3>
        {viewers.uuids.length ? (
          <ul className="divide-y">
            {viewers.uuids.map((uuid) => {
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
        ) : <p className="text-sm text-muted-foreground">Права просмотра ещё никому не выданы.</p>}
      </section>
    </div>
  );
}
