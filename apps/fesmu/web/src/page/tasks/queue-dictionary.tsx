import { TaskToggleRow } from "@/features/tasks/task-toggle-row";
import { Code, ConnectError } from "@connectrpc/connect";
import type { Queue } from "@fesmu/contract/tasks/entity/queue_pb";
import { PencilIcon, PlusIcon } from "lucide-react";
import { useCallback, useState, type FormEvent } from "react";
import { listTaskQueues, queueCatalog, queueClient, taskCallOptions } from "@/features/tasks/api";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { Switch } from "@/shared/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/shared/ui/table";
import { ActivityFilter, DictionaryData, DictionaryForm, SaveButton, dictionaryCard, selectClass } from "./dictionary-shared";
import { QueueViewAccess } from "./queue-view-access";

type QueueDialog = { kind: "edit"; queue?: Queue } | { kind: "access"; queue: Queue };

export function QueueDictionary() {
  const [dialog, setDialog] = useState<QueueDialog>();
  const [revision, setRevision] = useState(0);
  const [active, setActive] = useState<boolean>();
  const load = useCallback((signal: AbortSignal) => listTaskQueues(signal, active), [active]);

  return (
    <div className={`${dictionaryCard} space-y-4`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">Очереди</h2>
        <Button onClick={() => setDialog({ kind: "edit" })}>
          <PlusIcon /> Создать очередь
        </Button>
      </div>
      <section aria-labelledby="review-queue-heading" className="space-y-3 rounded-lg border p-3">
        <div className="space-y-1">
          <h3 id="review-queue-heading" className="text-sm font-semibold">Очередь разбора</h3>
          <p className="text-sm text-muted-foreground">
            Сюда попадают новые заявки, для которых не удалось выбрать рабочую очередь по маршруту услуги.
          </p>
        </div>
        <DictionaryData key={revision} load={loadReviewQueue}>
          {({ queueCode, queues }) => <ReviewQueueForm queueCode={queueCode} queues={queues} />}
        </DictionaryData>
      </section>
      <ActivityFilter value={active} onChange={setActive} />
      <DictionaryData key={`${revision}:${active}`} load={load}>
        {(queues) => queues.length ? (
          <Table aria-label="Очереди" className="tasks-dictionary-table">
            <TableHeader>
              <TableRow>
                <TableHead>Название</TableHead>
                <TableHead>Код</TableHead>
                <TableHead>Состояние</TableHead>
                <TableHead className="text-right">Действия</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {queues.map((queue) => (
                <TableRow key={queue.code}>
                  <TableCell data-label="Название" className="font-semibold">{queue.name}</TableCell>
                  <TableCell data-label="Код" className="font-mono">{queue.code}</TableCell>
                  <TableCell data-label="Состояние"><Badge variant={queue.active ? "secondary" : "outline"}>{queue.active ? "Активна" : "Неактивна"}</Badge></TableCell>
                  <TableCell data-label="Действия">
                    <div className="flex flex-wrap justify-end gap-2">
                      <Button variant="outline" size="sm" onClick={() => setDialog({ kind: "access", queue })}>
                        Доступ к просмотру
                      </Button>
                      <Button variant="outline" size="icon-sm" aria-label="Изменить очередь"
                        title="Изменить" onClick={() => setDialog({ kind: "edit", queue })}>
                        <PencilIcon />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : <p className="text-sm text-muted-foreground">{active === undefined ? "Очередей пока нет." : "Нет очередей с выбранным состоянием."}</p>}
      </DictionaryData>

      <Dialog open={dialog !== undefined} onOpenChange={(open) => { if (!open) setDialog(undefined); }}>
        {dialog?.kind === "edit" && (
          <EditQueue queue={dialog.queue} onSaved={() => {
            setRevision((value) => value + 1);
            setDialog((current) => current === dialog ? undefined : current);
          }} />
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

async function loadReviewQueue(signal: AbortSignal) {
  const [{ queueCode }, queues] = await Promise.all([
    queueClient.getReviewQueue({}, { ...taskCallOptions, signal }),
    listTaskQueues(signal),
  ]);
  return { queueCode, queues };
}

function ReviewQueueForm({ queueCode, queues }: { queueCode?: string; queues: Queue[] }) {
  const [saved, setSaved] = useState(queueCode ?? "");
  const [selected, setSelected] = useState(saved);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean }>();
  const activeQueues = queues.filter((queue) => queue.active);
  const unavailableQueue = saved && !activeQueues.some(({ code }) => code === saved);
  const savedQueueName = queues.find(({ code }) => code === saved)?.name ?? saved;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || selected === saved) return;
    setSaving(true);
    setMessage(undefined);
    try {
      const { queueCode } = await queueClient.updateReviewQueue(
        { queueCode: selected || undefined },
        taskCallOptions,
      );
      setSaved(queueCode ?? "");
      setSelected(queueCode ?? "");
      setMessage({ text: queueCode ? "Очередь разбора сохранена." : "Настройка очереди разбора сброшена." });
    } catch (error) {
      const { code } = ConnectError.from(error);
      setMessage({
        text: code === Code.FailedPrecondition || code === Code.NotFound
          ? "Выбранная очередь недоступна. Обновите страницу и выберите активную очередь."
          : "Не удалось сохранить очередь разбора. Попробуйте ещё раз.",
        error: true,
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="space-y-2" onSubmit={submit}>
      <fieldset className="flex min-w-0 flex-wrap items-end gap-3" disabled={saving}>
        <label className="grid min-w-0 w-full max-w-sm gap-1.5 text-sm font-medium">
          Очередь для разбора
          <select
            className={selectClass}
            value={selected}
            onChange={({ target }) => {
              setSelected(target.value);
              setMessage(undefined);
            }}
          >
            <option value="">Не выбрана</option>
            {unavailableQueue && <option value={saved} disabled>{savedQueueName} (недоступна)</option>}
            {activeQueues.map(({ code, name }) => <option key={code} value={code}>{name}</option>)}
          </select>
        </label>
        <SaveButton label="Сохранить" saving={saving} disabled={selected === saved} />
      </fieldset>
      {message && (
        <p role={message.error ? "alert" : "status"} className={message.error ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>
          {message.text}
        </p>
      )}
    </form>
  );
}

function EditQueue({ queue, onSaved }: { queue?: Queue; onSaved: () => void }) {
  return (
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{queue ? "Изменить очередь" : "Создать очередь"}</DialogTitle>
        <DialogDescription>
          {queue ? `Код очереди · ${queue.code}` : "Код очереди используется в маршрутах услуг."}
        </DialogDescription>
      </DialogHeader>
      <DictionaryForm
        onSave={({ code, name }, fields) => queue
          ? queueCatalog.updateQueue({ code: queue.code, name, active: fields.has("active") }, taskCallOptions)
          : queueCatalog.createQueue({ code, name }, taskCallOptions)}
        onSaved={onSaved}
      >
        {(saving) => (
          <>
            <label className="grid gap-1.5 text-sm font-medium">
              Название
              <Input name="name" defaultValue={queue?.name} maxLength={150} required />
            </label>
            {queue ? (
              <TaskToggleRow className="font-medium">
                <Switch name="active" defaultChecked={queue.active} />
                Очередь активна
              </TaskToggleRow>
            ) : (
              <label className="grid gap-1.5 text-sm font-medium">
                Код
                <Input
                  name="code"
                  maxLength={64}
                  pattern="[a-z0-9][a-z0-9_\-]{0,63}"
                  title="Строчные латинские буквы, цифры, дефис или подчёркивание"
                  required
                />
              </label>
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
