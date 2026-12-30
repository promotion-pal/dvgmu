import { useBookingCalendar } from "./booking-fields";
import { fieldWidths, requestDialog, requestHeader, requestBody, requestFooter } from "./request-layout";
import { ServiceRoomMode } from "@fesmu/contract/tasks/service/service_settings_service_pb";
import { TaskToggleRow } from "./task-toggle-row";
import { create, type JsonObject } from "@bufbuild/protobuf";
import { timestampDate, timestampFromDate } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError } from "@connectrpc/connect";
import type { Service } from "@fesmu/contract/tasks/entity/service_pb";
import { TaskTitleMode, FormFieldType, type FormField } from "@fesmu/contract/tasks/entity/service_form_pb";
import { CreateTaskRequestSchema } from "@fesmu/contract/tasks/service/task_service_pb";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { generatePath, Link } from "react-router";
import { ROUTE } from "@/shared/config/path";
import { signIn } from "@/shared/config/session";
import { Button } from "@/shared/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/shared/ui/dialog";
import { TaskBasicInputs, defaultTitleLabel, defaultDescriptionLabel } from "./task-basic-fields";
import { getTaskServiceForm, taskCallOptions, taskClient } from "./api";
import type { TaskSubmission } from "./pending-task-submission";
import type { QuickTaskDraft } from "./quick-task-draft";
import { maxTaskAttachmentBytes, readAttachment } from "./task-attachments";
import { useTaskRecipient } from "./use-task-recipient";
import { TaskIntakeFields } from "./task-intake-fields";
import { TaskRequestField } from "./task-request-fields";

const emptyFields: FormField[] = [];

type FieldError = { fieldName: string; message: string };
type SubmissionState =
  | { status: "idle" | "sending" | "stale" | "signedOut" }
  | { status: "error"; message: string; fieldName?: string }
  | { status: "retry"; message: string }
  | { status: "success"; number: string; uuid: string; delegated: boolean; statusName: string; date?: string };
type ServiceForm = Awaited<ReturnType<typeof getTaskServiceForm>>;
type FormState =
  | { status: "loading" | "error"; current?: ServiceForm }
  | { status: "ready"; current: ServiceForm };

type TaskRequestDialogProps = {
  service: Service;
  room?: { id: string; name: string; typeCode?: string; bookable?: boolean };
  draft?: QuickTaskDraft;
  getPendingRequest: (serviceId: bigint) => TaskSubmission | undefined;
  rememberRequest: (request: TaskSubmission) => void;
  forgetRequest: (request: TaskSubmission) => void;
};

export function TaskRequestDialog(props: TaskRequestDialogProps) {
  const { service } = props;
  const action = service.registrationOnly ? "Зарегистрировать за сотрудника" : "Подать заявку";
  const [open, setOpen] = useState(false);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button aria-label={`${action} на услугу «${service.name}»`}>
          {action}
        </Button>
      </DialogTrigger>
      {open && <TaskRequestPanel {...props} />}
    </Dialog>
  );
}

