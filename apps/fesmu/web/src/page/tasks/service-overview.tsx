import type { GetServiceRoomsResponse } from "@fesmu/contract/tasks/service/service_settings_service_pb";
import type { EditorData } from "./ServiceEditor";
import {
  ArrowLeftIcon,
  Clock3Icon,
  CopyIcon,
  EyeIcon,
  FileCheck2Icon,
  FileTextIcon,
  ListChecksIcon,
  PencilIcon,
  RouteIcon,
  UsersIcon,
} from "lucide-react";
import { Link } from "react-router-dom";
import { Button } from "@/shared/ui/button";
import {
  Dialog,
  DialogContent,
  DialogTrigger,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/shared/ui/dialog";
import { ROUTE } from "@/shared/config/path";
import { TaskBasicInputs } from "@/features/tasks/task-basic-fields";
import { TaskRequestField } from "@/features/tasks/task-request-fields";
import { audiences, sections, fieldsList, duration } from "./service-summary";
import type { FormField, TaskBasicFields } from "@fesmu/contract/tasks/entity/service_form_pb";
import { dictionaryCard } from "./dictionary-shared";

type PreviewProps = {
  roomPolicy?: GetServiceRoomsResponse;
  onRoomChange?: (code: string, name?: string) => void;
  name: string;
  description: string;
  basic?: TaskBasicFields;
  confidential?: boolean;
  descriptionRequired?: boolean;
  fields: FormField[];
};
export function Preview({
  name,
  description,
  roomPolicy,
  onRoomChange,
  basic,
  confidential,
  descriptionRequired,
  fields,
}: PreviewProps) {
  return (
    <div className="grid min-w-0 gap-4 wrap-anywhere">
      <div>
        <h3 className="text-xl font-semibold">{name}</h3>
        {description && <p className="mt-1 whitespace-pre-line text-sm text-muted-foreground">{description}</p>}
      </div>
      <TaskBasicInputs basic={basic} confidential={confidential} descriptionRequired={descriptionRequired} />
      {fields.map((field) => (
        <TaskRequestField
          onRoomChange={(name) => onRoomChange?.(field.code, name)}
          roomPolicy={roomPolicy}
          key={field.code}
          field={field}
          name={"preview-" + field.code}
        />
      ))}
    </div>
  );
}

export function PreviewDialog(props: PreviewProps) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button type="button" variant="outline">
          <EyeIcon />
          Как видит заявитель
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[85dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Форма заявителя</DialogTitle>
          <DialogDescription>Можно заполнить поля для примера. Заявка не отправится.</DialogDescription>
        </DialogHeader>
        <Preview {...props} />
      </DialogContent>
    </Dialog>
  );
}

export function BackLink({ to, label }: { to: string; label: string }) {
  return (
    <Button asChild size="icon" variant="outline" className="shrink-0">
      <Link to={to} aria-label={label} title={label}>
        <ArrowLeftIcon />
      </Link>
    </Button>
  );
}

