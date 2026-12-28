import { TaskSlaState } from "@fesmu/contract/tasks/entity/task_pb";
import type { JsonValue } from "@bufbuild/protobuf";
import { FormFieldType, type FormField } from "@fesmu/contract/tasks/entity/service_form_pb";
import type { GetMyTaskResponse } from "@fesmu/contract/tasks/service/task_service_pb";
import type { ReactNode } from "react";
import { downloadTaskAttachment, isTaskAttachment } from "@/features/tasks/task-attachments";
import { TaskResultPdf } from "./task-result-pdf";
import { dictionaryCard } from "./dictionary-shared";
import { TaskTime } from "./task-time";
import { StatusBadge } from "./status-badge";
import { formatResponseTime, slaStateLabel } from "./task-sla";

const routingIssueLabels = new Map([
  ["no_match", "Маршрут для услуги не найден"],
  ["ambiguous", "Подходит несколько маршрутов"],
  ["queue_not_found", "Очередь маршрута отсутствует"],
  ["queue_inactive", "Очередь маршрута неактивна"],
]);

export function TaskDetails({ data: { task, serviceName, statusName, statusColor, priorityName, formSchema, hasResultPdf, resultPdfBytes }, children, assignee, assigneeAction, routingOutcome, executor, hideCertificateDetails }: {
  executor?: boolean;
  hideCertificateDetails?: boolean;
  data: Pick<GetMyTaskResponse, "task" | "serviceName" | "statusName" | "statusColor" | "priorityName" | "formSchema">
    & Partial<Pick<GetMyTaskResponse, "hasResultPdf" | "resultPdfBytes">>;
  children?: ReactNode;
  assignee?: string;
  assigneeAction?: ReactNode;
  routingOutcome?: string;
}) {
  if (!task) return null;

  const routingIssue = routingOutcome && routingIssueLabels.get(routingOutcome);
  const fields = formSchema?.fields.flatMap((field) => {
    const value = task.extraFields && Object.hasOwn(task.extraFields, field.code)
      ? task.extraFields[field.code]
      : undefined;
    const text = formatFieldValue(field, value);
    return text === undefined ? [] : [{ code: field.code, name: field.name, text }];
  });

  if (executor) {
    const room = [task.roomName, task.roomLocation].filter(Boolean).join(" · ");
    const roomLabel = formSchema?.fields.find(f => f.type === FormFieldType.ROOM)?.name || "Помещение";
    return (
      <div className="grid items-start gap-5 border-t pt-5 @min-[46rem]/page:grid-cols-[minmax(0,1fr)_17rem] @min-[46rem]/page:grid-rows-[auto_1fr]">
        <section aria-label="Данные заявки" className="min-w-0 space-y-5 wrap-anywhere">
          <div className="space-y-2">
            <h2 className="text-xl font-semibold">Описание</h2>
            <p className="whitespace-pre-wrap">{task.description || "Заявитель не добавил описание."}</p>
          </div>
          {(task.roomId || !!fields?.length) && (
            <dl className="grid gap-4">
              {task.roomId && <Detail label={roomLabel}>{room || "Название недоступно"}</Detail>}
              {fields?.map(({ code, name, text }) => <Detail key={code} label={name}>{text}</Detail>)}
            </dl>
          )}
          {task.result && (
            <div className="space-y-2">
              <h2 className="text-xl font-semibold">Результат</h2>
              <p className="whitespace-pre-wrap">{task.result}</p>
            </div>
          )}
        </section>
        <dl className="grid min-w-0 gap-3 rounded-2xl bg-muted/60 p-4 @min-[46rem]/page:col-start-2 @min-[46rem]/page:row-span-2 @min-[46rem]/page:row-start-1">
          {serviceName && <Detail label="Услуга">{serviceName}</Detail>}
          {priorityName && <Detail label="Приоритет">{priorityName}</Detail>}
          <Detail label="Срок выполнения">
            {task.sla?.dueAt ? (
              <span className={task.sla.state === TaskSlaState.OVERDUE ? "font-semibold text-destructive" : ""}>
                <TaskTime value={task.sla.dueAt} /> · {slaStateLabel(task.sla.state)}
              </span>
            ) : "Не установлен"}
          </Detail>
          <Detail label="Дата подачи"><TaskTime value={task.createdAt} /></Detail>
          {task.completedAt && <Detail label="Дата завершения"><TaskTime value={task.completedAt} /></Detail>}
          <div className="border-t pt-2 text-sm">
            <dt className="sr-only">История</dt>
            <dd>
              <details>
                <summary className="cursor-pointer font-medium">Другие даты</summary>
                <dl className="mt-3 space-y-3">
                  <Detail label="Последнее обновление"><TaskTime value={task.updatedAt} /></Detail>
                  {task.sla?.firstResponseAt && (
                    <Detail label="Первый отклик">
                      <TaskTime value={task.sla.firstResponseAt} />
                      {task.sla.firstResponseSeconds !== undefined && ` · ${formatResponseTime(task.sla.firstResponseSeconds)}`}
                    </Detail>
                  )}
                </dl>
              </details>
            </dd>
          </div>
        </dl>
        <div className="min-w-0 space-y-4">{children}</div>
      </div>
    );
  }

  return (
    <>
      {!hideCertificateDetails && (task.result || hasResultPdf) && (
        <section aria-label="Результат" className={`${dictionaryCard} space-y-3 border-primary/30`}>
          <h2 className="text-xl font-semibold">{hasResultPdf ? "Ваш документ готов" : "Результат"}</h2>
          {task.result && <p className="whitespace-pre-wrap wrap-anywhere">{task.result}</p>}
          {hasResultPdf && (
            <>
              <p className="text-sm text-muted-foreground wrap-anywhere">{serviceName || task.title} · PDF{resultPdfBytes ? " · " + Math.ceil(resultPdfBytes / 1024) + " КБ" : ""}</p>
              <TaskResultPdf key={task.uuid} uuid={task.uuid} number={task.number} />
            </>
          )}
        </section>
      )}
      {children}
      <details open={assigneeAction !== undefined || undefined} className={`${dictionaryCard} space-y-5`}>
        <summary className="cursor-pointer text-lg font-semibold">Данные заявки</summary>
        <dl className="portal-kpis">
          <Detail label="Услуга">{serviceName}</Detail>
          {task.roomId && (
            <Detail label={formSchema?.fields.find(f => f.type === FormFieldType.ROOM)?.name || "Помещение"}>{[task.roomName, task.roomLocation].filter(Boolean).join(" · ") || "Название недоступно"}</Detail>
          )}
          {!hideCertificateDetails && <Detail label="Статус">{statusName && <StatusBadge name={statusName} color={statusColor} />}</Detail>}
          <Detail label="Приоритет">{priorityName}</Detail>
          <Detail label="Дата подачи"><TaskTime value={task.createdAt} /></Detail>
          <Detail label="Последнее обновление"><TaskTime value={task.updatedAt} /></Detail>
          {assignee !== undefined && (
            <Detail label="Исполнитель">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span>{assignee || "Не назначен"}</span>
                {assigneeAction}
              </div>
            </Detail>
          )}
          {routingIssue && <Detail label="Первичная маршрутизация">{routingIssue}</Detail>}
          {task.completedAt && <Detail label="Дата завершения"><TaskTime value={task.completedAt} /></Detail>}
          {task.sla && (
            <>
              <Detail label="Срок выполнения"><TaskTime value={task.sla.dueAt} /></Detail>
              <Detail label="Состояние SLA">{slaStateLabel(task.sla.state)}</Detail>
              <Detail label="Первый отклик">
                <TaskTime value={task.sla.firstResponseAt} />
                {task.sla.firstResponseSeconds !== undefined && ` · ${formatResponseTime(task.sla.firstResponseSeconds)}`}
              </Detail>
            </>
          )}
        </dl>
        {!hideCertificateDetails && task.description && (
          <div className="space-y-1 border-t pt-4">
            <h2 className="text-xl font-semibold">Описание</h2>
            <p className="text-sm whitespace-pre-wrap wrap-anywhere">{task.description}</p>
          </div>
        )}
        {!!fields?.length && (
          <div className="space-y-3 border-t pt-4">
            <h2 className="text-xl font-semibold">Дополнительные поля</h2>
            <dl className="portal-pair">
              {fields.map(({ code, name, text }) => <Detail key={code} label={name}>{text}</Detail>)}
            </dl>
          </div>
        )}
    </details>
    </>
  );
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0 space-y-1 text-sm wrap-anywhere">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="whitespace-pre-wrap text-base tabular-nums">{children || "—"}</dd>
    </div>
  );
}