function TaskRequestPanel({ service, room, draft, getPendingRequest, rememberRequest, forgetRequest }: TaskRequestDialogProps) {
  const serviceId = service.id;
  const [form, setForm] = useState<FormState>({ status: "loading" });
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [restored] = useState(() => service.confidential ? undefined : getPendingRequest(serviceId));
  const [delegated, setDelegated] = useState(service.registrationOnly || Boolean(restored?.intake));
  const [applicant, setApplicant] = useState(restored?.intake?.applicantUuid ?? "");
  const [selected, setSelected] = useState<Record<string, string>>({});
  const { access: intakeAccess, retry: retryIntake } = useTaskIntakeAccess(serviceId);
  const [submission, setSubmission] = useState<SubmissionState>(() =>
    restored
      ? {
          status: "retry",
          message: "Результат предыдущей отправки неизвестен. Повторите её, чтобы получить номер заявки.",
        }
      : { status: "idle" },
  );
  const inFlight = useRef(false);
  const privateRetry = useRef<TaskSubmission | undefined>(undefined);
  const formRef = useRef<HTMLFormElement>(null);
  const fieldError = submission.status === "error" && submission.fieldName ? submission : undefined;

  useEffect(() => {
    const controller = new AbortController();
    getTaskServiceForm(serviceId, controller.signal).then(
      (current) => {
        if (controller.signal.aborted) return;
        setForm({ status: "ready", current });
        if (loadAttempt > 0) {
          setSubmission((previous) => previous.status === "stale" ? { status: "idle" } : previous);
        }
      },
      () => {
        if (!controller.signal.aborted) {
          setForm((previous) => ({ status: "error", current: previous.current }));
        }
      },
    );
    return () => controller.abort();
  }, [serviceId, loadAttempt]);

  useEffect(() => {
    if (fieldError?.fieldName) {
      formRef.current?.querySelector<HTMLElement>(`[name="${CSS.escape(fieldError.fieldName)}"]`)?.focus();
    }
  }, [fieldError]);

  const basic = form.current?.schema?.basic;
  const fields = form.current?.schema?.fields ?? emptyFields;
  const roomField = fields.find(f => f.type === FormFieldType.ROOM);
  const policy = form.current?.roomPolicy;
  const restoredFields =
    restored && restored.task.formVersion === form.current?.version ? restored.task.extraFields : undefined;
  const booking = form.current?.schema?.booking;
  const initialRoom = restored?.task.roomId && restored.task.roomId !== room?.id
    ? { id: restored.task.roomId, name: "Помещение из предыдущей отправки" }
    : room && (!roomField?.roomTypeCodes?.length || roomField.roomTypeCodes.includes(room.typeCode ?? "")) &&
      (!booking || room.bookable) ? room : undefined;
  const calendar = useBookingCalendar(booking, initialRoom?.id,
    booking ? String(restoredFields?.[booking.date] ?? "") : "");
  const choices = useMemo(() => {
    const answers: Record<string, string> = {};
    for (const f of fields) {
      const value = selected[f.code] ?? restoredFields?.[f.code];
      if (f.type === FormFieldType.SINGLE_CHOICE && typeof value === "string" && value) answers[f.code] = value;
    }
    return answers;
  }, [selected, restoredFields, fields]);
  const { recipient, waitingForApplicant, refreshRecipient } = useTaskRecipient(serviceId, delegated, applicant, choices);
  const sending = submission.status === "sending";
  const canSubmit =
    form.status === "ready" &&
    (submission.status === "idle" || submission.status === "error");

  function reloadForm() {
    setForm((previous) => ({ status: "loading", current: previous.current }));
    setLoadAttempt((previous) => previous + 1);
  }

  async function send(input: TaskSubmission) {
    if (inFlight.current) return;
    inFlight.current = true;
    // A reload can interrupt the response after the server has already created the request.
    if (service.confidential) privateRetry.current = input;
    else rememberRequest(input);
    setSubmission({ status: "sending" });
    // Apply the timeout locally so the portal call needs no Connect-Timeout-Ms header.
    const signal = AbortSignal.timeout(30000);
    try {
      const { task, statusName } = input.intake
        ? await taskClient.registerTaskForApplicant({ task: input.task, ...input.intake }, { signal })
        : await taskClient.createTask(input.task, { signal });
      if (task?.number) {
        privateRetry.current = undefined;
        forgetRequest(input);
        draft?.setDescription((current) => current.trim() === input.task.description ? "" : current);
      }
      setSubmission(task?.number
        ? {
            status: "success", number: task.number, uuid: task.uuid, delegated: Boolean(input.intake),
            statusName, date: task.createdAt ? timestampDate(task.createdAt).toLocaleString("ru-RU") : undefined,
          }
        : { status: "retry", message: "Не удалось получить номер заявки. Повторите отправку." });
    } catch (error) {
      if (ConnectError.from(error).rawMessage === "task recipient changed") refreshRecipient();
      const result = rejectedSubmission(error, fields, signal.aborted, Boolean(input.intake));
      if (result.status === "stale" || result.status === "error") {
        forgetRequest(input);
      }
      setSubmission(result);
    } finally {
      inFlight.current = false;
    }
  }

  function retrySubmission() {
    const request = service.confidential ? privateRetry.current : getPendingRequest(serviceId) ?? restored;
    if (request) void send(request);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit || recipient?.status !== "ready" || form.status !== "ready" || inFlight.current) return;

    const element = event.currentTarget;
    const data = new FormData(element);
    // Keep a title in the retry payload. The server resolves automatic titles from the locked form.
    const title = service.confidential ? "Конфиденциальное обращение"
      : basic && basic.titleMode !== TaskTitleMode.MANUAL ? service.name
      : String(data.get("title") ?? "").trim();
    if (!title || title.includes("\0") || Array.from(title).length > 150) {
      setSubmission({
        status: "error",
        fieldName: "title",
        message: `Поле «${basic?.titleLabel || defaultTitleLabel}» должно содержать от 1 до 150 символов.`,
      });
      return;
    }
    const description = String(data.get("description") ?? "").trim();
    if (!basic?.descriptionHidden && service.descriptionRequired && !description) {
      setSubmission({ status: "error", fieldName: "description", message: `Заполните поле «${basic?.descriptionLabel || defaultDescriptionLabel}».` });
      return;
    }
    const roomId = roomField ? String(data.get(fieldName(roomField)) ?? "") : room?.id ?? "";
    if (roomField && !roomId && (booking || roomField.required || policy?.mode === ServiceRoomMode.ANY || policy?.mode === ServiceRoomMode.SELECTED)) {
      setSubmission({ status: "error", fieldName: fieldName(roomField), message: "Выберите помещение из справочника." });
      return;
    }
    let intake: TaskSubmission["intake"];
    if (delegated && intakeAccess === "allowed") {
      const applicantUuid = String(data.get("applicantUuid") ?? "");
      const channel = String(data.get("intakeChannel") ?? "").trim();
      const receivedAt = new Date(String(data.get("intakeReceivedAt") ?? ""));
      if (!applicantUuid) {
        setSubmission({ status: "error", fieldName: "applicantUuid", message: "Выберите сотрудника." });
        return;
      }
      if (!channel || Array.from(channel).length > 64 || channel.includes("\0")) {
        setSubmission({ status: "error", fieldName: "intakeChannel", message: "Укажите канал приёма от 1 до 64 символов." });
        return;
      }
      if (Number.isNaN(receivedAt.getTime()) || receivedAt.getTime() > Date.now()) {
        setSubmission({ status: "error", fieldName: "intakeReceivedAt", message: "Укажите дату и время приёма. Время приёма не может быть в будущем." });
        return;
      }
      intake = { applicantUuid, channel, receivedAt: timestampFromDate(receivedAt) };
    } else if (delegated) {
      setSubmission({ status: "error", message: "Для этой услуги требуется доступ регистратора. Проверьте права или выберите подачу от своего имени." });
      return;
    }

    const version = form.current.version;
    inFlight.current = true;
    setSubmission({ status: "sending" });
    const extra = await readExtraFields(element, data, fields);
    inFlight.current = false;
    if ("fieldName" in extra) {
      setSubmission({ status: "error", ...extra });
      return;
    }

    void send({
      task: create(CreateTaskRequestSchema, {
        serviceId,
        roomId,
        title,
        description,
        expectedQueueCode: recipient.code,
        formVersion: version,
        expectedConfidential: service.confidential ?? false,
        extraFields: extra.values,
        idempotencyKey: crypto.randomUUID(),
      }),
      intake,
    });
  }

  const half = fieldWidths(fields);
  const success = submission.status === "success";
  return (
    <DialogContent
      className={success ? "sm:max-w-xl" : requestDialog}
      showCloseButton={!sending}
      onInteractOutside={(event) => event.preventDefault()}
      onEscapeKeyDown={(event) => {
        if (inFlight.current) event.preventDefault();
      }}
    >
      <DialogHeader className={success ? undefined : requestHeader}>
        <DialogTitle className="text-xl font-semibold sm:text-2xl">
          {success ? "Заявка создана" : service.name}
        </DialogTitle>
        <DialogDescription className="wrap-anywhere" aria-live="polite">
          {success ? service.name : <>
            {room && !roomField && room.name + " · "}
            {waitingForApplicant ? "Выберите заявителя" : recipient?.status === "ready" && recipient.name
              ? "Получатель — " + recipient.name : recipient?.status === "waiting"
                ? "Получатель зависит от выбранного варианта" : "Подача заявки"}
          </>}
        </DialogDescription>
      </DialogHeader>

      {submission.status === "success" ? (
        <>
          <div role="status" className="rounded-xl bg-muted p-4">
            <dl className="grid gap-3">
              <div><dt>Номер заявки</dt><dd className="text-lg font-semibold text-success">{submission.number}</dd></div>
              {submission.date && <div><dt>Дата регистрации</dt><dd className="tabular-nums">{submission.date}</dd></div>}
              {submission.statusName && <div><dt>Статус</dt><dd className="font-medium">{submission.statusName}</dd></div>}
            </dl>
          </div>
          <DialogFooter>
            {submission.uuid && !submission.delegated && (
              <Button variant="outline" asChild>
                <Link to={generatePath(ROUTE.MY_TASK, { uuid: submission.uuid })}>Открыть заявку</Link>
              </Button>
            )}
            <DialogClose asChild><Button>Готово</Button></DialogClose>
          </DialogFooter>
        </>
      ) : (
        <form
          ref={formRef}
          aria-busy={sending || form.status === "loading"}
          className="flex min-h-0 flex-auto flex-col"
          noValidate
          onSubmit={submit}
          onInput={event => {
            const target = event.target;
            if (target instanceof HTMLInputElement && target.type === "file" && fieldError?.fieldName === target.name) {
              setSubmission({ status: "idle" });
            }
          }}
          onChange={(event) => {
            const target = event.target;
            if (target instanceof HTMLSelectElement) {
              const field = fields.find(f => f.type === FormFieldType.SINGLE_CHOICE && fieldName(f) === target.name);
              if (field) setSelected({ ...selected, [field.code]: target.value });
            }
            if (target instanceof HTMLElement && fieldError && target.getAttribute("name") === fieldError.fieldName) {
              setSubmission({ status: "idle" });
            }
          }}
        >
          <div className={requestBody}>
            {form.current && (
              <fieldset disabled={!canSubmit} className="grid min-w-0 gap-4">
                {!service.confidential && (intakeAccess === "allowed" || delegated) && (
                  <TaskToggleRow className="font-medium">
                    <input type="checkbox" disabled={service.registrationOnly} checked={delegated} onChange={({ target }) => {
                      setDelegated(target.checked);
                      if (fieldError) setSubmission({ status: "idle" });
                    }} />
                    Зарегистрировать за сотрудника
                  </TaskToggleRow>
                )}
                {delegated && intakeAccess === "allowed" && (
                  <TaskIntakeFields
                    serviceId={serviceId}
                    fieldError={fieldError}
                    selected={applicant}
                    setSelected={setApplicant}
                    initialChannel={restored?.intake?.channel}
                    initialReceivedAt={restored?.intake?.receivedAt}
                  />
                )}
                {!service.confidential && intakeAccess === "error" && (
                  <p className="text-sm text-muted-foreground">
                    Не удалось проверить доступ регистратора.{" "}
                    <Button type="button" variant="link" onClick={retryIntake}>Повторить</Button>
                  </p>
                )}
                {!waitingForApplicant && recipient?.status === "error" && (
                  <p role="alert" className="text-destructive">
                    {recipient.message}{" "}
                    <Button type="button" variant="link" onClick={refreshRecipient}>Проверить ещё раз</Button>
                  </p>
                )}
                {service.confidential && (
                  <p className="rounded-md bg-muted p-3 text-sm">
                    Ваше сообщение и файлы увидите только вы и назначенный специалист службы «{service.name}».
                    Диспетчер назначит специалиста без доступа к тексту и файлам.
                  </p>
                )}
                <TaskBasicInputs basic={basic} confidential={service.confidential} descriptionRequired={service.descriptionRequired}
                  title={restored?.task.title} description={restored?.task.description ?? draft?.description}
                  onDescription={draft?.setDescription} error={fieldError} />
                <div key={String(form.current.version)} className="grid min-w-0 gap-4 sm:grid-cols-2">
                  {fields.map((field, index) => {
                    const name = fieldName(field);
                    return (
                      <div key={field.code} className={half[index] ? "min-w-0" : "col-span-full min-w-0"}>
                        <TaskRequestField
                          {...calendar.props(field.code)}
                          field={field}
                          name={name}
                          roomPolicy={policy}
                          initialRoom={initialRoom}
                          onRoomChange={(_, id) => { calendar.setRoom(id); if (fieldError?.fieldName === name) setSubmission({ status: "idle" }); }}
                          defaultValue={
                            restoredFields && Object.hasOwn(restoredFields, field.code)
                              ? restoredFields[field.code]
                              : undefined
                          }
                          error={fieldError?.fieldName === name ? fieldError.message : undefined}
                        />
                        {booking?.date === field.code && calendar.summary}
                      </div>
                    );
                  })}
                </div>
              </fieldset>
            )}

            {form.status === "loading" && <p role="status">Загружаем форму…</p>}
            {form.status === "error" && (
              <p role="alert" className="text-destructive">Не удалось загрузить форму услуги.</p>
            )}
            {submission.status === "stale" && (
              <p role="alert">
                Форма услуги изменилась. После обновления заполните дополнительные поля заново.
                Проверьте основные поля перед отправкой.
              </p>
            )}
            {submission.status === "signedOut" && (
              <p role="alert" className="text-destructive">Сессия истекла. Войдите в портал снова.</p>
            )}
            {((submission.status === "error" && !fieldError) || submission.status === "retry") && (
              <p role="alert" className="text-destructive">{submission.message}</p>
            )}

          </div>
          <DialogFooter className={requestFooter}>
            <DialogClose asChild>
              <Button type="button" variant="ghost" disabled={sending}>Отмена</Button>
            </DialogClose>
            {(form.status === "error" || (form.status === "ready" && submission.status === "stale")) && (
              <Button type="button" onClick={reloadForm}>Обновить форму</Button>
            )}
            {submission.status === "retry" && (
              <Button type="button" onClick={retrySubmission}>
                Повторить отправку
              </Button>
            )}
            {submission.status === "signedOut" && (
              <Button type="button" onClick={() => signIn()}>Войти</Button>
            )}
            {((form.status === "ready" && (submission.status === "idle" || submission.status === "error")) ||
              sending) && (
              <Button type="submit" disabled={!canSubmit || recipient?.status !== "ready"}>
                {sending ? "Отправляем…" : "Отправить заявку"}
              </Button>
            )}
          </DialogFooter>
        </form>
      )}
    </DialogContent>
  );
}

