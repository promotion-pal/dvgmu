import { useUserProvider } from "@/widgets/session";
import { listServiceDrafts, steps } from "./service-draft";
import { TaskToggleRow } from "@/features/tasks/task-toggle-row";
import { ArrowLeftIcon, PencilIcon, PlusIcon } from "lucide-react";
import { Tabs } from "radix-ui";
import { useCallback, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import {
  listTaskDirections,
  listTaskQueues,
  listTaskPriorities,
  listTaskServices,
  listTaskStatuses,
  taskCallOptions,
  taskCatalog,
  taskDirections,
  taskPriorities,
  taskServiceRoutes,
  taskStatuses,
} from "@/features/tasks/api";
import { ROUTE } from "@/shared/config/path";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Switch } from "@/shared/ui/switch";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/shared/ui/table";
import {
  ActivityFilter,
  DeleteDictionaryEntry,
  DictionaryData,
  DictionarySearch,
  DictionaryEmpty,
  dictionaryListClass,
  dictionaryDialog,
  type Creation,
  DictionaryFields,
  DictionaryForm,
  DictionaryHeading,
  SaveButton,
  dictionaryFilterClass,
  dictionaryPage,
  selectClass,
  type DictionaryValues,
} from "./dictionary-shared";
import { StatusBadge } from "./status-badge";
import { DirectionAccess } from "./direction-access";
import "./dictionaries.css";
import { DocumentTemplates } from "./document-templates";
import { QueueDictionary, RecoverReviewTask } from "./queue-dictionary";

const tabs = [
  { value: "services", action: "Создать услугу", label: "Услуги" },
  { value: "templates", action: "Создать шаблон", label: "Шаблоны документов" },
  { value: "directions", action: "Создать направление", label: "Направления" },
  { value: "statuses", action: "Создать статус", label: "Статусы" },
  { value: "priorities", action: "Создать приоритет", label: "Приоритеты" },
  { value: "queues", action: "Создать очередь", label: "Очереди" },
];

