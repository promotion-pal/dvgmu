import { useId, useRef, useState } from "react";
import { PencilIcon, PlusIcon, ArrowLeftIcon } from "lucide-react";
import { UserStatus } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { listTaskQueues } from "@/features/tasks/api";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Badge } from "@/shared/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/shared/ui/dialog";
import { DictionaryData, DictionaryEmpty } from "./dictionary-shared";
import { useAccessDirectory } from "./use-access-directory";
import { useGroupDirectory, type Grant } from "./use-group-directory";
import { AccessEditor, type Option, type Person } from "./direction-access-editor";

const primaryRoles = [
  ["assigner", "Диспетчер", "Назначает исполнителей"],
  ["executor", "Исполнитель", "Выполняет назначенные заявки"],
  ["registrar", "Регистратор", "Подаёт заявки за других сотрудников"],
];
const roles = [
  ...primaryRoles,
  ["priority_editor", "Изменять приоритет"],
  ["deadline_editor", "Изменять срок"],
  ["registry_reader", "Просматривать общий реестр", "Только в доступных очередях, без конфиденциальных заявок"],
  ["registry_export", "Выгружать реестр в Excel", "Нужны права на просмотр реестра и очереди"],
];

const normalize = (text: string) => text.toLocaleLowerCase("ru").replaceAll("ё", "е").trim();

export function DirectionAccess({ directionId }: { directionId: bigint }) {
  const directory = useAccessDirectory();
  const access = useGroupDirectory();
  return (
    <DictionaryData load={listTaskQueues}>
      {(queues) => (
        <AccessList
          key={String(directionId)}
          scope={String(directionId)}
          queues={queues.filter(q => q.directionId === directionId)}
          directory={directory}
          access={access}
        />
      )}
    </DictionaryData>
  );
}

