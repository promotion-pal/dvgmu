import type { CallOptions } from "@connectrpc/connect";
import { useCallback, useState } from "react";
import { taskClient } from "@/features/tasks/api";
import { CommonError } from "@/shared/components/state";
import { Button } from "@/shared/ui/button";
import { dictionaryCard } from "./dictionary-shared";
import { TaskActionForm } from "./task-action-form";
import { TaskTime } from "./task-time";
import { useTaskRequest } from "./use-task-request";

export function TaskWorkNotes({ uuid, canAdd, pending, onAdd }: {
  uuid: string;
  canAdd: boolean;
  pending: boolean;
  onAdd: (text: string) => void;
}) {
  const [writing, setWriting] = useState(false);
  const [beforeId, setBeforeId] = useState(0n);
  const load = useCallback((uuid: string, options: CallOptions) =>
    taskClient.listTaskWorkNotes({ uuid, beforeId }, options), [beforeId]);
  const { state, retry } = useTaskRequest(load, uuid);

  return (
    <section className={`${dictionaryCard} space-y-3`} aria-label="Ход работ">
      <h2 className="text-lg font-semibold">Ход работ</h2>
      {canAdd && (writing ? (
        <TaskActionForm
          label="Рабочая заметка"
          submitLabel="Сохранить заметку"
          pending={pending}
          onSubmit={onAdd}
          onCancel={() => setWriting(false)}
        />
      ) : <Button variant="outline" disabled={pending} onClick={() => setWriting(true)}>Добавить заметку</Button>)}
      {state.status === "loading" && <p role="status">Загружаем заметки…</p>}
      {(state.status === "error" || state.status === "missing") && (
        <CommonError title="Не удалось загрузить заметки" onRetry={retry} />
      )}
      {state.status === "ready" && (
        <>
          {state.data.notes.length ? (
            <ol className="divide-y">
              {state.data.notes.map((note) => (
                <li key={String(note.id)} className="space-y-1 py-3 text-sm first:pt-0">
                  <p className="font-medium">{note.authorName || "Исполнитель"} · <TaskTime value={note.createdAt} /></p>
                  <p className="whitespace-pre-wrap wrap-anywhere">{note.text}</p>
                </li>
              ))}
            </ol>
          ) : <p className="text-sm text-muted-foreground">Заметок пока нет.</p>}
          <div className="flex flex-wrap gap-2">
            {beforeId !== 0n && <Button variant="outline" onClick={() => { retry(); setBeforeId(0n); }}>К новым заметкам</Button>}
            {state.data.nextBeforeId !== 0n && (
              <Button variant="outline" onClick={() => { retry(); setBeforeId(state.data.nextBeforeId); }}>Предыдущие заметки</Button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