export default function TaskDictionaries() {
  const [params, setParams] = useSearchParams();
  const selected = params.get("tab");
  const current = tabs.find(({ value }) => value === selected) ?? tabs[0];
  const tab = current.value;
  const [creating, setCreating] = useState(false);
  const creation = { creating, closeCreate: () => setCreating(false) };
  const template = params.get("template");
  const accessId = params.get("access");
  if (tab === "directions" && accessId) {
    return (
      <div className={dictionaryPage + " space-y-5"}>
        <DictionaryData load={listTaskDirections}>
          {(directions) => {
            const direction = directions.find((item) => String(item.id) === accessId);
            return (
              <>
                <header className="flex items-start gap-3">
                  <Button asChild size="icon" variant="outline" className="shrink-0">
                    <Link to="?tab=directions" aria-label="К направлениям">
                      <ArrowLeftIcon />
                    </Link>
                  </Button>
                  <div className="min-w-0">
                    <h1 className="h1 wrap-anywhere">{direction?.name ?? "Направление не найдено"}</h1>
                    {direction && (
                      <p className="mt-1 text-sm text-muted-foreground">Права на все услуги направления</p>
                    )}
                  </div>
                </header>
                {direction && <DirectionAccess key={accessId} directionId={direction.id} />}
              </>
            );
          }}
        </DictionaryData>
      </div>
    );
  }
  if (tab === "templates" && template && /^(new|[1-9][0-9]*)$/.test(template))
    return (
      <div className={dictionaryPage}>
        <DocumentTemplates templateId={template === "new" ? 0n : BigInt(template)} />
      </div>
    );

  return (
    <div className={dictionaryPage}>
      <DictionaryHeading
        title="Справочники"
        description={tab === "templates" ? "Создание и проверка шаблонов документов" : "Настройки сервиса заявок"}
        action={
          tab === "services" ? (
            <Button asChild>
              <Link to={ROUTE.TASK_SERVICE_NEW}>
                <PlusIcon />
                Создать услугу
              </Link>
            </Button>
          ) : (
            <Button
              onClick={() => (tab === "templates" ? setParams({ tab, template: "new" }) : setCreating(true))}
            >
              <PlusIcon />
              {current.action}
            </Button>
          )
        }
      />
      <Tabs.Root
        value={tab}
        onValueChange={(value) => setParams(value === "services" ? {} : { tab: value }, { replace: true })}
      >
        <Tabs.List aria-label="Справочники" className="mb-4 flex flex-wrap gap-2 border-b pb-2">
          {tabs.map(({ value, label }) => (
            <Tabs.Trigger key={value} value={value} asChild>
              <Button variant={tab === value ? "default" : "ghost"}>{label}</Button>
            </Tabs.Trigger>
          ))}
        </Tabs.List>
        <Tabs.Content value="services" className="outline-none">
          <Services />
        </Tabs.Content>
        <Tabs.Content value="templates" className="outline-none">
          <DocumentTemplates />
        </Tabs.Content>
        <Tabs.Content value="directions" className="outline-none">
          <Directions {...creation} />
        </Tabs.Content>
        <Tabs.Content value="statuses" className="outline-none">
          <NamedDictionary
            label="Статус"
            {...creation}
            addLabel="Создать статус"
            showTerminal
            load={listTaskStatuses}
            remove={(id) => taskStatuses.deleteStatus({ id }, taskCallOptions)}
            save={(entry, values, fields) => {
              const input = {
                ...values,
                terminal: fields.has("terminal"),
                color: String(fields.get("color") ?? ""),
              };
              if (entry?.certificateJournal) {
                return taskStatuses.updateStatus(
                  { id: entry.id, name: input.name, sortOrder: input.sortOrder, color: input.color },
                  taskCallOptions,
                );
              }
              return entry
                ? taskStatuses.updateStatus(
                    { ...input, id: entry.id, active: fields.has("active") },
                    taskCallOptions,
                  )
                : taskStatuses.createStatus(input, taskCallOptions);
            }}
          />
        </Tabs.Content>
        <Tabs.Content value="priorities" className="outline-none">
          <NamedDictionary
            label="Приоритет"
            {...creation}
            addLabel="Создать приоритет"
            load={listTaskPriorities}
            remove={(id) => taskPriorities.deletePriority({ id }, taskCallOptions)}
            save={(entry, values, fields) =>
              entry
                ? taskPriorities.updatePriority(
                    { ...values, id: entry.id, active: fields.has("active") },
                    taskCallOptions,
                  )
                : taskPriorities.createPriority(values, taskCallOptions)
            }
          />
        </Tabs.Content>
        <Tabs.Content value="queues" className="outline-none">
          <QueueDictionary {...creation} />
        </Tabs.Content>
      </Tabs.Root>
    </div>
  );
}

type Row = { id: bigint | string; cells: ReactNode[] };

