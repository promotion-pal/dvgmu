import { PencilIcon, PlusIcon } from "lucide-react";
import { Tabs } from "radix-ui";
import { useCallback, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  listTaskDirections,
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
  DictionaryFields,
  DictionaryForm,
  DictionaryHeading,
  SaveButton,
  dictionaryCard,
  dictionaryPage,
  selectClass,
  type DictionaryValues,
} from "./dictionary-shared";
import { StatusBadge } from "./status-badge";
import { DirectionAccess } from "./direction-access";
import "./dictionaries.css";
import { DocumentTemplates } from "./document-templates";
import { QueueDictionary } from "./queue-dictionary";

const tabs = [
  { value: "services", label: "Услуги" },
  { value: "templates", label: "Шаблоны документов" },
  { value: "directions", label: "Направления" },
  { value: "statuses", label: "Статусы" },
  { value: "priorities", label: "Приоритеты" },
  { value: "queues", label: "Очереди" },
];

export default function TaskDictionaries() {
  const [params, setParams] = useSearchParams();
  const selected = params.get("tab");
  const tab = tabs.find(({ value }) => value === selected)?.value ?? "services";

  return (
    <div className={dictionaryPage}>
      <DictionaryHeading
        title="Справочники"
        description={tab === "templates" ? "Создание и проверка шаблонов документов" : "Настройки сервиса заявок"}
        action={tab === "services" && (
          <Button asChild>
            <Link to={ROUTE.TASK_SERVICE_NEW}>
              <PlusIcon />
              Создать услугу
            </Link>
          </Button>
        )}
      />
      <Tabs.Root
        value={tab}
        onValueChange={(value) =>
          setParams(value === "services" ? {} : { tab: value }, { replace: true })
        }
      >
        <Tabs.List aria-label="Справочники" className="mb-4 flex flex-wrap gap-2">
          {tabs.map(({ value, label }) => (
            <Tabs.Trigger
              key={value}
              value={value}
              className="rounded-lg border bg-card px-3 py-2 text-sm font-medium hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring data-[state=active]:border-primary data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"
            >
              {label}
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
          <Directions />
        </Tabs.Content>
        <Tabs.Content value="statuses" className="outline-none">
          <NamedDictionary
            label="Статус"
            addLabel="Добавить статус"
            showTerminal
            load={listTaskStatuses}
            remove={(id) => taskStatuses.deleteStatus({ id }, taskCallOptions)}
            save={(entry, values, fields) => {
              const input = { ...values, terminal: fields.has("terminal"), color: String(fields.get("color") ?? "") };
              return entry
                ? taskStatuses.updateStatus({ ...input, id: entry.id, active: fields.has("active") }, taskCallOptions)
                : taskStatuses.createStatus(input, taskCallOptions);
            }}
          />
        </Tabs.Content>
        <Tabs.Content value="priorities" className="outline-none">
          <NamedDictionary
            label="Приоритет"
            addLabel="Добавить приоритет"
            load={listTaskPriorities}
            remove={(id) => taskPriorities.deletePriority({ id }, taskCallOptions)}
            save={(entry, values, fields) =>
              entry
                ? taskPriorities.updatePriority({ ...values, id: entry.id, active: fields.has("active") }, taskCallOptions)
                : taskPriorities.createPriority(values, taskCallOptions)
            }
          />
        </Tabs.Content>
        <Tabs.Content value="queues" className="outline-none">
          <QueueDictionary />
        </Tabs.Content>
      </Tabs.Root>
    </div>
  );
}

type Row = { id: bigint; cells: ReactNode[] };

function DictionaryTable({
  headings,
  rows,
  empty,
}: {
  headings: string[];
  rows: Row[];
  empty: string;
}) {
  if (rows.length === 0) {
    return <p className={`${dictionaryCard} text-sm text-muted-foreground`}>{empty}</p>;
  }

  return (
    <div className="overflow-hidden rounded-xl border bg-card shadow-xs">
      <Table className="tasks-dictionary-table">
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
    </div>
  );
}

async function readServices(signal: AbortSignal, directionId?: bigint) {
  const services = await listTaskServices(signal, directionId);

  const queues = new Map<bigint, string[]>();
  for (let start = 0; start < services.length; start += 12) {
    await Promise.all(
      services.slice(start, start + 12).map(async ({ id }) => {
        const { rules } = await taskServiceRoutes.getServiceRoutes(
          { serviceId: id },
          { ...taskCallOptions, signal },
        );
        queues.set(id, [
          ...new Set(rules.filter((rule) => rule.active !== false).map((rule) => rule.queueId)),
        ]);
      }),
    );
  }

  return services.map((service) => ({
    ...service,
    queues: queues.get(service.id)?.join(", ") || "Без активного маршрута",
  }));
}

function Services() {
  return (
    <DictionaryData load={listTaskDirections}>
      {(directions) => <ServiceList directions={directions} />}
    </DictionaryData>
  );
}

function ServiceList({ directions }: { directions: { id: bigint; name: string }[] }) {
  const [directionId, setDirectionId] = useState("");
  const [version, setVersion] = useState(0);
  const load = useCallback(
    (signal: AbortSignal) => readServices(signal, directionId ? BigInt(directionId) : undefined),
    [directionId],
  );
  const names = new Map(directions.map(({ id, name }) => [id, name]));

  return (
    <div className="grid gap-3">
      <label className="grid w-full max-w-xs gap-1.5 text-sm font-medium">
        Направление
        <select className={selectClass} value={directionId} onChange={({ target }) => setDirectionId(target.value)}>
          <option value="">Все направления</option>
          {directions.map(({ id, name }) => <option key={String(id)} value={String(id)}>{name}</option>)}
        </select>
      </label>
      <DictionaryData key={`${directionId}:${version}`} load={load}>
        {(services) => (
          <DictionaryTable
            headings={["Услуга", "Направление", "Очереди", "Состояние", "Действия"]}
            empty={directionId ? "В этом направлении пока нет услуг." : "Услуг пока нет."}
            rows={services.map((service) => ({
              id: service.id,
              cells: [
                <span className="font-semibold">{service.name}</span>,
                names.get(service.directionId) ?? "—",
                service.queues,
                <Badge
                  variant="secondary"
                  className={
                    service.active
                      ? "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300"
                      : undefined
                  }
                >
                  {service.active ? "Активна" : "Отключена"}
                </Badge>,
                <div className="flex justify-end gap-2">
                  <Button asChild variant="outline" size="icon-sm">
                    <Link aria-label="Изменить услугу" title="Изменить"
                      to={ROUTE.TASK_SERVICE_EDIT.replace(":serviceId", String(service.id))}>
                      <PencilIcon />
                    </Link>
                  </Button>
                  <DeleteDictionaryEntry
                    name={service.name}
                    description="Вместе с услугой будут удалены её форма, настройки и маршруты."
                    remove={() => taskCatalog.deleteService({ id: service.id }, taskCallOptions)}
                    onDeleted={() => setVersion((previous) => previous + 1)}
                  />
                </div>,
              ],
            }))}
          />
        )}
      </DictionaryData>
    </div>
  );
}

type NamedEntry = DictionaryValues & { id: bigint; terminal?: boolean; color?: string; active?: boolean };
type NamedEditor = (
  entry: NamedEntry | undefined,
  values: DictionaryValues,
  data: FormData,
) => Promise<unknown>;

function EditDialog({
  entry,
  label,
  title,
  showTerminal,
  showDirectionHint,
  save,
  onClose,
  onSaved,
}: {
  entry?: NamedEntry;
  label: string;
  title: string;
  showTerminal?: boolean;
  showDirectionHint?: boolean;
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
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <DictionaryForm onSave={(values, data) => save(entry, values, data)} onSaved={onSaved}>
          {(saving) => (
            <>
              <DictionaryFields entry={entry} label={label} />
              {showTerminal && (
                <label className="flex w-fit items-center gap-2 text-sm">
                  <input type="checkbox" name="terminal" defaultChecked={entry?.terminal} />
                  Конечный статус
                </label>
              )}
              {showTerminal && <StatusColorField initialColor={entry?.color ?? ""} disabled={saving} />}
              {entry && (
                <div className="grid gap-1">
                  <label className="flex w-fit items-center gap-2 text-sm">
                    <Switch name="active" defaultChecked={entry?.active} />
                    Активно
                  </label>
                  {showDirectionHint && (
                    <p className="text-sm text-muted-foreground">
                      Услуги отключённого направления скрыты из каталога.
                    </p>
                  )}
                </div>
              )}
              <DialogFooter>
                <SaveButton saving={saving} />
              </DialogFooter>
            </>
          )}
        </DictionaryForm>
      </DialogContent>
    </Dialog>
  );
}

async function readDirections(signal: AbortSignal) {
  const [directions, services] = await Promise.all([
    listTaskDirections(signal),
    listTaskServices(signal),
  ]);
  const counts = new Map<bigint, number>();
  for (const service of services) {
    counts.set(service.directionId, (counts.get(service.directionId) ?? 0) + 1);
  }
  return directions.map((direction) => ({ ...direction, count: counts.get(direction.id) ?? 0 }));
}

function Directions() {
  const [version, setVersion] = useState(0);
  const [editing, setEditing] = useState<NamedEntry>();
  const [access, setAccess] = useState<NamedEntry>();
  const refresh = () => setVersion((previous) => previous + 1);

  return (
    <div className="grid gap-4">
      <DictionaryForm
        className={dictionaryCard}
        onSave={(values) => taskDirections.createDirection(values, taskCallOptions)}
        onSaved={refresh}
      >
        {(saving) => (
          <>
            <DictionaryFields label="Название нового направления" />
            <div>
              <SaveButton saving={saving} label="Добавить направление" />
            </div>
          </>
        )}
      </DictionaryForm>
      <DictionaryData key={version} load={readDirections}>
        {(directions) => (
          <DictionaryTable
            headings={["Направление", "Услуг", "Состояние", "Действия"]}
            empty="Направлений пока нет."
            rows={directions.map((direction) => ({
              id: direction.id,
              cells: [
                <span className="font-semibold">{direction.name}</span>,
                direction.count,
                <Badge variant="secondary">
                  {direction.active ? "Активно" : "Отключено"}
                </Badge>,
                <div className="flex flex-wrap justify-end gap-2">
                  <Button variant="outline" size="sm" onClick={() => setAccess(direction)}>
                    Доступы направления
                  </Button>
                  <Button variant="outline" size="icon-sm" aria-label="Изменить направление"
                    title="Изменить" onClick={() => setEditing(direction)}>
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
        )}
      </DictionaryData>
      <Dialog open={access !== undefined} onOpenChange={(open) => { if (!open) setAccess(undefined); }}>
        {access && (
          <DialogContent className="sm:max-w-2xl" aria-describedby={undefined}>
            <DialogHeader className="pr-9">
              <DialogTitle className="wrap-anywhere font-normal">
                Доступы направления <strong className="font-bold">{access.name}</strong>
              </DialogTitle>
            </DialogHeader>
            <DirectionAccess key={String(access.id)} directionId={access.id} />
          </DialogContent>
        )}
      </Dialog>
      {editing && (
        <EditDialog
          key={String(editing.id)}
          entry={editing}
          label="Название направления"
          title="Редактировать направление"
          showDirectionHint
          save={(_, values, data) =>
            taskDirections.updateDirection(
              { ...values, id: editing.id, active: data.has("active") },
              taskCallOptions,
            )
          }
          onClose={() => setEditing(undefined)}
          onSaved={() => {
            setEditing((current) => (current === editing ? undefined : current));
            refresh();
          }}
        />
      )}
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
          className="h-9 w-12 cursor-pointer rounded-md border bg-background p-1"
          value={/^#[0-9a-f]{6}$/i.test(color) ? color : "#808080"}
          onChange={({ target }) => setColor(target.value.toUpperCase())}
        />
        <input
          aria-label="Код цвета"
          name="color"
          className="h-9 w-32 rounded-md border bg-background px-2 text-sm"
          placeholder="#RRGGBB"
          pattern="#[0-9A-Fa-f]{6}"
          title="Цвет в формате #RRGGBB"
          value={color}
          onChange={({ target }) => setColor(target.value)}
        />
        <Button type="button" variant="outline" size="sm" disabled={!color} onClick={() => setColor("")}>
          Сбросить цвет
        </Button>
      </div>
    </fieldset>
  );
}

function NamedDictionary({
  label,
  addLabel,
  showTerminal,
  load,
  save,
  remove,
}: {
  label: string;
  addLabel: string;
  showTerminal?: boolean;
  load: (signal: AbortSignal, active?: boolean) => Promise<NamedEntry[]>;
  save: NamedEditor;
  remove: (id: bigint) => Promise<unknown>;
}) {
  const [version, setVersion] = useState(0);
  const [editor, setEditor] = useState<{ entry?: NamedEntry }>();
  const [active, setActive] = useState<boolean>();
  const loadEntries = useCallback((signal: AbortSignal) => load(signal, active), [load, active]);

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <ActivityFilter value={active} onChange={setActive} />
        <Button variant="outline" onClick={() => setEditor({})}>
          <PlusIcon />
          {addLabel}
        </Button>
      </div>
      <DictionaryData key={`${version}:${active}`} load={loadEntries}>
        {(entries) => (
          <DictionaryTable
            headings={[label, "Состояние", "Действия"]}
            empty={active === undefined
              ? (showTerminal ? "Статусов пока нет." : "Приоритетов пока нет.")
              : "Нет записей с выбранным состоянием."}
            rows={entries.map((entry) => ({
              id: entry.id,
              cells: [
                showTerminal ? <StatusBadge name={entry.name} color={entry.color} /> : <span className="font-semibold">{entry.name}</span>,
                <Badge variant="secondary">{entry.active ? "Активно" : "Отключено"}</Badge>,
                <div className="flex justify-end gap-2">
                  <Button variant="outline" size="icon-sm" aria-label={`Изменить «${entry.name}»`}
                    title="Изменить" onClick={() => setEditor({ entry })}>
                    <PencilIcon />
                  </Button>
                  <DeleteDictionaryEntry
                    name={entry.name}
                    remove={() => remove(entry.id)}
                    onDeleted={() => setVersion((previous) => previous + 1)}
                  />
                </div>,
              ],
            }))}
          />
        )}
      </DictionaryData>
      {editor && (
        <EditDialog
          key={editor.entry?.id.toString() ?? "new"}
          entry={editor.entry}
          label="Название"
          title={editor.entry ? `Редактировать: ${editor.entry.name}` : addLabel}
          showTerminal={showTerminal}
          save={save}
          onClose={() => setEditor(undefined)}
          onSaved={() => {
            setEditor((current) => (current === editor ? undefined : current));
            setVersion((previous) => previous + 1);
          }}
        />
      )}
    </div>
  );
}
