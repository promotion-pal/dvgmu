import type { CallOptions } from "@connectrpc/connect";
import type { Task } from "@fesmu/contract/tasks/entity/task_pb";
import type { TaskClarification } from "@fesmu/contract/tasks/service/task_service_pb";
import { useState } from "react";
import { taskCallOptions, taskClient } from "@/features/tasks/api";
import { CommonError } from "@/shared/components/state";
import { Button } from "@/shared/ui/button";
import { dictionaryCard } from "./dictionary-shared";
import { TaskActionForm } from "./task-action-form";
import { TaskTime } from "./task-time";
import { useTaskRequest } from "./use-task-request";

async function listClarifications(uuid: string, options: CallOptions) {
  const questions: TaskClarification[] = [];
  let afterId = 0n;
  do {
    const page = await taskClient.listTaskClarifications({ uuid, afterId }, options);
    questions.push(...page.clarifications);
    afterId = page.nextAfterId;
  } while (afterId !== 0n);
  return questions;
}

export function TaskClarifications({ task, mode, canRequest, pending, run }: {
  task: Task;
  mode: "applicant" | "assignee";
  canRequest?: boolean;
  pending: boolean;
  run: (action: () => Promise<unknown>, fallback: string) => Promise<void>;
}) {
  const { state, retry } = useTaskRequest(listClarifications, task.uuid);
  const [writing, setWriting] = useState(false);
  const questions = state.status === "ready" ? state.data : [];
  if (state.status === "ready" && !questions.length && !canRequest) return null;
  const version = { uuid: task.uuid, expectedVersion: task.version };

  return (
    <section className={`${dictionaryCard} space-y-3`} aria-label="Уточнения по заявке">
      <h2 className="text-lg font-semibold">Уточнения</h2>
      {state.status === "loading" && <p role="status" className="text-sm text-muted-foreground">Загружаем уточнения…</p>}
      {(state.status === "error" || state.status === "missing") && (
        <CommonError title="Не удалось загрузить уточнения" onRetry={retry} />
      )}
      {questions.length > 0 && (
        <ul className="space-y-3">
          {questions.map((question) => (
            <li key={String(question.id)} className="space-y-3 rounded-lg border p-3 text-sm">
              <div>
                <p className="font-medium">Вопрос · <TaskTime value={question.requestedAt} /></p>
                <p className="whitespace-pre-wrap wrap-anywhere">{question.question}</p>
              </div>
              {question.answeredAt ? (
                <div>
                  <p className="font-medium">Ответ · <TaskTime value={question.answeredAt} /></p>
                  <p className="whitespace-pre-wrap wrap-anywhere">{question.answer}</p>
                </div>
              ) : mode === "applicant" && !task.completedAt ? (
                <TaskActionForm
                  label="Ответ на уточнение"
                  submitLabel="Отправить ответ"
                  pending={pending}
                  onSubmit={(answer) => void run(
                    () => taskClient.answerTaskClarification({ ...version, clarificationId: question.id, answer }, taskCallOptions),
                    "Не удалось отправить ответ.",
                  )}
                />
              ) : <p className="text-muted-foreground">Ожидает ответа</p>}
            </li>
          ))}
        </ul>
      )}
      {canRequest && (writing ? (
        <TaskActionForm
          label="Вопрос заявителю"
          submitLabel="Отправить вопрос"
          pending={pending}
          onCancel={() => setWriting(false)}
          onSubmit={(question) => void run(
            () => taskClient.requestTaskClarification({ ...version, question }, taskCallOptions),
            "Не удалось запросить уточнение.",
          )}
        />
      ) : <Button variant="outline" disabled={pending} onClick={() => setWriting(true)}>Запросить уточнение</Button>)}
    </section>
  );
}