const calendarDate = new Intl.DateTimeFormat("ru-RU", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  timeZone: "UTC",
});
const numberFormat = new Intl.NumberFormat("ru-RU", { maximumSignificantDigits: 21 });

function formatFieldValue(field: FormField, value?: JsonValue): ReactNode {
  if (value === undefined || value === null || value === "") return undefined;
  if (field.type === FormFieldType.ATTACHMENT) {
    const files = Array.isArray(value) ? value.filter(isTaskAttachment) : [];
    if (!files.length) return undefined;
    return (
      <ul className="space-y-1">
        {files.map((file, index) => (
          <li key={index}>
            <button
              type="button"
              className="portal-action-row min-h-11 w-full rounded-xl px-3 py-2 text-left wrap-anywhere text-brand underline underline-offset-4"
              onClick={() => downloadTaskAttachment(file)}
            >
              Скачать {file.name}
            </button>
          </li>
        ))}
      </ul>
    );
  }
  if (typeof value === "boolean") return value ? "Да" : "Нет";
  if (typeof value === "number") return numberFormat.format(value);

  if (field.settings.case === "choice") {
    const options = field.settings.value.options;
    const label = (code: string) => options.find((option) => option.code === code)?.name ?? code;
    if (typeof value === "string") return label(value);
    if (Array.isArray(value)) return value.filter((item) => typeof item === "string").map(label).join(", ") || undefined;
  }

  if (typeof value === "string") {
    if (field.type === FormFieldType.DATE) {
      const date = new Date(value + "T00:00:00Z");
      if (!Number.isNaN(date.getTime())) return calendarDate.format(date);
    }
    return value;
  }

  return JSON.stringify(value);
}
