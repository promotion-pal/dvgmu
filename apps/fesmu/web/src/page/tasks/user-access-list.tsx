import type { User } from "@fesmu/contract/mdm/entity/user.entity_pb";
import { UserStatus } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { Popover } from "radix-ui";
import { useId, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import type { useAccessDirectory } from "./use-access-directory";

function fullName(user: User) {
  return [user.lastName, user.firstName, user.patronymic].filter(Boolean).join(" ") || user.uuid;
}

function matchesSearch(uuid: string, user: User | undefined, term: string) {
  const searchable = user ? `${fullName(user)} ${user.email ?? ""} ${uuid}` : uuid;
  return searchable.toLocaleLowerCase("ru").includes(term);
}

export function UserAccessList({ directoryState, uuids, info, initial, change }: {
  directoryState: ReturnType<typeof useAccessDirectory>;
  uuids: string[];
  info: (uuid: string) => ReactNode;
  initial: (uuid: string) => { reason: string; until: string };
  change: (uuid: string, action: "grant" | "revoke", reason: string, until: string) => Promise<boolean>;
}) {
  const { directory, directoryError, retryDirectory, users } = directoryState;
  const [reason, setReason] = useState("");
  const [until, setUntil] = useState("");
  const [query, setQuery] = useState("");
  const [grantedQuery, setGrantedQuery] = useState("");
  const [selected, setSelected] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [searchBoundary, setSearchBoundary] = useState<HTMLElement | null>(null);
  const [pending, setPending] = useState(false);
  const headingId = useId();
  const inputId = useId();
  const listId = useId();
  const grantedList = useRef<HTMLUListElement>(null);

  async function changeAccess(userUuid: string, action: "grant" | "revoke") {
    if (!userUuid || pending) return;
    setPending(true);
    try {
      if (await change(userUuid, action, reason, until) && action === "grant") {
        setSelected("");
        setQuery("");
        setReason("");
        setUntil("");
      }
    } finally {
      setPending(false);
    }
  }

  function grant(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void changeAccess(selected, "grant");
  }

  const term = query.trim().toLocaleLowerCase("ru");
  const matches = term ? directory?.filter((user) =>
    user.status === UserStatus.ACTIVE && user.uuid
      && matchesSearch(user.uuid, user, term),
  ) ?? [] : [];
  const grantedTerm = grantedQuery.trim().toLocaleLowerCase("ru");
  const visibleGrants = grantedTerm
    ? uuids.filter((uuid) => matchesSearch(uuid, users.get(uuid), grantedTerm))
    : uuids;
  const options = matches.slice(0, 50);
  const resultsOpen = searchOpen && Boolean(term) && !selected && !pending;
  const activeUser = options[activeIndex];

  function chooseUser(user: User) {
    const existing = initial(user.uuid);
    setReason(existing.reason);
    setUntil(existing.until);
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
          <fieldset disabled={pending} className="grid min-w-0 gap-3">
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
                <Popover.Portal container={searchBoundary}>
                  <Popover.Content
                    role="presentation"
                    align="start"
                    sideOffset={4}
                    collisionBoundary={searchBoundary}
                    collisionPadding={8}
                    className="z-50 max-h-[min(14rem,var(--radix-popover-content-available-height,14rem))] w-(--radix-popover-trigger-width) overflow-y-auto overscroll-contain rounded-xl bg-popover text-popover-foreground border shadow-floating"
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
                          className="min-h-11 cursor-pointer border-b px-3 py-2 text-base last:border-0 hover:bg-accent hover:text-accent-foreground aria-selected:bg-accent aria-selected:text-accent-foreground aria-selected:inset-ring-2 aria-selected:inset-ring-brand"
                          onMouseDown={(event) => event.preventDefault()}
                          onClick={() => chooseUser(user)}
                        >
                          <span className="block wrap-anywhere font-medium">{fullName(user)}</span>
                          <span className="block wrap-anywhere text-sm text-muted-foreground">{user.email || user.uuid}</span>
                        </li>
                      ))}
                    </ul>
                    {!options.length && (
                      <p role="status" className="px-2.5 py-2 text-sm text-muted-foreground">Нет подходящих активных пользователей.</p>
                    )}
                    {matches.length > options.length && (
                      <p className="border-t px-2.5 py-2 text-sm text-muted-foreground">Показаны первые 50 пользователей. Уточните поиск.</p>
                    )}
                  </Popover.Content>
                </Popover.Portal>
              </Popover.Root>
            </div>
            <label className="grid min-w-0 gap-2 text-sm font-medium">
              Основание для исключения (обязательно)
              <Input required maxLength={500} value={reason} onChange={event => setReason(event.target.value)} />
            </label>
            <label className="grid min-w-0 gap-2 text-sm font-medium">
              До даты (необязательно)
              <Input type="datetime-local" value={until} onChange={event => setUntil(event.target.value)} />
            </label>
            <Button className="w-fit" type="submit" disabled={!selected || !reason.trim()}>
              {uuids.includes(selected) ? "Обновить исключение" : "Добавить исключение"}
            </Button>
          </fieldset>
        </form>
      ) : directoryError ? (
        <div className="space-y-2">
          <p role="alert" className="text-sm text-destructive">Не удалось загрузить каталог MDM.</p>
          <Button variant="outline" size="sm" onClick={retryDirectory}>Повторить</Button>
        </div>
      ) : <p role="status" className="text-sm text-muted-foreground">Загружаем каталог MDM…</p>}
      <section aria-labelledby={headingId} className="space-y-2 border-t pt-4">
        <h3 id={headingId} className="h4">Индивидуальные назначения</h3>
        {uuids.length ? (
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
                    <li key={uuid} className="portal-action-row flex flex-wrap items-center justify-between gap-2 rounded-xl p-2">
                      <div className="min-w-0 wrap-anywhere text-sm">
                        <p>{user ? fullName(user) : uuid}{user && user.status !== UserStatus.ACTIVE && " (неактивен)"}</p>
                        {info(uuid)}
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={pending}
                        aria-label={`Отозвать исключение у ${user ? fullName(user) : uuid}`}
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
        ) : <p className="text-sm text-muted-foreground">Индивидуальных назначений нет.</p>}
      </section>
    </div>
  );
}
