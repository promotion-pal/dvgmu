import { useRef, useState } from "react";
import { Code, ConnectError } from "@connectrpc/connect";
import type { TaskWorkspaceRow } from "@fesmu/contract/tasks/service/task_service_pb";
import { toast } from "sonner";
import { taskClient, taskCallOptions } from "@/features/tasks/api";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/shared/ui/sheet";
import { useTaskAssignees } from "./use-task-assignees";

export function QuickAssignment({ row, close, refresh }: {
  row: TaskWorkspaceRow;
  close: () => void;
  refresh: (next: boolean) => void;
}) {
  const { candidates, reload } = useTaskAssignees(row.task?.uuid);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState("");
  const [pending, setPending] = useState(false);
  const lock = useRef(false);
  const people = candidates.status === "ready" ? candidates.assignees
    .filter(user => (user.fullName || user.userUuid).toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a, b) => a.openTasks - b.openTasks || a.fullName.localeCompare(b.fullName, "ru")) : [];
  const allowed = people.some(p => p.userUuid === selected);
  async function assign(next: boolean) {
    if (!row.task || !allowed || lock.current) return;
    lock.current = true;
    setPending(true);
    try {
      await taskClient.assignTask({
        uuid: row.task.uuid, assigneeUuid: selected, expectedVersion: row.version, replaceExisting: false,
      }, taskCallOptions);
      toast.success("Исполнитель назначен");
      refresh(next);
    } catch (error) {
      const code = ConnectError.from(error).code;
      if ([Code.Aborted, Code.FailedPrecondition, Code.PermissionDenied, Code.NotFound].includes(code)) {
        toast.error("Заявка или доступ изменились. Список обновлён, проверьте назначение.");
        refresh(false);
      } else {
        toast.error("Не удалось подтвердить назначение. Обновите список перед повтором.");
        refresh(false);
      }
    }
  }
  return (
    <Sheet open onOpenChange={open => { if (!open && !pending) close(); }}>
      <SheetContent className="w-full gap-3 sm:max-w-md">
        <SheetHeader>
          <SheetTitle>Назначить исполнителя</SheetTitle>
          <SheetDescription className="wrap-anywhere">{row.task?.title} · № {row.task?.number}</SheetDescription>
        </SheetHeader>
        <div className="space-y-2 px-4">
          <Input type="search" placeholder="Поиск по ФИО" aria-label="Поиск по ФИО" value={search}
            onChange={event => { setSearch(event.target.value); setSelected(""); }} />
          <p className="text-sm text-muted-foreground">Нагрузка учитывает только открытые неконфиденциальные заявки в доступных вам очередях.</p>
        </div>
        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-4">
          {candidates.status === "loading" && <p role="status">Ищем исполнителей…</p>}
          {candidates.status === "hidden" && <p role="alert">Назначение недоступно.</p>}
          {candidates.status === "error" && <Button variant="outline" onClick={reload}>Повторить загрузку</Button>}
          {candidates.status === "ready" && !people.length && <p>Подходящих исполнителей нет.</p>}
          {people.map(person => (
            <label key={person.userUuid} className="flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border p-3 has-checked:border-primary has-checked:bg-muted">
              <input type="radio" name="executor" disabled={pending} checked={selected === person.userUuid}
                onChange={() => setSelected(person.userUuid)} />
              <span className="min-w-0 flex-1 wrap-anywhere">{person.fullName || person.userUuid}</span>
              <span className="text-sm text-muted-foreground">В работе · {person.openTasks}</span>
            </label>
          ))}
        </div>
        <SheetFooter>
          <Button disabled={!allowed || pending} onClick={() => void assign(false)}>Назначить</Button>
          <Button variant="outline" className="h-auto min-h-11 whitespace-normal" disabled={!allowed || pending}
            onClick={() => void assign(true)}>Назначить и перейти к следующей</Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
