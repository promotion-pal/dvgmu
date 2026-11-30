import type { Queue } from "@fesmu/contract/tasks/entity/queue_pb";
import { PlusIcon } from "lucide-react";
import { useCallback, useState } from "react";
import { listTaskQueues, queueCatalog, taskCallOptions } from "@/features/tasks/api";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { Switch } from "@/shared/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/shared/ui/table";
import { ActivityFilter, DictionaryData, DictionaryForm, SaveButton, dictionaryCard } from "./dictionary-shared";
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
      <ActivityFilter value={active} onChange={setActive} />
      <DictionaryData key={`${revision}:${active}`} load={load}>
        {(queues) => queues.length ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Название</TableHead>
                <TableHead>Код</TableHead>
                <TableHead>Состояние</TableHead>
                <TableHead>Действия</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {queues.map((queue) => (
                <TableRow key={queue.code}>
                  <TableCell className="font-medium whitespace-normal">{queue.name}</TableCell>
                  <TableCell className="font-mono text-xs">{queue.code}</TableCell>
                  <TableCell><Badge variant={queue.active ? "secondary" : "outline"}>{queue.active ? "Активна" : "Неактивна"}</Badge></TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-2">
                      <Button variant="outline" size="sm" onClick={() => setDialog({ kind: "edit", queue })}>
                        Изменить
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => setDialog({ kind: "access", queue })}>
                        Доступ к просмотру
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
              <label className="flex items-center gap-2 text-sm font-medium">
                <Switch name="active" defaultChecked={queue.active} />
                Очередь активна
              </label>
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
