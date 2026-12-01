import { Code, ConnectError } from "@connectrpc/connect";
import type { User } from "@fesmu/contract/mdm/entity/user.entity_pb";
import { UserStatus } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { Popover } from "radix-ui";
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import type { useAccessDirectory } from "./use-access-directory";

type AccessState =
  | { status: "loading" | "denied" | "error" }
  | { status: "ready"; uuids: string[] };

function fullName(user: User) {
  return [user.lastName, user.firstName, user.patronymic].filter(Boolean).join(" ") || user.uuid;
}

function matchesSearch(uuid: string, user: User | undefined, term: string) {
  const searchable = user ? `${fullName(user)} ${user.email ?? ""} ${uuid}` : uuid;
  return searchable.toLocaleLowerCase("ru").includes(term);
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
  const [grantedQuery, setGrantedQuery] = useState("");
  const [selected, setSelected] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [searchBoundary, setSearchBoundary] = useState<HTMLElement | null>(null);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const headingId = useId();
  const inputId = useId();
  const listId = useId();
  const grantedList = useRef<HTMLUListElement>(null);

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
      && matchesSearch(user.uuid, user, term),
  ) ?? [] : [];
  const grantedTerm = grantedQuery.trim().toLocaleLowerCase("ru");
  const visibleGrants = grantedTerm
    ? access.uuids.filter((uuid) => matchesSearch(uuid, users.get(uuid), grantedTerm))
    : access.uuids;
  const options = matches.slice(0, 50);
  const resultsOpen = searchOpen && Boolean(term) && !selected && !pending;
  const activeUser = options[activeIndex];

  function chooseUser(user: User) {
    setSelected(user.uuid);
    setQuery(fullName(user));
    setSearchOpen(false);
    setActiveIndex(-1);
  }

  function handleSearchKeys(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || selected) return;
    if (event.key === "Enter") {
      event.preventDefault();
      if (resultsOpen && activeUser) chooseUser(activeUser);
    } else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && options.length) {
      event.preventDefault();
      const nextIndex = event.key === "ArrowDown"
        ? Math.min(activeIndex + 1, options.length - 1)
        : activeIndex < 0 ? options.length - 1 : Math.max(activeIndex - 1, 0);
      setSearchOpen(true);
      setActiveIndex(nextIndex);
      requestAnimationFrame(() => {
        document.getElementById(`${listId}-${options[nextIndex].uuid}`)?.scrollIntoView({ block: "nearest" });
      });
    }
  }

  return (
    <div className="grid min-w-0 gap-4">
      {directory ? (
        <form onSubmit={grant}>
          <fieldset disabled={pending} className="grid min-w-0 gap-2">
            <div className="grid min-w-0 gap-1.5">
              <label htmlFor={inputId} className="text-sm font-medium">Найти пользователя MDM</label>
              <Popover.Root
                open={resultsOpen}
                onOpenChange={(open) => {
                  setSearchOpen(open);
                  if (!open) setActiveIndex(-1);
                }}
              >
                <Popover.Anchor asChild>
                  <Input
                    id={inputId}
                    type="search"
                    role="combobox"
                    aria-autocomplete="list"
                    aria-expanded={resultsOpen}
                    aria-controls={resultsOpen ? listId : undefined}
                    aria-activedescendant={resultsOpen && activeUser ? `${listId}-${activeUser.uuid}` : undefined}
                    autoComplete="off"
                    value={query}
                    placeholder="ФИО, логин или UUID"
                    onFocus={({ currentTarget }) => {
                      setSearchBoundary(currentTarget.closest<HTMLElement>("[data-slot='dialog-content']"));
                      setSearchOpen(true);
                    }}
                    onClick={() => setSearchOpen(true)}
                    onChange={({ target }) => {
                      setQuery(target.value);
                      setSelected("");
                      setSearchOpen(true);
                      setActiveIndex(-1);
                    }}
                    onKeyDown={handleSearchKeys}
                  />
                </Popover.Anchor>
                <Popover.Content
                  role="presentation"
                  align="start"
                  sideOffset={4}
                  collisionBoundary={searchBoundary}
                  collisionPadding={8}
                  className="z-50 max-h-[min(14rem,var(--radix-popover-content-available-height,14rem))] w-(--radix-popover-trigger-width) overflow-y-auto overscroll-contain rounded-md border bg-popover text-popover-foreground shadow-md"
                  onOpenAutoFocus={(event) => event.preventDefault()}
                  onCloseAutoFocus={(event) => event.preventDefault()}
                  onInteractOutside={(event) => {
                    if (event.target instanceof HTMLElement && event.target.id === inputId) event.preventDefault();
                  }}
                >
                  <ul id={listId} role="listbox" aria-label="Пользователи MDM">
                    {options.map((user, index) => (
                      <li
                        key={user.uuid}
                        id={`${listId}-${user.uuid}`}
                        role="option"
                        aria-selected={index === activeIndex}
                        className="cursor-pointer border-b px-2.5 py-2 text-sm last:border-0 hover:bg-accent hover:text-accent-foreground aria-selected:bg-accent aria-selected:text-accent-foreground"
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => chooseUser(user)}
                      >
                        <span className="block wrap-anywhere font-medium">{fullName(user)}</span>
                        <span className="block wrap-anywhere text-xs text-muted-foreground">{user.email || user.uuid}</span>
                      </li>
                    ))}
                  </ul>
                  {!options.length && (
                    <p role="status" className="px-2.5 py-2 text-sm text-muted-foreground">Нет подходящих активных пользователей.</p>
                  )}
                  {matches.length > options.length && (
                    <p className="border-t px-2.5 py-2 text-xs text-muted-foreground">Показаны первые 50 пользователей. Уточните поиск.</p>
                  )}
                </Popover.Content>
              </Popover.Root>
            </div>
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
          <>
            <Input
              type="search"
              aria-label="Поиск среди пользователей с доступом"
              placeholder="Поиск среди добавленных"
              value={grantedQuery}
              onChange={({ currentTarget }) => {
                setGrantedQuery(currentTarget.value);
                if (grantedList.current) grantedList.current.scrollTop = 0;
              }}
            />
            {visibleGrants.length ? (
              <ul
                ref={grantedList}
                aria-labelledby={headingId}
                tabIndex={0}
                className="max-h-[min(14rem,40dvh)] divide-y overflow-y-auto overscroll-contain pr-1 focus-visible:outline-2 focus-visible:outline-ring"
              >
                {visibleGrants.map((uuid) => {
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
            ) : <p role="status" className="text-sm text-muted-foreground">Среди добавленных никто не найден.</p>}
          </>
        ) : <p className="text-sm text-muted-foreground">{emptyMessage}</p>}
      </section>
    </div>
  );
}
