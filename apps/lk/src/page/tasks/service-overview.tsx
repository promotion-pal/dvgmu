import { useBookingCalendar, type BookingMapping } from "@/features/tasks/booking-fields";
import { useState } from "react";
import { CertificateDeliveryFields } from "@/features/certificate/certificate-order-dialog";
import { fieldWidths } from "@/features/tasks/request-layout";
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
import { Link } from "react-router";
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
import { audiences, sections, deliverySummary, formSummary, duration, type CertificateDelivery } from "./service-summary";
import type { FormField, TaskBasicFields } from "@fesmu/contract/tasks/entity/service_form_pb";
import { dictionaryCard } from "./dictionary-shared";

function CertificatePreview({ paper, electronic }: CertificateDelivery) {
  const [delivery, setDelivery] = useState<"paper" | "electronic">(paper ? "paper" : "electronic");
  const [copies, setCopies] = useState(1);
  return (
    <CertificateDeliveryFields paper={paper} electronic={electronic} delivery={delivery} setDelivery={setDelivery}
      copies={copies} setCopies={setCopies} />
  );
}

type PreviewProps = {
  booking?: BookingMapping;
  delivery?: CertificateDelivery;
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
  delivery,
  name,
  description,
  roomPolicy,
  onRoomChange,
  basic,
  confidential,
  descriptionRequired,
  fields, booking,
}: PreviewProps) {
  const calendar = useBookingCalendar(booking);
  const half = fieldWidths(fields);
  return (
    <div className="grid min-w-0 gap-4 wrap-anywhere">
      <div>
        <h3 className="text-lg font-semibold">{name}</h3>
        {description && <p className="mt-1 whitespace-pre-line text-sm text-muted-foreground">{description}</p>}
      </div>
      {delivery ? <CertificatePreview {...delivery} /> : <>
        <TaskBasicInputs basic={basic} confidential={confidential} descriptionRequired={descriptionRequired} />
        <div className="grid gap-4 sm:grid-cols-2">
          {fields.map((field, index) => (
            <div key={field.code} className={half[index] ? "min-w-0" : "col-span-full min-w-0"}>
              <TaskRequestField
                {...calendar.props(field.code)}
                onRoomChange={(name, id) => { calendar.setRoom(id); onRoomChange?.(field.code, name); }}
                roomPolicy={roomPolicy}
                field={field}
                name={"preview-" + field.code}
              />
              {booking?.date === field.code && calendar.summary}
            </div>
          ))}
        </div>
      </>}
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
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-[720px]">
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
  const initial = c.settings?.initialStatusId;
  const initialName = statuses.find((s) => s.id === initial)?.name;
  const primary = c.routes.filter((r) => r.active !== false && !r.applicantDepartmentId);
  const queue = primary.length === 1 && queues.find((q) => q.active && q.code === primary[0].queueId);
  const exceptions = c.routes.some((r) => r.active !== false && r.applicantDepartmentId);
  const warnings = [...c.readinessWarnings];
  if (!direction?.active) warnings.push("Выберите активное направление");
  if (!initial || !c.settings?.defaultPriorityId) warnings.push("Задайте начальный статус и приоритет");
  if (!c.stageNames.length && !queue) warnings.push("Выберите очередь для заявок");
  const audience = audiences[service.applicantRole as keyof typeof audiences];
  const routing = c.stageNames.length
    ? "Для первого этапа можно настроить выбор очереди по подразделению заявителя."
    : queue
      ? `Основная очередь — «${queue.name}».` +
        (exceptions ? " Для отдельных подразделений действуют свои правила." : "")
      : "Выберите основную очередь для новых заявок.";
  const process = service.certificateJournal
    ? "Задайте начальный статус и приоритет. Выдачу и отказ регистрируют в журнале."
    : c.stageNames.length
      ? "Настройте приоритет новых заявок и действия на каждом этапе."
      : initialName
        ? `Начальный статус — «${initialName}». Выберите статусы для начала и завершения работы.`
        : "Выберите начальный статус, приоритет и статусы для начала и завершения работы.";
  const reminders =
    service.confidential || service.certificateJournal
      ? ""
      : !p || p.warningHours < 0
        ? " Для напоминаний действуют общие настройки портала."
        : p.warningHours > 0
          ? ` Исполнитель получит напоминание за ${p.warningHours} ч до срока${p.notifyOverdue ? " и при просрочке" : ""}.`
          : p.notifyOverdue
            ? " Исполнитель получит уведомление о просрочке."
            : " Напоминания отключены.";
  const advanced = service.certificateJournal ? ["access"] as const : ["access", "stages", "review", "priority", "rooms"] as const;
  const rows = [
    [
      "info",
      FileTextIcon,
      (audience ? `Подать заявку могут ${audience.toLowerCase()}.` : "Выберите, кто может подать заявку.") +
        (service.confidential ? " Содержание видят только заявитель и назначенный специалист." : ""),
    ],
    [
      "form",
      ListChecksIcon,
      formSummary(
        c.form?.basic,
        !!service.confidential,
        c.form?.fields ?? [],
        !!service.descriptionRequired,
        c.roomPolicy?.mode,
      ),
    ],
    ["routes", UsersIcon, routing],
    ["process", RouteIcon, process],
    [
      "deadline",
      Clock3Icon,
      p?.completionMinutes
        ? `Срок выполнения — ${duration(p.completionMinutes).replace(/\.$/, "")}.` + reminders
        : "Срок выполнения не задан." +
          (service.confidential || service.certificateJournal
            ? ""
            : " Здесь можно настроить напоминания исполнителю."),
    ],
    [
      "result",
      FileCheck2Icon,
      (service.certificateJournal
        ? `Справка с регистрацией в журнале · ${deliverySummary(service)}.`
        : c.pdfTemplate
          ? `Заявитель получит PDF по шаблону «${c.pdfTemplate}».`
          : "Заявитель увидит ответ в своей заявке. Если нужен PDF, выберите шаблон документа.") +
        (c.reviewEnabled ? " Перед выдачей результат проверяют." : ""),
    ],
  ] as const;
  return (
    <div className="grid min-w-0 gap-5">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-start gap-3">
          <BackLink to={ROUTE.TASK_DICTIONARIES} label="К услугам" />
          <div className="min-w-0 wrap-anywhere">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-2xl font-semibold tracking-tight">{service.name}</h1>
              <span className="rounded-full bg-muted px-3 py-1 text-sm font-medium">
                {service.active ? "Активна" : "Отключена"}
              </span>
            </div>
            <p className="mt-1 text-sm text-muted-foreground">{direction && `Направление «${direction.name}»`}</p>
          </div>
        </div>
        <PreviewDialog
          delivery={service.certificateJournal ? service : undefined}
          roomPolicy={c.roomPolicy}
          {...service}
          booking={c.form?.booking}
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
        {rows.filter(([key]) => !service.certificateJournal || key !== "form").map(([key, Icon, summary]) => (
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
            {advanced.map((key) => (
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