function useTaskIntakeAccess(serviceId: bigint) {
  const [access, setAccess] = useState<"loading" | "allowed" | "denied" | "error">("loading");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    taskClient.listTaskApplicants({ serviceId }, { ...taskCallOptions, signal: controller.signal }).then(
      () => { if (!controller.signal.aborted) setAccess("allowed"); },
      (cause: unknown) => {
        if (controller.signal.aborted) return;
        const code = ConnectError.from(cause).code;
        setAccess(code === Code.PermissionDenied || code === Code.Unauthenticated ? "denied" : "error");
      },
    );
    return () => controller.abort();
  }, [serviceId, attempt]);

  return { access, retry: () => { setAccess("loading"); setAttempt((value) => value + 1); } };
}

function fieldName(field: FormField) {
  return `field-${field.code}`;
}

async function readExtraFields(form: HTMLFormElement, data: FormData, fields: FormField[]): Promise<{ values: JsonObject } | FieldError> {
  const extra: JsonObject = {};
  let attachmentBytes = 0;
  for (const field of fields) {
    if (field.type === FormFieldType.ROOM) continue; // Sent once in roomId.
    const name = fieldName(field);
    const error = (message: string): FieldError => ({ fieldName: name, message });
    const control = form.elements.namedItem(name);
    if (field.type === FormFieldType.ATTACHMENT) {
      const files = data.getAll(name).filter((file): file is File => file instanceof File && !!file.name);
      if (files.length === 0) {
        if (field.required) return error("Прикрепите хотя бы один файл.");
        continue;
      }
      if (field.settings.case !== "attachment") return error("Настройки вложения недоступны.");
      const { maxFiles } = field.settings.value;
      if (files.length > maxFiles) return error(`Можно прикрепить не больше ${maxFiles} файлов.`);
      for (const file of files) {
        if (!file.size) return error(`Файл «${file.name}» пустой.`);
        attachmentBytes += file.size;
        if (attachmentBytes > maxTaskAttachmentBytes) return error("Общий размер вложений превышает 5 МБ.");
      }
      try {
        extra[field.code] = await Promise.all(files.map(readAttachment));
      } catch {
        return error("Не удалось прочитать файлы. Выберите их заново.");
      }
      continue;
    }
    if (control instanceof HTMLInputElement && control.validity.badInput) {
      return error(field.type === FormFieldType.NUMBER ? "Введите число." : "Укажите корректную дату.");
    }
    const values = data.getAll(name).map(String).filter(Boolean);
    if (values.length === 0) {
      if (field.required) {
        return error(field.type === FormFieldType.MULTIPLE_CHOICE
          ? "Выберите хотя бы один вариант."
          : "Заполните это поле.");
      }
      continue;
    }

    const [value] = values;
    switch (field.type) {
      case FormFieldType.MULTIPLE_CHOICE:
        extra[field.code] = values;
        break;
      case FormFieldType.BOOLEAN:
        extra[field.code] = value === "true";
        break;
      case FormFieldType.NUMBER: {
        const number = Number(value);
        if (!Number.isFinite(number)) return error("Введите число.");
        if (field.settings.case === "number") {
          const { min, max } = field.settings.value;
          if (min !== undefined && number < min) return error(`Введите число не меньше ${min}.`);
          if (max !== undefined && number > max) return error(`Введите число не больше ${max}.`);
        }
        extra[field.code] = number;
        break;
      }
      case FormFieldType.TIME: {
        if (!/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(value)) return error("Укажите время в формате ЧЧ:ММ.");
        if (field.afterTimeField) {
          const start = String(data.get("field-" + field.afterTimeField) ?? "");
          if (!start || value <= start) return error("Время окончания должно быть позже начала в тот же день.");
        }
        extra[field.code] = value;
        break;
      }
      case FormFieldType.DATE:
        if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
          return error("Укажите дату в формате ГГГГ-ММ-ДД.");
        }
        extra[field.code] = value;
        break;
      case FormFieldType.SHORT_TEXT:
      case FormFieldType.LONG_TEXT:
        if (field.required && !value.trim()) return error("Заполните это поле.");
        if (field.settings.case === "text" && Array.from(value).length > field.settings.value.maxLength) {
          return error(`Сократите текст до ${field.settings.value.maxLength} симв.`);
        }
        extra[field.code] = value;
        break;
      case FormFieldType.SINGLE_CHOICE:
        extra[field.code] = value;
        break;
    }
  }
  return { values: extra };
}