function DictionaryTable({ headings, rows, empty }: { headings: string[]; rows: Row[]; empty: string }) {
  if (rows.length === 0) {
    return <DictionaryEmpty>{empty}</DictionaryEmpty>;
  }

  return (
    <Table aria-label={headings[0]} className="tasks-dictionary-table">
      <TableHeader>
        <TableRow>
          {headings.map((heading) => (
            <TableHead key={heading} scope="col" className={heading === "Действия" ? "text-right" : undefined}>
              {heading}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map(({ id, cells }) => (
          <TableRow key={String(id)}>
            {cells.map((cell, index) => (
              <TableCell key={headings[index]} data-label={headings[index]}>
                {cell}
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

async function readServiceDirectories(signal: AbortSignal) {
  const [directions, queues] = await Promise.all([listTaskDirections(signal), listTaskQueues(signal)]);
  return { directions, queueNames: new Map(queues.map(q => [q.code, q.name])) };
}

function queueSummary(names: Map<string, string>, codes: string[], staged: boolean, byDepartment = false) {
  const ordered = staged ? codes : [...new Set(codes.filter(Boolean))];
  return ordered.map((code, index) => {
    if (index === 0 && byDepartment) return "По подразделению заявителя";
    return code ? names.get(code) || "Очередь недоступна" : "Очередь не выбрана";
  })
    .join(staged ? " → " : ", ");
}

async function readServices(signal: AbortSignal, queueNames: Map<string, string>, directionId?: bigint) {
  const services = await listTaskServices(signal, directionId);

  const queues = new Map<bigint, string>();
  for (let start = 0; start < services.length; start += 12) {
    await Promise.all(
      services.slice(start, start + 12).map(async ({ id }) => {
        const options = { ...taskCallOptions, signal };
        const { stages } = await taskServiceRoutes.getServiceWorkflow({ serviceId: id }, options);
        if (stages.length) {
          queues.set(id, queueSummary(queueNames, stages.map(s => s.queueCode), true, stages[0].routeByDepartment));
          return;
        }
        const { rules } = await taskServiceRoutes.getServiceRoutes({ serviceId: id }, options);
        const codes = rules.filter(rule => rule.active !== false).map(rule => rule.queueId);
        queues.set(id, queueSummary(queueNames, codes, false));
      }),
    );
  }

  return services.map((service) => ({
    ...service,
    queues: queues.get(service.id) || "Без активного маршрута",
  }));
}

function Services() {
  const user = useUserProvider(state => state.user?.uuid);
  return (
    <DictionaryData load={readServiceDirectories}>
      {(data) => <ServiceList key={user} user={user} {...data} />}
    </DictionaryData>
  );
}

function ServiceList({ user, directions, queueNames }: Awaited<ReturnType<typeof readServiceDirectories>> & { user?: string }) {
  const [search, setSearch] = useState("");
  const [state, setState] = useState("");
  const [drafts, setDrafts] = useState(() => user ? listServiceDrafts(user) : []);
  const [directionId, setDirectionId] = useState("");
  const [version, setVersion] = useState(0);
  const load = useCallback(
    (signal: AbortSignal) => readServices(signal, queueNames, directionId ? BigInt(directionId) : undefined),
    [directionId, queueNames],
  );
  const names = new Map(directions.map(({ id, name }) => [id, name]));

  const matches = (name: string) => name.toLowerCase().includes(search.trim().toLowerCase());
  const draftRows: Row[] = drafts
    .filter(d => (!state || state === "draft") && (!directionId || String(d.directionId) === directionId) && matches(d.name))
    .map(d => ({
      id: d.key,
      cells: [
        <div>
          <span className="font-semibold">{d.name}</span>
          <p className="text-sm text-muted-foreground">Шаг {d.step + 1} из {steps.length}</p>
        </div>,
        names.get(d.directionId) ?? "—",
        queueSummary(queueNames, d.queues, d.stages, d.byDepartment) || "—",
        <Badge variant="outline" className="min-w-max whitespace-nowrap">Черновик</Badge>,
        <div className="flex flex-wrap justify-end gap-2">
          <Button asChild size="sm" variant="outline">
            <Link to={ROUTE.TASK_SERVICE_NEW + "?" + d.query}>Продолжить</Link>
          </Button>
          <DeleteDictionaryEntry
            name={d.name}
            description="Все настройки этого черновика будут удалены."
            remove={async () => sessionStorage.removeItem(d.key)}
            onDeleted={() => setDrafts(items => items.filter(item => item.key !== d.key))}
          />
        </div>,
      ],
    }));

  return (
    <div className={dictionaryListClass}>
      <div className="flex flex-wrap items-end gap-3">
        <DictionarySearch value={search} onChange={setSearch} />
        <label className={dictionaryFilterClass}>
          Направление
          <select
            className={selectClass}
            value={directionId}
            onChange={({ target }) => setDirectionId(target.value)}
          >
            <option value="">Все направления</option>
            {directions.map(({ id, name }) => (
              <option key={String(id)} value={String(id)}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label className={dictionaryFilterClass}>
          Состояние
          <select className={selectClass} value={state} onChange={event => setState(event.target.value)}>
            <option value="">Все записи</option>
            <option value="true">Активные</option>
            <option value="false">Неактивные</option>
            <option value="draft">Черновики</option>
          </select>
        </label>
      </div>
      {draftRows.length > 0 && (
        <p className="text-sm text-muted-foreground">Черновики хранятся только в этой вкладке. После её закрытия они удалятся.</p>
      )}
      <DictionaryData key={`${directionId}:${version}`} load={load}>
        {(services) => (
          <DictionaryTable
            headings={["Услуга", "Направление", "Очереди", "Состояние", "Действия"]}
            empty={
              search || state
                ? "Ничего не найдено."
                : directionId
                  ? "В этом направлении пока нет услуг."
                  : "Услуг пока нет."
            }
            rows={[...draftRows, ...services
              .filter(
                (v) =>
                  (!state || String(!!v.active) === state) && matches(v.name),
              )
              .map((service) => ({
                id: service.id,
                cells: [
                  <span className="font-semibold">{service.name}</span>,
                  names.get(service.directionId) ?? "—",
                  service.queues,
                  <Badge variant="secondary" className={`min-w-max whitespace-nowrap ${service.active ? "bg-muted text-success" : ""}`}>
                    {service.active ? "Активна" : "Отключена"}
                  </Badge>,
                  <div className="flex flex-wrap justify-end gap-2">
                    <Button asChild variant="outline" size="icon-sm">
                      <Link
                        aria-label="Изменить услугу"
                        title="Изменить"
                        to={ROUTE.TASK_SERVICE_EDIT.replace(":serviceId", String(service.id))}
                      >
                        <PencilIcon />
                      </Link>
                    </Button>
                    {!service.certificateJournal && (
                      <DeleteDictionaryEntry
                        name={service.name}
                        description="Вместе с услугой будут удалены её форма, настройки и маршруты."
                        remove={() => taskCatalog.deleteService({ id: service.id }, taskCallOptions)}
                        onDeleted={() => setVersion((previous) => previous + 1)}
                      />
                    )}
                  </div>,
                ],
              }))]}
          />
        )}
      </DictionaryData>
    </div>
  );
}

type NamedEntry = DictionaryValues & {
  id: bigint;
  reviewQueueCode?: string;
  certificateJournal?: boolean;
  terminal?: boolean;
  color?: string;
  active?: boolean;
};
type NamedEditor = (entry: NamedEntry | undefined, values: DictionaryValues, data: FormData) => Promise<unknown>;

function EditDialog({
  entry,
  label,
  title,
  showTerminal,
  queues,
  save,
  onClose,
  onSaved,
}: {
  entry?: NamedEntry;
  label: string;
  title: string;
  showTerminal?: boolean;
  queues?: Awaited<ReturnType<typeof listTaskQueues>>;
  save: NamedEditor;
  onClose: () => void;
  onSaved: () => void;
}) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className={dictionaryDialog} aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <DictionaryForm onSave={(values, data) => save(entry, values, data)} onSaved={onSaved} showPreconditionReason={showTerminal}>
          {(saving) => (
            <>
              <DictionaryFields
                entry={entry}
                label={label}
                readOnlyCode={entry?.certificateJournal}
                prefix={queues ? "dir-" : showTerminal ? "status-" : "priority-"}
              >
                {queues && entry && (
                  <div className="grid min-w-0 gap-1.5">
                    <label className="grid min-w-0 gap-1.5 text-sm font-medium">
                      Резервная очередь
                      <select name="reserve" className={selectClass} defaultValue={entry?.reviewQueueCode ?? ""}>
                        <option value="">Не назначена</option>
                        {entry?.reviewQueueCode &&
                          !queues.some((q) => q.code === entry.reviewQueueCode && q.active) && (
                            <option value={entry.reviewQueueCode} disabled>
                              {queues.find((q) => q.code === entry.reviewQueueCode)?.name ?? entry.reviewQueueCode}{" "}
                              · недоступна
                            </option>
                          )}
                        {queues
                          .filter((q) => q.active)
                          .map((q) => (
                            <option key={q.code} value={q.code}>
                              {q.name}
                            </option>
                          ))}
                      </select>
                    </label>
                    <p className="text-sm text-muted-foreground">
                      Если основная очередь недоступна, сюда поступят заявки этого направления. Без резерва их
                      нельзя будет отправить.
                    </p>
                    <p className="text-sm text-muted-foreground">
                      Для конфиденциальных заявок и услуг с обязательным маршрутом резерв не используется.
                    </p>
                  </div>
                )}
              </DictionaryFields>
              {entry?.certificateJournal && (
                <p className="text-sm text-muted-foreground">
                  Этот статус нужен журналу справок. Можно изменить название, цвет и порядок сортировки.
                </p>
              )}
              {showTerminal && (
                <TaskToggleRow>
                  <input type="checkbox" name="terminal" defaultChecked={entry?.terminal} disabled={entry?.certificateJournal} />
                  Конечный статус
                </TaskToggleRow>
              )}
              {showTerminal && <StatusColorField initialColor={entry?.color ?? ""} disabled={saving} />}
              {entry && (
                <div className="grid gap-1">
                  <TaskToggleRow>
                    <Switch name="active" defaultChecked={entry.active} disabled={entry.certificateJournal} />
                    Активно
                  </TaskToggleRow>
                  {queues && (
                    <p className="text-sm text-muted-foreground">
                      Услуги отключённого направления скрыты из каталога.
                    </p>
                  )}
                </div>
              )}
              <DialogFooter>
                <SaveButton saving={saving} label={entry ? "Сохранить" : title} />
              </DialogFooter>
            </>
          )}
        </DictionaryForm>
      </DialogContent>
    </Dialog>
  );
}

async function readDirections(signal: AbortSignal) {
  const [directions, services, queues] = await Promise.all([
    listTaskDirections(signal),
    listTaskServices(signal),
    listTaskQueues(signal),
  ]);
  const counts = new Map<bigint, number>();
  for (const service of services) {
    counts.set(service.directionId, (counts.get(service.directionId) ?? 0) + 1);
  }
  return {
    queues,
    directions: directions.map((direction) => ({
      ...direction,
      reserve: queues.find((q) => q.code === direction.reviewQueueCode),
      count: counts.get(direction.id) ?? 0,
    })),
  };
}

function Directions({ creating, closeCreate }: Creation) {
  const [search, setSearch] = useState("");
  const [active, setActive] = useState<boolean>();
  const [version, setVersion] = useState(0);
  const [editing, setEditing] = useState<NamedEntry>();
  const refresh = () => setVersion((previous) => previous + 1);

  return (
    <div className={dictionaryListClass}>
      <div className="flex flex-wrap items-end gap-3">
        <DictionarySearch value={search} onChange={setSearch} />
        <ActivityFilter value={active} onChange={setActive} />
      </div>
      <DictionaryData key={version} load={readDirections}>
        {({ directions, queues }) => (
          <>
            {(editing || creating) && (
              <EditDialog
                entry={editing}
                label="Название направления"
                title={editing ? "Изменить направление" : "Создать направление"}
                queues={queues.filter(q => q.directionId === editing?.id)}
                save={(_, values, data) => {
                  const code = data.get("reserve")?.toString();
                  return editing
                    ? taskDirections.updateDirection(
                        {
                          ...values,
                          id: editing.id,
                          active: data.has("active"),
                          reviewQueueCode: code === (editing.reviewQueueCode ?? "") ? undefined : code,
                        },
                        taskCallOptions,
                      )
                    : taskDirections.createDirection(
                        { ...values, reviewQueueCode: code || undefined },
                        taskCallOptions,
                      );
                }}
                onClose={() => {
                  setEditing(undefined);
                  closeCreate();
                }}
                onSaved={() => {
                  setEditing(undefined);
                  closeCreate();
                  refresh();
                }}
              />
            )}
            <DictionaryTable
              headings={["Направление", "Услуг", "Резервная очередь", "Состояние", "Действия"]}
              empty={search || active !== undefined ? "Ничего не найдено." : "Направлений пока нет."}
              rows={directions
                .filter(
                  (v) =>
                    (active === undefined || v.active === active) &&
                    v.name.toLowerCase().includes(search.trim().toLowerCase()),
                )
                .map((direction) => ({
                  id: direction.id,
                  cells: [
                    <span className="font-semibold">{direction.name}</span>,
                    direction.count,
                    <div className="grid justify-items-start gap-1">
                      {direction.reviewQueueCode ? (
                        <>
                          {direction.reserve?.name ?? direction.reviewQueueCode}
                          {!direction.reserve?.active ? (
                            <Badge variant="outline">Недоступна</Badge>
                          ) : (
                            direction.active && (
                              <RecoverReviewTask
                                directionId={direction.id}
                                code={direction.reviewQueueCode}
                                name={direction.reserve.name}
                              />
                            )
                          )}
                        </>
                      ) : (
                        <span className="text-muted-foreground">Не назначена</span>
                      )}
                    </div>,
                    <Badge variant="secondary">{direction.active ? "Активно" : "Отключено"}</Badge>,
                    <div className="flex flex-wrap justify-end gap-2">
                      <Button asChild variant="outline" size="sm">
                        <Link to={`?tab=directions&access=${direction.id}`}>Управление доступом</Link>
                      </Button>
                      <Button
                        variant="outline"
                        size="icon-sm"
                        aria-label="Изменить направление"
                        title="Изменить"
                        onClick={() => setEditing(direction)}
                      >
                        <PencilIcon />
                      </Button>
                      <DeleteDictionaryEntry
                        name={direction.name}
                        remove={() => taskDirections.deleteDirection({ id: direction.id }, taskCallOptions)}
                        onDeleted={refresh}
                      />
                    </div>,
                  ],
                }))}
            />
          </>
        )}
      </DictionaryData>
    </div>
  );
}

function StatusColorField({ initialColor, disabled }: { initialColor: string; disabled: boolean }) {
  const [color, setColor] = useState(initialColor);

  return (
    <fieldset className="space-y-2" disabled={disabled}>
      <legend className="text-sm font-medium">Цвет статуса</legend>
      <div className="flex flex-wrap items-center gap-2">
        <input
          aria-label="Выбрать цвет"
          type="color"
          className="h-11 w-12 cursor-pointer rounded-md border border-input bg-background p-1"
          value={/^#[0-9a-f]{6}$/i.test(color) ? color : "#808080"}
          onChange={({ target }) => setColor(target.value.toUpperCase())}
        />
        <input
          aria-label="Код цвета"
          name="color"
          className="min-h-11 w-32 min-w-0 max-w-full rounded-md border border-input bg-background px-2 text-base"
          placeholder="#RRGGBB"
          pattern="#[0-9A-Fa-f]{6}"
          title="Цвет в формате #RRGGBB"
          value={color}
          onChange={({ target }) => setColor(target.value)}
        />
        <Button type="button" variant="outline" disabled={!color} onClick={() => setColor("")}>
          Сбросить цвет
        </Button>
      </div>
    </fieldset>
  );
}

function NamedDictionary({
  creating,
  closeCreate,
  label,
  addLabel,
  showTerminal,
  load,
  save,
  remove,
}: Creation & {
  label: string;
  addLabel: string;
  showTerminal?: boolean;
  load: (signal: AbortSignal, active?: boolean) => Promise<NamedEntry[]>;
  save: NamedEditor;
  remove: (id: bigint) => Promise<unknown>;
}) {
  const [version, setVersion] = useState(0);
  const [search, setSearch] = useState("");
  const [editor, setEditor] = useState<{ entry?: NamedEntry }>();
  const [active, setActive] = useState<boolean>();
  const loadEntries = useCallback((signal: AbortSignal) => load(signal, active), [load, active]);

  return (
    <div className={dictionaryListClass}>
      <div className="flex flex-wrap items-end gap-3">
        <DictionarySearch value={search} onChange={setSearch} />
        <ActivityFilter value={active} onChange={setActive} />
      </div>
      <DictionaryData key={`${version}:${active}`} load={loadEntries}>
        {(entries) => (
          <DictionaryTable
            headings={[label, "Состояние", "Действия"]}
            empty={
              search
                ? "Ничего не найдено."
                : active === undefined
                  ? showTerminal
                    ? "Статусов пока нет."
                    : "Приоритетов пока нет."
                  : "Нет записей с выбранным состоянием."
            }
            rows={entries
              .filter((v) => v.name.toLowerCase().includes(search.trim().toLowerCase()))
              .map((entry) => ({
                id: entry.id,
                cells: [
                  showTerminal ? (
                    <StatusBadge name={entry.name} color={entry.color} />
                  ) : (
                    <span className="font-semibold">{entry.name}</span>
                  ),
                  <Badge variant="secondary">{entry.active ? "Активно" : "Отключено"}</Badge>,
                  <div className="flex flex-wrap justify-end gap-2">
                    <Button
                      variant="outline"
                      size="icon-sm"
                      aria-label={`Изменить «${entry.name}»`}
                      title="Изменить"
                      onClick={() => setEditor({ entry })}
                    >
                      <PencilIcon />
                    </Button>
                    {!entry.certificateJournal && (
                      <DeleteDictionaryEntry
                        name={entry.name}
                        remove={() => remove(entry.id)}
                        onDeleted={() => setVersion((previous) => previous + 1)}
                      />
                    )}
                  </div>,
                ],
              }))}
          />
        )}
      </DictionaryData>
      {(creating || editor) && (
        <EditDialog
          key={editor?.entry?.id.toString() ?? "new"}
          entry={editor?.entry}
          label="Название"
          title={editor?.entry ? `Редактировать: ${editor?.entry.name}` : addLabel}
          showTerminal={showTerminal}
          save={save}
          onClose={() => {
            closeCreate();
            setEditor(undefined);
          }}
          onSaved={() => {
            closeCreate();
            setEditor((current) => (current === editor ? undefined : current));
            setVersion((previous) => previous + 1);
          }}
        />
      )}
    </div>
  );
}
