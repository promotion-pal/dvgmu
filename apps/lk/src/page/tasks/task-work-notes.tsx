import type { CallOptions } from "@connectrpc/connect";
import { useCallback, useState } from "react";
import { taskClient } from "@/features/tasks/api";
import { CommonError } from "@/shared/components/state";
import { Button } from "@/shared/ui/button";
import { PlusIcon } from "lucide-react";
import { TaskActionForm } from "./task-action-form";
import { TaskTime } from "./task-time";
import { useTaskRequest } from "./use-task-request";

export function TaskWorkNotes({
  uuid,
  canAdd,
  pending,
  onAdd,
}: {
  uuid: string;
  canAdd: boolean;
  pending: boolean;
  onAdd: (text: string) => void;
}) {
  const [writing, setWriting] = useState(false);
  const [beforeId, setBeforeId] = useState(0n);
  const load = useCallback(
    (uuid: string, options: CallOptions) => taskClient.listTaskWorkNotes({ uuid, beforeId }, options),
    [beforeId],
  );
  const { state, retry } = useTaskRequest(load, uuid);

  const empty = state.status === "ready" && !state.data.notes.length && !beforeId;
  if (empty && !canAdd) return null;
  return (
    <section className="space-y-3 border-t pt-4" aria-label="Рабочие заметки">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-semibold">Рабочие заметки</h2>
        {canAdd && !writing && (
          <Button variant="ghost" className="text-primary" disabled={pending} onClick={() => setWriting(true)}>
            <PlusIcon aria-hidden="true" />
            Добавить заметку
          </Button>
        )}
      </div>
      {canAdd && writing && (
        <TaskActionForm
          label="Рабочая заметка"
          submitLabel="Сохранить заметку"
          pending={pending}
          onSubmit={onAdd}
          onCancel={() => setWriting(false)}
        />
      )}
      {state.status === "loading" && <p role="status">Загружаем заметки…</p>}
      {(state.status === "error" || state.status === "missing") && (
        <CommonError title="Не удалось загрузить заметки" onRetry={retry} />
      )}
      {state.status === "ready" && !empty && (
        <>
          {state.data.notes.length ? (
            <ol className="divide-y">
              {state.data.notes.map((note) => (
                <li key={String(note.id)} className="space-y-1 py-3 text-sm first:pt-0">
                  <p className="font-medium">
                    {note.authorName || "Исполнитель"} · <TaskTime value={note.createdAt} />
                  </p>
                  <p className="whitespace-pre-wrap wrap-anywhere">{note.text}</p>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-sm text-muted-foreground">Заметок пока нет.</p>
          )}
          <div className="flex flex-wrap gap-2">
            {beforeId !== 0n && (
              <Button
                variant="outline"
                onClick={() => {
                  retry();
                  setBeforeId(0n);
                }}
              >
                К новым заметкам
              </Button>
            )}
            {state.data.nextBeforeId !== 0n && (
              <Button
                variant="outline"
                onClick={() => {
                  retry();
                  setBeforeId(state.data.nextBeforeId);
                }}
              >
                Предыдущие заметки
              </Button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
