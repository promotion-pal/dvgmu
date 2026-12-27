import { TaskToggleRow } from "@/features/tasks/task-toggle-row";
import { Code, ConnectError } from "@connectrpc/connect";
import type { Queue } from "@fesmu/contract/tasks/entity/queue_pb";
import { InboxIcon, PencilIcon, PlusIcon } from "lucide-react";
import { useCallback, useState, type FormEvent } from "react";
import { listTaskQueues, queueCatalog, queueClient, taskCallOptions } from "@/features/tasks/api";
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
  ActivityFilter,
  DictionaryData,
  DictionaryForm,
  SaveButton,
  dictionaryCard,
  selectClass,
} from "./dictionary-shared";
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
      <section aria-labelledby="review-queue-heading" className="min-w-0 space-y-3 rounded-xl bg-muted/60 p-4">
        <DictionaryData key={revision} load={loadReviewQueue}>
          {({ queueCode, queues }) => <ReviewQueueForm queueCode={queueCode} queues={queues} />}
        </DictionaryData>
      </section>
      <ActivityFilter value={active} onChange={setActive} />
      <DictionaryData key={`${revision}:${active}`} load={load}>
        {(queues) =>
          queues.length ? (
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
                    <TableCell data-label="Название" className="font-semibold">
                      {queue.name}
                    </TableCell>
                    <TableCell data-label="Код" className="font-mono">
                      {queue.code}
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
            <p className="text-sm text-muted-foreground">
              {active === undefined ? "Очередей пока нет." : "Нет очередей с выбранным состоянием."}
            </p>
          )
        }
      </DictionaryData>

      <Dialog
        open={dialog !== undefined}
        onOpenChange={(open) => {
          if (!open) setDialog(undefined);
        }}
      >
        {dialog?.kind === "edit" && (
          <EditQueue
            queue={dialog.queue}
            onSaved={() => {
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

async function loadReviewQueue(signal: AbortSignal) {
  const [{ queueCode }, queues] = await Promise.all([
    queueClient.getReviewQueue({}, { ...taskCallOptions, signal }),
    listTaskQueues(signal),
  ]);
  return { queueCode, queues };
}

function ReviewQueueForm({ queueCode, queues }: { queueCode?: string; queues: Queue[] }) {
  const [saved, setSaved] = useState(queueCode ?? "");
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState(saved);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const activeQueues = queues.filter((queue) => queue.active);
  const current = queues.find((queue) => queue.code === saved);
  const candidate = activeQueues.find((queue) => queue.code === selected);
  const canChange = !!saved || activeQueues.length > 0;
  const removing = !!saved && !selected;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || selected === saved || (!candidate && !removing)) return;
    setSaving(true);
    setError("");
    try {
      const result = await queueClient.updateReviewQueue({ queueCode: selected || undefined }, taskCallOptions);
      setSaved(result.queueCode ?? "");
      setOpen(false);
    } catch (cause) {
      const { code } = ConnectError.from(cause);
      setError(
        code === Code.FailedPrecondition || code === Code.NotFound
          ? "Эта очередь недоступна. Обновите страницу и выберите активную очередь."
          : "Не удалось изменить резервную очередь. Попробуйте ещё раз.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-1 basis-80 items-start gap-3">
          <InboxIcon aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-primary" />
          <div className="grid min-w-0 gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 id="review-queue-heading" className="font-semibold">
                Резервная очередь портала
              </h3>
              {!current?.active && <Badge variant="outline">{saved ? "Недоступна" : "Не назначена"}</Badge>}
            </div>
            {saved && <p className="font-medium wrap-anywhere">{current?.name ?? saved}</p>}
            <p className="max-w-prose text-sm text-muted-foreground">
              {current?.active
                ? "Сюда поступят заявки на ручной разбор, если основная очередь услуги недоступна."
                : "Если основная очередь услуги недоступна, отправить заявку не получится."}
            </p>
            {!canChange && <p className="text-sm">Сначала создайте или включите хотя бы одну очередь.</p>}
          </div>
        </div>
        {canChange && (
          <Dialog
            open={open}
            onOpenChange={(value) => {
              if (saving) return;
              setSelected(saved);
              setError("");
              setOpen(value);
            }}
          >
            <DialogTrigger asChild>
              <Button type="button" variant="outline" className="max-w-full">
                {saved ? "Изменить резервную очередь" : "Выбрать резервную очередь"}
              </Button>
            </DialogTrigger>
            <DialogContent className="max-h-[90dvh] overflow-y-auto">
              <DialogHeader>
                <DialogTitle>Куда направлять заявки на ручной разбор?</DialogTitle>
                <DialogDescription>
                  Это общая настройка для всего портала. Выберите очередь сотрудников, которые могут распределять
                  заявки разных служб.
                </DialogDescription>
              </DialogHeader>
              <form onSubmit={submit} className="grid min-w-0 gap-4">
                <label className="grid min-w-0 gap-2 text-sm font-medium">
                  Резервная очередь
                  <select
                    className={selectClass}
                    value={selected}
                    disabled={saving}
                    onChange={(event) => {
                      setSelected(event.target.value);
                      setError("");
                    }}
                  >
                    {!saved && (
                      <option value="" disabled>
                        Выберите очередь
                      </option>
                    )}
                    {saved && !current?.active && (
                      <option value={saved} disabled>
                        {current?.name ?? saved} (недоступна)
                      </option>
                    )}
                    {activeQueues.map((q) => (
                      <option key={q.code} value={q.code}>
                        {q.name}
                      </option>
                    ))}
                    {saved && <option value="">Отключить резервную очередь</option>}
                  </select>
                </label>
                <div className="grid gap-2 rounded-xl bg-muted/60 p-3 text-sm wrap-anywhere" aria-live="polite">
                  {removing ? (
                    <p>Если основная очередь недоступна, пользователи не смогут отправить заявку.</p>
                  ) : (
                    <p>
                      {candidate ? (
                        <>Если основная очередь недоступна, новые заявки поступят в «{candidate.name}».</>
                      ) : (
                        "Резервная очередь примет новые заявки, если основная очередь услуги недоступна."
                      )}
                    </p>
                  )}
                  <p className="text-muted-foreground">
                    Конфиденциальные заявки и заявки с обязательным маршрутом сюда не поступают. Уже поданные
                    заявки останутся на месте.
                  </p>
                </div>
                {error && (
                  <p role="alert" className="text-sm text-destructive">
                    {error}
                  </p>
                )}
                <DialogFooter>
                  <Button type="button" variant="ghost" disabled={saving} onClick={() => setOpen(false)}>
                    Отмена
                  </Button>
                  <SaveButton
                    label={removing ? "Отключить резервную очередь" : "Назначить резервной"}
                    saving={saving}
                    disabled={saving || selected === saved}
                  />
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        )}
      </div>
      {current?.active && <RecoverReviewTask key={saved} code={saved} name={current.name} />}
    </>
  );
}

function RecoverReviewTask({ code, name }: { code: string; name: string }) {
  const [number, setNumber] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !number.trim()) return;
    setBusy(true);
    setMessage("");
    try {
      await queueClient.recoverReviewTask({ number: number.trim(), expectedQueueCode: code }, taskCallOptions);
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
    <details className="text-sm">
      <summary className="cursor-pointer font-medium">Передать заявку без очереди на разбор</summary>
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
    </details>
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
        onSave={({ code, name }, fields) =>
          queue
            ? queueCatalog.updateQueue({ code: queue.code, name, active: fields.has("active") }, taskCallOptions)
            : queueCatalog.createQueue({ code, name }, taskCallOptions)
        }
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