function AccessList({
  scope,
  queues,
  directory,
  access,
}: {
  scope: string;
  queues: Awaited<ReturnType<typeof listTaskQueues>>;
  directory: ReturnType<typeof useAccessDirectory>;
  access: ReturnType<typeof useGroupDirectory>;
}) {
  const [group, setGroup] = useState(false);
  const [search, setSearch] = useState("");
  const [picker, setPicker] = useState("");
  const [expanded, setExpanded] = useState<string>();
  const rowPrefix = useId();
  const dirty = useRef(false);
  const [editing, setEditing] = useState<Person | null>();
  const [busy, setBusy] = useState(false);
  const { details, groups, loadError, setRevision } = access;
  const { users, directoryError, retryDirectory } = directory;
  if (loadError || directoryError)
    return (
      <div role="alert" className="space-y-3">
        <p>Не удалось загрузить список сотрудников или права доступа.</p>
        <Button
          variant="outline"
          onClick={() => {
            retryDirectory();
            setRevision((n) => n + 1);
          }}
        >
          Повторить
        </Button>
      </div>
    );
  if (!details || !directory.directory) return <p role="status">Загружаем права…</p>;
  const options: Option[] = [
    ...roles.map(([role, label, hint]) => ({
      role,
      label,
      hint,
      scope,
      primary: primaryRoles.some(([code]) => code === role),
    })),
    ...[...queues]
      .sort((a, b) => a.name.localeCompare(b.name, "ru"))
      .map((q) => ({ scope: q.code, role: "view", label: q.name, disabled: !q.active })),
  ];
  const groupName = (id: string) => groups.get(id) ?? "Группа № " + id;
  const people = new Map<string, Person>();
  if (group) groups.forEach((name, id) => people.set(id, { name, id }));
  else
    users.forEach((u, id) =>
      people.set(id, {
        id,
        name: [u.lastName, u.firstName, u.patronymic].filter(Boolean).join(" ") || id,
        email: u.email,
        disabled: u.status !== UserStatus.ACTIVE,
      }),
    );
  const grants = group ? details.groups : details.exceptions;
  const personal = new Map<string, Grant[]>();
  const sources = new Map<string, Map<string, string[]>>();
  const ids = new Set<string>();
  const queueCodes = new Set(queues.map(q => q.code));
  const inDirection = (g: {role:string;scope:string}) => g.role === "view" ? queueCodes.has(g.scope) : g.scope === scope;
  for (const g of grants) {
    const id = group ? g.groupId! : g.userUuid!;
    if (!inDirection(g)) continue;
    if (g.role !== "view") ids.add(id);
    if (!personal.has(id)) personal.set(id, []);
    personal.get(id)!.push(g);
  }
  if (!group)
    for (const g of details.effective) {
      if (!g.groupId || !inDirection(g)) continue;
      if (g.role !== "view") ids.add(g.userUuid);
      if (!sources.has(g.userUuid)) sources.set(g.userUuid, new Map());
      const inherited = sources.get(g.userUuid)!;
      const key = g.role === "view" ? "view:" + g.scope : g.role;
      inherited.set(key, [...(inherited.get(key) ?? []), groupName(g.groupId)]);
    }
  const matches = (p: Person, q: string) => normalize([p.name, p.email, p.id].join(" ")).includes(normalize(q));
  const rows = [...ids]
    .map((id) => people.get(id) ?? { id, name: group ? groupName(id) : id, disabled: true, email: "" })
    .filter((p) => matches(p, search))
    .sort((a, b) => a.name.localeCompare(b.name, "ru"));
  const choices = [...people.values()].filter((p) => !p.disabled && matches(p, picker)).slice(0, 40);
  const add = group ? "Добавить группу" : "Добавить сотрудника";
  const close = () => {
    dirty.current = false;
    setExpanded(undefined);
    setEditing(undefined);
    setPicker("");
  };
  function leaveRow() {
    if (busy || (dirty.current && !window.confirm("Закрыть форму без сохранения изменений?"))) return false;
    close();
    return true;
  }
  function editor(person: Person, inline = false) {
    return (
      <AccessEditor
        key={person.id}
        person={person}
        group={group}
        options={options}
        grants={personal.get(person.id) ?? []}
        inherited={sources.get(person.id)}
        inline={inline}
        busy={busy}
        setBusy={setBusy}
        close={close}
        saved={() => {
          close();
          setRevision((n) => n + 1);
        }}
      />
    );
  }
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-1 rounded-full bg-muted p-1">
          {["Сотрудники", "Группы"].map((label, i) => (
            <Button
              key={label}
              size="sm"
              variant={group === !!i ? "default" : "ghost"}
              aria-pressed={group === !!i}
              onClick={() => {
                if (group === !!i || !leaveRow()) return;
                setGroup(!!i);
                setSearch("");
              }}
            >
              {label}
            </Button>
          ))}
        </div>
        <Button
          disabled={busy}
          onClick={() => {
            if (leaveRow()) setEditing(null);
          }}
        >
          <PlusIcon />
          {add}
        </Button>
      </div>
      <Input
        type="search"
        aria-label="Поиск по списку"
        placeholder={group ? "Поиск по названию группы" : "Поиск по ФИО или почте"}
        value={search}
        disabled={busy}
        onChange={(e) => {
          const active = rows.find((p) => p.id === expanded);
          if (active && !matches(active, e.target.value) && !leaveRow()) return;
          setSearch(e.target.value);
        }}
      />
      {!rows.length ? (
        <DictionaryEmpty>
          {search
            ? "Ничего не найдено."
            : group
              ? "Групп с доступом пока нет."
              : "Сотрудникам пока не назначили роли в этом направлении."}
        </DictionaryEmpty>
      ) : (
        <ul className="divide-y rounded-2xl border">
          {rows.map((p) => {
            const open = expanded === p.id;
            const panelId = rowPrefix + "-" + p.id;
            const direct = personal.get(p.id) ?? [];
            const inherited = sources.get(p.id);
            return (
              <li key={p.id} className="min-w-0 p-3 wrap-anywhere sm:p-4">
                <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto]">
                  <div className="min-w-0">
                    <p className="font-semibold">{p.name}</p>
                    {p.email && <p className="text-sm text-muted-foreground">{p.email}</p>}
                    {p.disabled && <p className="text-sm text-destructive">Нет в активном каталоге</p>}
                  </div>
                  <div className="col-span-2 grid min-w-0 gap-1 text-sm md:col-span-1">
                    {roles.map(([role, label]) => {
                      const own = direct.find((g) => g.role === role);
                      const via = inherited?.get(role);
                      if (!own && !via) return null;
                      return (
                        <div key={role} className="flex flex-wrap items-center gap-2">
                          <Badge variant="secondary">{label}</Badge>
                          {own && (
                            <span className="text-muted-foreground">
                              {own.expired
                                ? "Срок истёк"
                                : group && !own.synced
                                  ? "Группа не синхронизирована"
                                  : own.expiresAt
                                    ? "До " + new Date(own.expiresAt).toLocaleString("ru-RU")
                                    : via
                                      ? "Лично"
                                      : ""}
                            </span>
                          )}
                          {via && <span className="text-muted-foreground">Через группу «{via.join("», «")}»</span>}
                        </div>
                      );
                    })}
                  </div>
                  <Button
                    variant={open ? "secondary" : "outline"}
                    size="icon-sm"
                    className="col-start-2 row-start-1 md:col-start-3"
                    aria-expanded={open}
                    aria-controls={open ? panelId : undefined}
                    title={open ? "Свернуть" : "Изменить доступ"}
                    disabled={busy}
                    aria-label={"Изменить доступ — " + p.name}
                    onClick={() => {
                      if (leaveRow() && !open) setExpanded(p.id);
                    }}
                  >
                    <PencilIcon />
                  </Button>
                </div>
                {open && (
                  <section
                    id={panelId}
                    aria-label={"Права — " + p.name}
                    className="mt-4 border-t pt-4 text-sm"
                    onChange={() => {
                      dirty.current = true;
                    }}
                  >
                    {editor(p, true)}
                  </section>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <Dialog
        open={editing !== undefined}
        onOpenChange={(v) => {
          if (!v && !busy) close();
        }}
      >
        <DialogContent
          className={editing ? "max-h-[94dvh] gap-3 md:max-w-3xl" : "max-h-[94dvh] gap-4 sm:max-w-xl"}
          showCloseButton={!busy}
        >
          <DialogHeader className="pr-7 text-left">
            <DialogTitle>
              {editing ? (ids.has(editing.id) ? "Изменить доступ" : "Назначить права") : add}
            </DialogTitle>
            <DialogDescription>
              {editing
                ? "Роли действуют для всех услуг этого направления."
                : group
                  ? "Выберите группу из каталога."
                  : "Найдите сотрудника по фамилии или почте."}
            </DialogDescription>
          </DialogHeader>
          {editing ? (
            <>
              <div className="flex min-w-0 items-center gap-2 rounded-xl bg-muted p-2">
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label="Выбрать другого"
                  disabled={busy}
                  onClick={() => setEditing(null)}
                >
                  <ArrowLeftIcon />
                </Button>
                <div className="min-w-0 wrap-anywhere">
                  <p className="font-semibold">{editing.name}</p>
                  <p>{editing.email}</p>
                </div>
              </div>
              {editor(editing)}
            </>
          ) : (
            <div className="grid min-w-0 gap-2">
              <Input
                type="search"
                placeholder={group ? "Название группы" : "Фамилия или почта"}
                aria-label={group ? "Название группы" : "Фамилия или почта"}
                value={picker}
                onChange={(e) => setPicker(e.target.value)}
              />
              <div className="max-h-[45dvh] divide-y overflow-y-auto">
                {!choices.length && <p className="p-3 text-muted-foreground">Ничего не найдено</p>}
                {choices.map((p) => (
                  <button
                    type="button"
                    className="block min-h-11 w-full cursor-pointer rounded-lg p-3 text-left wrap-anywhere hover:bg-muted focus-visible:bg-muted"
                    key={p.id}
                    onClick={() => setEditing(p)}
                  >
                    <span className="block font-medium">{p.name}</span>
                    <span className="text-muted-foreground">
                      {p.email} {ids.has(p.id) && " · Уже есть доступ"}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
