import { TaskToggleRow } from "@/features/tasks/task-toggle-row";
import { Code, ConnectError } from "@connectrpc/connect";
import type { Queue } from "@fesmu/contract/tasks/entity/queue_pb";
import { PencilIcon } from "lucide-react";
import { useCallback, useState, type FormEvent } from "react";
import { listTaskDirections, listTaskQueues, queueCatalog, queueClient, taskCallOptions } from "@/features/tasks/api";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { Switch } from "@/shared/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/shared/ui/table";
import {
  selectClass,
  ActivityFilter,
  DictionaryData,
  DictionaryForm,
  SaveButton,
  DictionaryFields,
  DictionarySearch,
  DictionaryEmpty,
  dictionaryListClass,
  dictionaryDialog,
  type Creation,
} from "./dictionary-shared";
import { QueueViewAccess } from "./queue-view-access";

type QueueDialog = { kind: "edit"; queue?: Queue } | { kind: "access"; queue: Queue };

export function QueueDictionary({ creating, closeCreate }: Creation) {
  const [search, setSearch] = useState("");
  const [dialog, setDialog] = useState<QueueDialog>();
  const [revision, setRevision] = useState(0);
  const [active, setActive] = useState<boolean>();
  const load = useCallback(async (signal: AbortSignal) => {
    const [items,directions] = await Promise.all([listTaskQueues(signal,active),listTaskDirections(signal)]);
    return {items,directions};
  }, [active]);

  return (
    <div className={dictionaryListClass}>
      <div className="flex flex-wrap items-end gap-3">
        <DictionarySearch value={search} onChange={setSearch} />
        <ActivityFilter value={active} onChange={setActive} />
      </div>
      <DictionaryData key={`${revision}:${active}`} load={load}>
        {({items,directions}) => {
          const queues = items.filter((q) => q.name.toLowerCase().includes(search.trim().toLowerCase()));
          return queues.length ? (
            <Table aria-label="Очереди" className="tasks-dictionary-table">
              <TableHeader>
                <TableRow>
                  <TableHead>Название</TableHead>
                  <TableHead>Направление</TableHead>
                  <TableHead>Состояние</TableHead>
                  <TableHead className="text-right">Действия</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {queues.map((queue) => (
                  <TableRow key={queue.code}>
                    <TableCell data-label="Название" className="font-semibold">
                      {queue.name}
                    </TableCell>
                    <TableCell data-label="Направление">
                      {directions.find(d => d.id === queue.directionId)?.name ?? "Выберите направление"}
                    </TableCell>
                    <TableCell data-label="Состояние">
                      <Badge variant={queue.active ? "secondary" : "outline"}>
                        {queue.active ? "Активна" : "Неактивна"}
                      </Badge>
                    </TableCell>
                    <TableCell data-label="Действия">
                      <div className="flex flex-wrap justify-end gap-2">
                        <Button variant="outline" size="sm" onClick={() => setDialog({ kind: "access", queue })}>
                          Доступ к просмотру
                        </Button>
                        <Button
                          variant="outline"
                          size="icon-sm"
                          aria-label="Изменить очередь"
                          title="Изменить"
                          onClick={() => setDialog({ kind: "edit", queue })}
                        >
                          <PencilIcon />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : (
            <DictionaryEmpty>
              {search
                ? "Ничего не найдено."
                : active === undefined
                  ? "Очередей пока нет."
                  : "Нет очередей с выбранным состоянием."}
            </DictionaryEmpty>
          );
        }}
      </DictionaryData>

      <Dialog
        open={creating || dialog !== undefined}
        onOpenChange={(open) => {
          if (!open) {
            setDialog(undefined);
            closeCreate();
          }
        }}
      >
        {(creating || dialog?.kind === "edit") && (
          <EditQueue
            queue={dialog?.queue}
            onSaved={() => {
              closeCreate();
              setRevision((value) => value + 1);
              setDialog((current) => (current === dialog ? undefined : current));
            }}
          />
        )}
        {dialog?.kind === "access" && (
          <DialogContent className="max-h-[90dvh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Доступ к просмотру</DialogTitle>
              <DialogDescription>{dialog.queue.name}</DialogDescription>
            </DialogHeader>
            <QueueViewAccess queueCode={dialog.queue.code} />
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
}

export function RecoverReviewTask({
  code,
  name,
  directionId,
}: {
  code: string;
  name: string;
  directionId: bigint;
}) {
  const [number, setNumber] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !number.trim()) return;
    setBusy(true);
    setMessage("");
    try {
      await queueClient.recoverReviewTask(
        { number: number.trim(), directionId, expectedQueueCode: code },
        taskCallOptions,
      );
      setMessage("Заявка " + number.trim() + " передана в очередь «" + name + "».");
      setNumber("");
    } catch (error) {
      setMessage(
        ConnectError.from(error).code === Code.FailedPrecondition
          ? "Очередь разбора изменилась или отключена. Обновите страницу."
          : "Проверьте номер заявки, её состояние и свои права на распределение.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">
          Передать заявку без очереди
        </Button>
      </DialogTrigger>
      <DialogContent className={dictionaryDialog} aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>Передать заявку без очереди на разбор</DialogTitle>
        </DialogHeader>
        <p className="my-2 text-muted-foreground">
          Только для открытых неконфиденциальных заявок без очереди и исполнителя. Нужны права на распределение в
          направлении и просмотр очереди «{name}».
        </p>
        <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
          <label className="grid gap-1">
            Номер заявки
            <Input
              disabled={busy}
              required
              value={number}
              placeholder="REQ-…"
              onChange={(event) => {
                setNumber(event.target.value);
                setMessage("");
              }}
            />
          </label>
          <SaveButton label="Передать на разбор" saving={busy} disabled={busy || !number.trim()} />
        </form>
        {message && (
          <p className="mt-2 wrap-anywhere" role="status">
            {message}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}

function EditQueue({ queue, onSaved }: { queue?: Queue; onSaved: () => void }) {
  return (
    <DialogContent className={dictionaryDialog} aria-describedby={undefined}>
      <DialogHeader>
        <DialogTitle>{queue ? "Изменить очередь" : "Создать очередь"}</DialogTitle>
      </DialogHeader>
      <DictionaryForm
        onSave={({ code, name }, fields) =>
          queue
            ? queueCatalog.updateQueue({
                code: queue.code,
                name,
                directionId: queue.directionId ? undefined : BigInt(String(fields.get("direction"))),
                active: fields.has("active"),
              }, taskCallOptions)
            : queueCatalog.createQueue({ code, name, directionId: BigInt(String(fields.get("direction"))) }, taskCallOptions)
        }
        onSaved={onSaved}
      >
        {(saving) => (
          <>
            <DictionaryFields entry={queue} label="Название очереди" prefix="queue-">
              <DictionaryData load={listTaskDirections}>
                {(directions) => (
                  <label className="grid min-w-0 gap-1.5 text-sm font-medium">
                    Направление
                    <select name="direction" required className={selectClass} disabled={!!queue?.directionId}
                      defaultValue={queue?.directionId ? String(queue.directionId) : ""}>
                      <option value="" disabled>Выберите направление</option>
                      {directions.filter(d => d.active || d.id === queue?.directionId).map(d =>
                        <option key={String(d.id)} value={String(d.id)}>{d.name}</option>)}
                    </select>
                    <span className="font-normal text-muted-foreground">
                      {!queue?.directionId && !directions.some(d => d.active)
                        ? "Сначала создайте или включите направление в справочнике «Направления»."
                        : "После назначения изменить направление очереди нельзя."}
                    </span>
                  </label>
                )}
              </DictionaryData>
            </DictionaryFields>
            {queue && (
              <TaskToggleRow>
                <Switch name="active" defaultChecked={queue.active} />
                Очередь активна
              </TaskToggleRow>
            )}
            <DialogFooter>
              <SaveButton saving={saving} label={queue ? "Сохранить" : "Создать очередь"} />
            </DialogFooter>
          </>
        )}
      </DictionaryForm>
    </DialogContent>
  );
}