export function ServiceOverview({ data }: { data: EditorData }) {
  const { configuration: c, directions, queues, statuses } = data;
  const service = c?.service;
  if (!c || !service) return null;
  const direction = directions.find((d) => d.id === service.directionId);
  const p = c.processing;
  const status = (id?: bigint) => statuses.find((s) => s.id === id)?.name ?? "Статус не выбран";
  const initial = c.settings?.initialStatusId;
  const chain = [status(initial)];
  let last = initial;
  for (const transition of [p?.start, p?.complete]) {
    if (!transition) continue;
    if (transition.fromStatusId !== last) chain.push(" · ", status(transition.fromStatusId));
    chain.push(" → ", status(transition.toStatusId));
    last = transition.toStatusId;
  }
  const assigned = c.routes
    .filter((r) => r.active !== false)
    .map((r) => queues.find((q) => q.code === r.queueId && q.active)?.name || "Очередь недоступна");
  const warnings = [...c.readinessWarnings];
  if (!direction?.active) warnings.push("Выберите активное направление");
  if (!initial || !c.settings?.defaultPriorityId) warnings.push("Задайте начальный статус и приоритет");
  if (
    !c.stageNames.length &&
    !c.routes.some(
      (r) =>
        r.active !== false && !r.applicantDepartmentId && queues.some((q) => q.active && q.code === r.queueId),
    )
  )
    warnings.push("Выберите очередь для заявок");
  const alerts =
    !p || p.warningHours < 0
      ? "Напоминания по правилам портала"
      : [p.warningHours && "За " + p.warningHours + " ч до срока", p.notifyOverdue && "При просрочке"]
          .filter(Boolean)
          .join(" и ")
          .toLowerCase() || "Напоминания выключены";
  const rows = [
    [
      "info",
      FileTextIcon,
      (audiences[service.applicantRole as keyof typeof audiences] ?? audiences.all) +
        (service.confidential ? " · Конфиденциально" : ""),
    ],
    ["form", ListChecksIcon, fieldsList(c.form?.basic, !!service.confidential, c.form?.fields ?? [])],
    [
      "routes",
      UsersIcon,
      (c.stageNames.length
        ? "Очереди заданы в этапах"
        : [...new Set(assigned)].join(", ") || "Очередь не выбрана") +
        " · Исполнителей в направлении — " +
        c.executorCount,
    ],
    ["process", RouteIcon, c.stageNames.length ? "Этапы обработки · " + c.stageNames.join(", ") : chain.join("")],
    ["deadline", Clock3Icon, duration(p?.completionMinutes) + " · " + alerts],
    [
      "result",
      FileCheck2Icon,
      (c.certificateJournal
        ? "Выдача справки через журнал"
        : c.pdfTemplate
          ? "PDF · " + c.pdfTemplate
          : "Результат в карточке") + (c.reviewEnabled ? " · С проверкой" : ""),
    ],
  ] as const;
  return (
    <div className="grid min-w-0 gap-5">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-start gap-3">
          <BackLink to={ROUTE.TASK_DICTIONARIES} label="К услугам" />
          <div className="min-w-0 wrap-anywhere">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-3xl font-semibold tracking-tight">{service.name}</h1>
              <span className="rounded-full bg-muted px-3 py-1 text-sm font-medium">
                {service.active ? "Активна" : "Отключена"}
              </span>
            </div>
            <p className="mt-1 text-sm text-muted-foreground">{direction?.name}</p>
          </div>
        </div>
        <PreviewDialog
          roomPolicy={c.roomPolicy}
          {...service}
          fields={c.form?.fields ?? []}
          basic={c.form?.basic}
        />
      </header>
      {!!warnings.length && (
        <div className="rounded-xl bg-muted px-4 py-3 text-sm">
          <h2 className="font-semibold">Что нужно проверить</h2>
          <ul className="list-disc pl-5 wrap-anywhere">
            {warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </div>
      )}
      <nav
        aria-label="Настройки услуги"
        className="min-w-0 divide-y rounded-2xl border bg-card text-card-foreground"
      >
        {rows.map(([key, Icon, summary]) => (
          <Link
            key={key}
            to={"?edit=" + key}
            className="group flex items-center gap-3 px-3 py-4 first:rounded-t-2xl last:rounded-b-2xl hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring @min-[40rem]/page:px-5"
          >
            <span className="hidden size-10 shrink-0 items-center justify-center rounded-xl bg-primary/5 text-primary @min-[32rem]/page:flex">
              <Icon className="size-5" />
            </span>
            <span className="min-w-0 flex-1 wrap-anywhere">
              <span className="block font-semibold">{sections[key]}</span>
              <span className="mt-0.5 block text-sm text-muted-foreground">{summary}</span>
            </span>
            <span className="flex items-center gap-2 text-sm font-medium text-primary group-hover:underline">
              <PencilIcon className="size-4" />
              <span className="max-sm:sr-only">Изменить</span>
            </span>
          </Link>
        ))}
      </nav>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <details className="min-w-0">
          <summary className="cursor-pointer py-3 text-sm font-medium">Дополнительные настройки</summary>
          <div className={dictionaryCard + " grid gap-3 text-sm"}>
            {(["access", "stages", "review", "priority", "rooms"] as const).map((key) => (
              <Link key={key} to={"?edit=" + key} className="text-primary hover:underline">
                {sections[key]}
              </Link>
            ))}
          </div>
        </details>
        <Button variant="ghost" asChild>
          <Link to={ROUTE.TASK_SERVICE_NEW + "?copy=" + service.id}>
            <CopyIcon />
            Создать похожую
          </Link>
        </Button>
      </div>
    </div>
  );
}