function rejectedSubmission(
  error: unknown,
  fields: FormField[],
  timedOut: boolean,
  delegated: boolean,
): SubmissionState {
  const { code, rawMessage } = ConnectError.from(error);
  switch (timedOut ? Code.DeadlineExceeded : code) {
    case Code.Unauthenticated:
      return { status: "signedOut" };
    case Code.PermissionDenied:
      return {
        status: "error",
        message: delegated
          ? "Проверьте право регистрации и доступ выбранного заявителя к услуге."
          : "Проверьте, что профиль активен и услуга доступна вашей роли.",
      };
    case Code.InvalidArgument: {
      const fieldCode = /\bfield "([a-z0-9_-]+)"/.exec(rawMessage)?.[1];
      const field = fields.find(({ code }) => code === fieldCode);
      if (field) {
        return {
          status: "error",
          fieldName: fieldName(field),
          message: field.type === FormFieldType.ATTACHMENT
            ? "Проверьте формат, размер и имена прикреплённых файлов."
            : "Проверьте значение поля.",
        };
      }
      return { status: "error", message: "Проверьте заполнение полей заявки." };
    }
    case Code.Aborted:
      return { status: "stale" };
    case Code.AlreadyExists:
      return {
        status: "error",
        message: "Ключ отправки уже использован для другой заявки. Проверьте данные и отправьте заявку снова.",
      };
    case Code.FailedPrecondition:
      if (rawMessage === "task description required") {
        return { status: "error", fieldName: "description", message: "Заполните обязательное поле." };
      }
      if (rawMessage === "task recipient changed") {
        return { status: "error", message: "Получатель изменился. Проверьте его и отправьте заявку ещё раз." };
      }
      if (rawMessage === "required route unavailable") {
        return { status: "error", message: "Заявка не отправлена. Не удалось определить получателя. Обратитесь к администратору услуги." };
      }
      if (rawMessage === "service confidentiality changed") {
        return { status: "error", message: "Режим конфиденциальности изменился. Заявка не отправлена. Обновите страницу и проверьте условия подачи." };
      }
      return {
        status: "error",
        message: rawMessage.toLowerCase().includes("помещени") ? rawMessage : "Услуга или направление отключены либо для услуги требуется настроить начальный статус и приоритет.",
      };
    case Code.NotFound:
      if (delegated) return { status: "error", message: "Услуга или активный профиль сотрудника больше недоступны." };
      return { status: "error", message: "Услуга больше недоступна." };
    case Code.Unavailable:
      return {
        status: "retry",
        message: "Сервис временно недоступен. Попробуйте повторить отправку.",
      };
    case Code.DeadlineExceeded:
      return {
        status: "retry",
        message: "Ответ не пришёл вовремя. Повторите отправку, чтобы получить номер заявки.",
      };
    default:
      return {
        status: "retry",
        message: "Не удалось подтвердить создание заявки. Попробуйте повторить отправку.",
      };
  }
}
