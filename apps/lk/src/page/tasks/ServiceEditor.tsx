import { bookingFields, bookingHint, bookingProblem, usesBooking } from "./booking-mapping";
import { useUserProvider } from "@/widgets/session";
import { newCode } from "./service-code";
import { readServiceDraft, serviceDraftKey, steps, useSaveServiceDraft } from "./service-draft";
import { DocumentTemplates, LinkServicePdf, PdfTemplatePicker, type PdfChoice } from "./document-templates";
import { create } from "@bufbuild/protobuf";
import { Input } from "@/shared/ui/input";
import { toast } from "sonner";
import { ServiceOverview, BackLink, Preview, PreviewDialog } from "./service-overview";
import {
  audiences, deliverySummary, duration, formSummary, journalRestriction, journalSettings, sections,
  type CertificateDelivery, type Section,
} from "./service-summary";
import { ServiceBasicFields } from "./service-basic-fields";
import { previewTitle, titleProblem } from "./service-title";

import { DirectionAccess } from "./direction-access";
import { TaskToggleRow } from "@/features/tasks/task-toggle-row";
import { FormFieldType, TaskBasicFieldsSchema, TaskTitleMode } from "@fesmu/contract/tasks/entity/service_form_pb";
import { WorkflowStageSchema, type WorkflowStage } from "@fesmu/contract/tasks/service/service_routes_service_pb";
import { WorkflowDraft, WorkflowEditor } from "./workflow-editor";
import { Code, ConnectError } from "@connectrpc/connect";
import { ArrowLeftIcon, EyeIcon, EyeOffIcon, PencilIcon } from "lucide-react";
import { useCallback, useMemo, useReducer, useRef, useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate, useParams, useSearchParams } from "react-router";
import {
  listTaskDirections,
  listTaskPriorities,
  listTaskQueues,
  listTaskStatuses,
  taskCallOptions,
  taskCatalog,
} from "@/features/tasks/api";
import { ROUTE } from "@/shared/config/path";
import { Button } from "@/shared/ui/button";
import { Switch } from "@/shared/ui/switch";
import { Textarea } from "@/shared/ui/textarea";
import { DictionaryData, SaveButton, dictionaryCard, dictionaryPage, selectClass } from "./dictionary-shared";
import { ServiceRouteFields } from "./service-routing";
import { useIsMobile } from "@/shared/hooks/use-mobile";
import { ServiceFormFields } from "./service-configuration-fields";
import { disputeReturnStatuses, transitionProblem, resolveNewTransitions, type TransitionDrafts } from "./service-transition-settings";
import { DeadlineFields, ServiceTransitions } from "./service-transitions";
import { AutoPrioritySettings } from "./auto-priority-settings";
import { ServiceRoomsSettings } from "./service-rooms-settings";
import { ServiceWorkflowSettings } from "./service-workflow-settings";

const attachmentMimeType = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/([a-z0-9][a-z0-9!#$&^_.+-]*|\*)$/;

async function loadConfiguration(id: bigint | undefined, signal: AbortSignal) {
  const [directions, statuses, priorities, queues, configuration] = await Promise.all([
    listTaskDirections(signal),
    listTaskStatuses(signal),
    listTaskPriorities(signal),
    listTaskQueues(signal),
    id === undefined
      ? undefined
      : taskCatalog
          .getServiceConfiguration({ serviceId: id }, { ...taskCallOptions, signal })
          .catch((error: unknown) => {
            if (ConnectError.from(error).code !== Code.NotFound) throw error;
            return undefined;
          }),
  ]);
  return { directions, statuses, priorities, queues, configuration };
}

export type EditorData = Awaited<ReturnType<typeof loadConfiguration>>;

const fieldLabel = "grid min-w-0 gap-1.5 text-sm font-medium";

export default function TaskServiceEditor() {
  const user = useUserProvider(state => state.user?.uuid);
  const { serviceId } = useParams();
  const [params] = useSearchParams();
  const creating = serviceId === undefined;
  const [freshId] = useState(() => newCode("draft-"));
  const draftId = params.get("draft");
  const source = serviceId ?? params.get("copy");
  const id = source && /^[1-9]\d{0,18}$/.test(source) ? BigInt(source) : undefined;
  const invalid = source != null && (!id || id > 9223372036854775807n);
  const edit = params.get("edit");
  const template = params.get("template") ?? "";
  const templateId = /^[1-9]\d{0,18}$/.test(template) && BigInt(template) <= 9223372036854775807n
    ? BigInt(template) : undefined;
  const section = edit && Object.hasOwn(sections, edit) ? (edit as Section) : undefined;
  const load = useCallback((signal: AbortSignal) => loadConfiguration(id, signal), [id]);
  const [revision, reload] = useReducer((x) => x + 1, 0);
  if (creating && !invalid && !/^(legacy|draft-[a-f0-9]{24})$/.test(draftId ?? "")) {
    const query = new URLSearchParams(params);
    query.set("draft", freshId);
    return <Navigate replace to={"?" + query} />;
  }
  return (
    <div className={dictionaryPage}>
      <div className="mx-auto max-w-[60rem]">
        {invalid ? (
          <p className={dictionaryCard}>Услуга не найдена.</p>
        ) : (
          <DictionaryData key={[source, creating, section, revision].join(":")} load={load}>
            {(data) => {
              const c = data.configuration;
              const service = c?.service;
              if (id && !service) return <p className={dictionaryCard}>Услуга не найдена.</p>;
              if (creating && !data.directions.length)
                return (
                  <div className={dictionaryCard}>
                    <p className="mb-3">Сначала добавьте направление.</p>
                    <Button asChild variant="outline">
                      <Link to={ROUTE.TASK_DICTIONARIES + "?tab=directions"}>К направлениям</Link>
                    </Button>
                  </div>
                );
              if (creating) {
                const draftKey = user && draftId ? serviceDraftKey(user, source, draftId) : undefined;
                return <EditorForm key={draftKey} data={data} reload={reload} draftKey={draftKey} />;
              }
              if (!service || !section) return <ServiceOverview data={data} />;
              if (service.certificateJournal && ["form", "stages", "rooms", "review", "priority"].includes(section)) {
                return <Navigate replace to="?edit=result" />;
              }
              const path = ROUTE.TASK_SERVICE_EDIT.replace(":serviceId", String(id));
              return (
                <div className="grid gap-5">
                  <header className="flex items-start gap-3">
                    <BackLink to={path} label="К услуге" />
                    <div className="min-w-0 wrap-anywhere">
                      <p className="text-sm text-muted-foreground">{service.name}</p>
                      <h1 className="text-2xl font-semibold">{sections[section]}</h1>
                    </div>
                  </header>
                  {section === "access" ? (
                    <section className={dictionaryCard}>
                      <p className="mb-4 text-sm">
                        Права действуют для всех услуг направления «
                        {data.directions.find((d) => d.id === service.directionId)?.name}».
                      </p>
                      <DirectionAccess key={String(service.directionId)} directionId={service.directionId} />
                    </section>
                  ) : section === "stages" ? (
                    <WorkflowEditor
                      defaultQueue={data.queues.find(q => q.active && q.directionId === service.directionId &&
                        q.code === c?.routes.find(r => r.active !== false && !r.applicantDepartmentId)?.queueId)?.name}
                      directionId={service.directionId}
                      directions={data.directions}
                      serviceId={service.id}
                      statuses={data.statuses}
                      queues={data.queues}
                      fields={c?.form?.fields ?? []}
                    />
                  ) : section === "priority" ? (
                    <AutoPrioritySettings
                      serviceId={service.id}
                      fields={c?.form?.fields ?? []}
                      priorities={data.priorities}
                    />
                  ) : section === "rooms" ? (
                    <ServiceRoomsSettings
                      serviceId={service.id}
                      inline={!!c?.form?.fields.some((f) => f.type === FormFieldType.ROOM)}
                    />
                  ) : section === "review" ? (
                    <ServiceWorkflowSettings
                      serviceId={service.id}
                      statuses={data.statuses}
                      returnStatuses={disputeReturnStatuses(data.statuses, c?.processing)}
                    />
                  ) : section === "templates" ? (
                    <DocumentTemplates serviceId={service.id} templateId={templateId} />
                  ) : section === "result" ? (
                    <div className={dictionaryCard + " grid justify-items-start gap-4 wrap-anywhere"}>
                      <h2 className="text-xl font-semibold">
                        {service.certificateJournal
                          ? "Регистрация в журнале справок"
                          : c?.pdfTemplate
                            ? "PDF · " + c.pdfTemplate
                            : "Ответ в карточке заявки"}
                      </h2>
                      <LinkServicePdf config={c} />
                      <Button asChild variant="outline">
                        <Link to="?edit=templates">Открыть шаблоны документов</Link>
                      </Button>
                      {!service.certificateJournal && <>
                        <p className="mt-2 w-full border-t pt-4">
                          {c?.reviewEnabled ? "Результат проходит проверку." : "Проверка результата отключена."}
                        </p>
                        <Link className="text-primary underline" to="?edit=review">
                          Настроить проверку и оспаривание
                        </Link>
                      </>}
                    </div>
                  ) : (
                    <EditorForm data={data} edit={section} reload={reload} />
                  )}
                </div>
              );
            }}
          </DictionaryData>
        )}
      </div>
    </div>
  );
}

function EditorForm({ data, edit, reload, draftKey }: {
  data: EditorData; edit?: Section; reload: () => void; draftKey?: string;
}) {
  const [draft] = useState(() => readServiceDraft(draftKey, steps.length));
  const navigate = useNavigate();
  const [step, setStep] = useState(draft?.step ?? 0);
  const current = edit ?? steps[step][0];
  const { directions, statuses, priorities, configuration } = data;
  const service = configuration?.service;
  const path = edit ? ROUTE.TASK_SERVICE_EDIT.replace(":serviceId", String(service?.id)) : ROUTE.TASK_DICTIONARIES;
  const [info, setInfo] = useState(() => draft?.info ?? ({
    name: edit ? (service?.name ?? "") : service ? "Копия · " + service.name.slice(0, 141) : "",
    directionId: service?.directionId ?? 0n,
    code: edit ? (service?.code ?? "") : "service-" + crypto.getRandomValues(new Uint32Array(1))[0].toString(16),
    description: service?.description ?? "",
    sortOrder: String(service?.sortOrder ?? 0),
    applicantRole: service?.applicantRole || "all",
    active: edit ? !!service?.active : !service,
  }));
  const patch = (change: Partial<typeof info>) => setInfo({ ...info, ...change });
  const [pdfTemplate, setPdfTemplate] = useState<PdfChoice | undefined>(draft?.pdfTemplate);
  const [delivery, setDelivery] = useState<CertificateDelivery | undefined>(draft?.delivery);
  const [next, setNext] = useState<"card" | "pdf">(draft?.next ?? (!edit && configuration?.pdfTemplate ? "pdf" : "card"));
  const [stages, setStages] = useState(draft?.stages ?? (!edit && !!configuration?.stageNames.length));
  const [workflow, setWorkflow] = useState<WorkflowStage[]>(() => draft?.workflow ?? [
    create(WorkflowStageSchema, {
      code: "stage-1",
      actions: [
        { code: "transfer", name: "Передать дальше", transition: { case: "nextStageCode", value: "stage-2" } },
      ],
    }),
    create(WorkflowStageSchema, {
      code: "stage-2",
      actions: [{ code: "finish", name: "Завершить", transition: { case: "closeStatusId", value: 0n } }],
    }),
  ]);
  const [returned, setReturned] = useState(draft?.returned ?? false);
  const heading = useRef<HTMLHeadingElement>(null);
  function move(index: number) {
    setError("");
    setPreviewRoom(undefined);
    setStep(index);
    requestAnimationFrame(() => {
      heading.current?.focus({ preventScroll: true });
      heading.current?.scrollIntoView({ block: "start" });
    });
  }
  const [confidential, setConfidential] = useState(draft?.confidential ?? service?.confidential ?? false);
  const requiredRoute = service?.requiredRoute ?? false;
  const defaults = configuration?.settings;
  const [basic, setBasic] = useState(() => draft?.basic ?? configuration?.form?.basic ?? create(TaskBasicFieldsSchema));
  const [descriptionRequired, setDescriptionRequired] = useState(draft?.descriptionRequired ?? service?.descriptionRequired ?? false);
  const effective = confidential
    ? { ...basic, titleMode: TaskTitleMode.MANUAL, titleLabel: "", titleHint: "" }
    : basic;
  const [fields, setFields] = useState(draft?.fields ?? configuration?.form?.fields ?? []);
  const titleError = titleProblem(effective, fields);
  const [queues, setQueues] = useState(data.queues);
  const [routes, setRoutes] = useState(() => draft?.routes ??
    (configuration?.routes ?? []).map(({ applicantDepartmentId, queueId, active }, index) => ({
      key: String(index),
      applicantDepartmentId,
      queueId,
      active: active !== false,
    })),
  );
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [pending, setPending] = useState(false);
  const [selectedInitialStatusId, setSelectedInitialStatusId] = useState(draft?.selectedInitialStatusId ?? defaults?.initialStatusId ?? 0n);
  const [priority, setPriority] = useState(draft?.priority ?? defaults?.defaultPriorityId ?? 0n);
  const processing = configuration?.processing;
  const [transitionDrafts, setTransitionDrafts] = useState<TransitionDrafts>(draft?.transitionDrafts ?? {
    start: processing?.start && {
      fromStatusId:
        processing.start.fromStatusId === defaults?.initialStatusId ? undefined : processing.start.fromStatusId,
      toStatusId: processing.start.toStatusId,
    },
    complete: processing?.complete && {
      fromStatusId:
        processing.complete.fromStatusId === (processing.start?.toStatusId ?? defaults?.initialStatusId)
          ? undefined
          : processing.complete.fromStatusId,
      toStatusId: processing.complete.toStatusId,
    },
  });
  const stagePDF = stages && workflow.some((stage) => stage.actions.some((action) => action.issueResultPdf));
  const wantsPDF = !edit && (stagePDF || next === "pdf");
  const registration = edit ? (service?.certificateJournal ? service : undefined) : wantsPDF ? delivery : undefined;
  const journal = !!registration;
  const transitionValues = resolveNewTransitions(journal ? { start: transitionDrafts.start } : transitionDrafts, selectedInitialStatusId);
  const [deadline, setDeadline] = useState(() => {
    if (draft) return draft.deadline;
    const minutes = processing?.completionMinutes ?? 0;
    const unit = minutes === 0 ? 60 : minutes % 1440 === 0 ? 1440 : minutes % 60 === 0 ? 60 : 1;
    return {
      amount: String(minutes / unit),
      unit,
      inherit: (processing?.warningHours ?? -1) < 0,
      warning: String(Math.max(0, processing?.warningHours ?? 0)),
      overdue: !!processing?.notifyOverdue,
    };
  });
  const completionMinutes = Number(deadline.amount) * deadline.unit;
  const localQueues = queues.filter(q => q.directionId === info.directionId);
  const activeQueues = routes
    .filter((r) => r.active)
    .map((r) => localQueues.find((q) => q.code === r.queueId && q.active));
  const { name, directionId, description } = info;
  const mobile = useIsMobile();
  const [previewVisible, setPreviewVisible] = useState(!mobile);
  const previewButton = useRef<HTMLButtonElement>(null);
  const toggleLabel = previewVisible ? "Скрыть предпросмотр" : "Показать предпросмотр";
  const previewToggle = (
    <Button
      ref={previewButton}
      type="button"
      variant={previewVisible ? "ghost" : "outline"}
      aria-expanded={previewVisible}
      aria-controls="task-service-check"
      title={toggleLabel}
      aria-label={toggleLabel}
      className="shrink-0 scroll-mt-24 px-3 text-primary"
      onClick={() => {
        setPreviewVisible(!previewVisible);
        requestAnimationFrame(() => previewButton.current?.focus());
      }}
    >
      {previewVisible ? <EyeOffIcon /> : <EyeIcon />}
      {!previewVisible && <span className="hidden @min-[28rem]/page:inline">Предпросмотр</span>}
    </Button>
  );
  const [previewRoom, setPreviewRoom] = useState<{ code: string; name?: string }>();
  const restriction = journalRestriction({ applicantRole: info.applicantRole, confidential, descriptionRequired }, stages, fields.length);
  const booking = (edit ? configuration?.form?.booking : stages && usesBooking(workflow)) ? bookingFields(fields) : undefined;
  const preview = {
    delivery: registration,
    name,
    description,
    confidential,
    basic,
    fields,
    booking,
    descriptionRequired,
    roomPolicy: edit ? configuration?.roomPolicy : undefined,
  };
  const departmentRouting = stages && workflow[0]?.routeByDepartment;
  const hasWorkflow = edit ? !!configuration?.stageNames.length : stages;
  const defaultsActive = routes.filter((r) => r.active && !r.applicantDepartmentId);
  const hasDefault =
    defaultsActive.length === 1 && localQueues.some((q) => q.active && q.code === defaultsActive[0].queueId);
  const needsQueue = !hasWorkflow && !hasDefault;
  const initialStatus = stages ? workflow[0]?.statusId : selectedInitialStatusId;
  const warnings = [
    !directions.some((d) => d.active && d.id === directionId) && "Выберите активное направление",
    (!initialStatus || !priority) && "Без начального статуса и приоритета заявки подать нельзя",
    !journal && !hasWorkflow && !transitionValues.complete.toStatusId && "Не выбран статус завершения",
    needsQueue && "Для включения услуги выберите одну активную очередь по умолчанию",
  ].filter(Boolean);
  const afterCreation = wantsPDF && !journal;
  const [activationChoice, setActivationChoice] = useState<boolean | undefined>(draft?.activationChoice);
  const snapshot = useMemo(() => ({
    step, returned, info, confidential, descriptionRequired, basic, fields, stages, workflow, routes,
    priority, selectedInitialStatusId, transitionDrafts, deadline, next, pdfTemplate, delivery, activationChoice,
  }), [
    step, returned, info, confidential, descriptionRequired, basic, fields, stages, workflow, routes,
    priority, selectedInitialStatusId, transitionDrafts, deadline, next, pdfTemplate, delivery, activationChoice,
  ]);
  const clearDraft = useSaveServiceDraft(draftKey, snapshot);
  const incomplete = needsQueue || (journal && (!initialStatus || !priority));
  const active =
    !afterCreation &&
    (edit ? info.active : !incomplete && (activationChoice ?? (info.active && !warnings.length)));
  function problem() {
    if (current === "form" && edit && configuration?.form?.booking && !booking) return bookingHint;
    if (stages && (current === "routes" || current === "check")) {
      const problem = bookingProblem(fields, workflow);
      if (problem) return problem;
    }
    if ((current === "result" || current === "check") && wantsPDF && registration) {
      if (!pdfTemplate?.publishedVersionId) return "Для журнала справок выберите опубликованный шаблон.";
      if (restriction) return restriction;
      if (!registration.paper && !registration.electronic) return "Выберите хотя бы один способ получения справки.";
    }
    if (current === "info" && (!name.trim() || !directionId)) return "Укажите название и направление.";
    if (current === "process") {
      if (stages && !priority) return "Выберите приоритет для новых заявок.";
      if (!stages && !!selectedInitialStatusId !== !!priority) return "Выберите начальный статус и приоритет.";
      const issue = !stages && transitionProblem(transitionValues, statuses);
      if (issue) return issue;
    }
    if (current === "form") {
      if (titleError) return titleError;
      if (fields.some((field) => !field.name.trim())) return "Заполните названия полей.";
      if (
        fields.some(
          ({ settings }) =>
            settings.case === "choice" &&
            (!settings.value.options.length || settings.value.options.some(({ name }) => !name.trim())),
        )
      ) {
        return "Добавьте и заполните варианты для каждого списка значений.";
      }
      for (const field of fields) {
        if (
          field.afterTimeField &&
          !fields.some(
            (f) => f.code === field.afterTimeField && f.type === FormFieldType.TIME && !f.afterTimeField,
          )
        )
          return "Заново выберите начало интервала для поля «" + field.name + "».";
      }
      for (const { name, settings } of fields) {
        if (settings.case === "number") {
          const { min, max } = settings.value;
          if (min !== undefined && max !== undefined && min > max) {
            return `В поле «${name}» минимум должен быть не больше максимума.`;
          }
        }
        if (settings.case === "attachment") {
          const { allowedMimeTypes } = settings.value;
          if (!allowedMimeTypes.length) return `Выберите хотя бы один формат файла для поля «${name}».`;
          if (
            new Set(allowedMimeTypes).size !== allowedMimeTypes.length ||
            allowedMimeTypes.some((type) => !attachmentMimeType.test(type))
          ) {
            return `Проверьте выбранные форматы файлов для поля «${name}».`;
          }
        }
      }
    }
    if (current === "routes" && stages) {
      if (workflow.length < 2) return "Для нескольких этапов добавьте как минимум два этапа.";
      if (
        workflow.some(
          (stage) =>
            !stage.name.trim() ||
            !stage.statusId ||
            (!stage.routeByDepartment && !queues.some(q => q.code === stage.queueCode && q.active && directions.some(d => d.active && d.id === q.directionId))) ||
            !stage.actions.length,
        )
      )
        return "Укажите название, очередь, статус и хотя бы одно действие для каждого этапа.";
      if (
        !workflow.some((stage) =>
          stage.actions.some((a) => a.transition.case === "closeStatusId" && a.transition.value),
        )
      )
        return "Добавьте действие, которое завершает заявку, и выберите итоговый статус.";
    }
    if (current === "routes" && (!stages || departmentRouting)) {
      if (departmentRouting && !hasDefault) return "Выберите одну активную общую очередь для первого этапа.";
      if (departmentRouting) {
        const keys = routes.filter(r => r.active).map(r => r.applicantDepartmentId.trim());
        if (new Set(keys).size !== keys.length) return "Оставьте одно активное правило на подразделение.";
      }
      if (activeQueues.some((q) => !q)) return "Выберите активные очереди.";
      if (routes.some(({ queueId }) => !queueId.trim())) return "Выберите очередь для каждого правила.";
      const routeKeys = routes.map(({ queueId, applicantDepartmentId }) =>
        JSON.stringify([applicantDepartmentId.trim(), queueId.trim()]),
      );
      if (new Set(routeKeys).size !== routes.length) return "Удалите повторяющиеся правила.";
    }
    return "";
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || conflict) return;
    if (current === "routes" && stages) {
      event.currentTarget.querySelectorAll<HTMLDetailsElement>("details[data-missing-action]").forEach(panel => {
        panel.open = true;
      });
    }
    const message = problem();
    if (message) return setError(message);
    if (!edit && current !== "check") {
      move(returned && current !== "process" && current !== "form" ? steps.length - 1 : step + 1);
      setReturned(false);
      return;
    }
    const { start, complete } = transitionValues;
    const input = {
      service: {
        ...info,
        ...journalSettings(registration),
        id: edit ? service?.id : 0n,
        name: name.trim(),
        description: description.trim(),
        sortOrder: Number(info.sortOrder),
        confidential,
        requiredRoute,
        descriptionRequired,
        active,
      },
      form: {
        fields,
        basic: {
          ...effective,
          titleParts: effective.titleMode === TaskTitleMode.TEMPLATE ? effective.titleParts : [],
        },
      },
      settings: initialStatus ? { initialStatusId: initialStatus, defaultPriorityId: priority } : undefined,
      processing:
        !edit || edit === "process" || edit === "deadline"
          ? {
              start: !stages && start.toStatusId ? start : undefined,
              complete: journal && edit === "deadline" ? processing?.complete : !stages && complete.toStatusId ? complete : undefined,
              completionMinutes,
              warningHours: deadline.inherit ? -1 : Number(deadline.warning),
              notifyOverdue: deadline.overdue,
            }
          : undefined,
      initialStages: stages ? workflow : [],
      routes: stages && !departmentRouting
        ? []
        : routes.map(({ applicantDepartmentId, queueId, active }) => ({
            applicantDepartmentId,
            queueId,
            active,
          })),
      initialPdfTemplate: wantsPDF && pdfTemplate
        ? { id: pdfTemplate.id, revision: pdfTemplate.revision,
            publishedVersionId: journal ? pdfTemplate.publishedVersionId : undefined } : undefined,
      expectedVersion: edit ? configuration?.version : "",
    };
    setPending(true);
    setError("");
    try {
      const { serviceId } = await taskCatalog.saveServiceConfiguration(input, taskCallOptions);
      clearDraft();
      toast.success(edit ? "Изменения сохранены" : active ? "Услуга создана" : "Услуга создана и отключена");
      const destination = pdfTemplate ? "?edit=templates&template=" + pdfTemplate.id : "?edit=result";
      navigate(
        ROUTE.TASK_SERVICE_EDIT.replace(":serviceId", String(serviceId)) + (afterCreation ? destination : ""),
        { replace: true },
      );
    } catch (cause) {
      const code = ConnectError.from(cause).code;
      if (code === Code.Aborted && input.initialPdfTemplate) {
        setPdfTemplate(undefined);
        setDelivery(undefined);
        move(steps.findIndex(([key]) => key === "result"));
        setError("Шаблон изменился или больше недоступен. Выберите его заново.");
      } else if (code === Code.Aborted) {
        setConflict(true);
      } else if (code === Code.FailedPrecondition) {
        try {
          const updatedQueues = await listTaskQueues(AbortSignal.timeout(15000));
          setQueues(updatedQueues);
          const invalidRoute = routes.some(
            (route) => route.active && !updatedQueues.some(({ code, active }) => active && code === route.queueId),
          );
          setError(
            invalidRoute
              ? "Выберите активную очередь для каждого включённого правила."
              : "Проверьте доступность направления, начального статуса и приоритета, затем повторите сохранение.",
          );
        } catch {
          setError("Не удалось обновить список очередей. Повторите сохранение, чтобы загрузить список ещё раз.");
        }
      } else {
        setError(journal && code === Code.InvalidArgument ? ConnectError.from(cause).rawMessage : saveError(cause));
      }
    } finally {
      setPending(false);
    }
  }

  const status = (id: bigint) => statuses.find((s) => s.id === id)?.name;
  const review = [
    [
      name,
      directions.find((d) => d.id === directionId)?.name,
      audiences[info.applicantRole as keyof typeof audiences],
      confidential && "Конфиденциально",
    ]
      .filter(Boolean)
      .join(" · "),
    journal ? "Форма заказа справки" : formSummary(basic, confidential, fields, descriptionRequired),
    stages
      ? "Несколько этапов"
      : [
          "Один этап",
          status(selectedInitialStatusId),
          status(transitionValues.start.toStatusId),
          !journal && status(transitionValues.complete.toStatusId),
        ]
          .filter(Boolean)
          .join(" → "),
    stages
      ? workflow
          .map(
            (stage) =>
              stage.name + " · " + (stage.routeByDepartment ? "По подразделению заявителя" : queues.find((q) => q.code === stage.queueCode)?.name ?? "Очередь недоступна"),
          )
          .join(" / ")
      : activeQueues.map((q) => q?.name).join(", ") || "Очередь не выбрана",
    [
      duration(completionMinutes),
      wantsPDF ? (pdfTemplate ? "PDF · " + pdfTemplate.title : "Подключить PDF после создания") : "Ответ в карточке заявки",
      registration && "Журнал справок · " + deliverySummary(registration),
    ]
      .filter(Boolean)
      .join(" · "),
  ];
  const activation = (
    <TaskToggleRow>
      <Switch
        checked={active}
        disabled={incomplete && !active}
        onCheckedChange={(checked) => (edit ? patch({ active: checked }) : setActivationChoice(checked))}
      />
      {edit ? "Услуга активна" : "Включить услугу сразу после создания"}
    </TaskToggleRow>
  );
  const action = edit
    ? "Сохранить"
    : current !== "check"
      ? returned && current !== "process" && current !== "form"
        ? "К проверке"
        : "Далее"
      : afterCreation
        ? pdfTemplate ? "Создать и открыть шаблон" : "Создать и настроить"
        : active
          ? "Создать и включить"
          : "Создать отключённой";
  return (
    <div className="grid gap-4">
      {!edit && (
        <header className="grid gap-3">
          <div className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
            <Link className="flex items-center gap-2 hover:underline" to={path}>
              <ArrowLeftIcon className="size-4" />К услугам
            </Link>
            <span>
              Новая услуга · Шаг {step + 1} из {steps.length}
            </span>
          </div>
          <div className="flex gap-1">
            {steps.map(([key], i) => (
              <span key={key} className={"h-1 flex-1 rounded-full " + (i <= step ? "bg-primary" : "bg-muted")} />
            ))}
          </div>
          <h1 ref={heading} tabIndex={-1} className="scroll-mt-32 text-2xl font-semibold outline-none">
            {current === "routes" && stages ? "Этапы и действия" : steps[step][1]}
          </h1>
        </header>
      )}
      <div
        className={
          current === "form" && previewVisible
            ? "grid min-w-0 items-start gap-4 @min-[54rem]/page:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]"
            : ""
        }
      >
        <form className="min-w-0" id="service-edit" onSubmit={submit}>
          <fieldset className="grid min-w-0 gap-4" disabled={pending || conflict}>
            {current === "info" && (
              <>
                {!edit && service && (
                  <p className="rounded-xl bg-muted p-3 text-sm wrap-anywhere">
                    Из «{service.name}» перенесены основные сведения, форма, очереди, статусы и срок с
                    напоминаниями. Права определяет направление. Этапы, ограничения помещений, шаблоны и
                    дополнительные правила нужно настроить заново.
                  </p>
                )}
                <section className={dictionaryCard + " grid gap-4"}>
                  <label className={fieldLabel}>
                    Название услуги
                    <Input
                      value={name}
                      onChange={(e) => patch({ name: e.target.value })}
                      required
                      maxLength={150}
                      placeholder="Например, ремонт компьютера"
                    />
                  </label>
                  <label className={fieldLabel}>
                    Описание для заявителя
                    <Textarea
                      value={description}
                      onChange={(e) => patch({ description: e.target.value })}
                      placeholder="Расскажите, в каких случаях подавать заявку и что указать в ней."
                    />
                  </label>
                  <div className="grid gap-4 @min-[40rem]/page:grid-cols-2">
                    <DefaultSelect
                      name="directionId"
                      label="Направление"
                      options={directions}
                      selected={directionId}
                      onChange={(directionId) => {
                        if (directionId !== info.directionId && routes.length) {
                          if (edit) {
                            setError("Сначала удалите маршруты услуги в разделе «Кто обрабатывает заявки».");
                            return;
                          }
                          if (!window.confirm("При смене направления придётся заново выбрать очереди и настроить правила для подразделений. Продолжить?")) return;
                          setRoutes([]);
                        }
                        patch({ directionId });
                      }}
                    />
                    <label className={fieldLabel}>
                      Кто может подать заявку
                      <select
                        className={selectClass}
                        disabled={!!edit && journal}
                        value={info.applicantRole}
                        onChange={(e) => patch({ applicantRole: e.target.value })}
                      >
                        {Object.entries(audiences).map(([v, label]) => (
                          <option key={v} value={v}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <div>
                    <TaskToggleRow>
                      <Switch disabled={!!edit && journal} checked={confidential} onCheckedChange={setConfidential} />
                      Конфиденциальные обращения
                    </TaskToggleRow>
                    {confidential && (
                      <p className="mt-2 text-sm text-muted-foreground">
                        Текст обращения видят только заявитель и назначенный специалист. Диспетчер выбирает специалиста, не видя текста. Подать заявку можно только за себя. Для приёма заявок нужна активная очередь. Эти условия действуют только для новых заявок.
                      </p>
                    )}
                  </div>
                  {edit && activation}
                  {edit && incomplete && !active && (
                    <p className="text-sm">{journal ? "Для включения услуги задайте очередь, начальный статус и приоритет." : "Для включения услуги сначала выберите очередь или настройте этапы."}</p>
                  )}
                  <details
                    className="border-t pt-3"
                    onInvalidCapture={(event) => {
                      event.currentTarget.open = true;
                    }}
                  >
                    <summary className="cursor-pointer text-sm font-medium">Код и порядок в каталоге</summary>
                    <div className="mt-3 grid gap-3 @min-[40rem]/page:grid-cols-2">
                      <label className={fieldLabel}>
                        Код
                        <Input
                          value={info.code}
                          onChange={(e) => patch({ code: e.target.value })}
                          required
                          maxLength={64}
                          pattern="[a-z0-9][a-z0-9_\-]{0,63}"
                          title="Строчные латинские буквы, цифры, дефис или подчёркивание"
                        />
                      </label>
                      <label className={fieldLabel}>
                        Порядок сортировки
                        <Input
                          type="number"
                          value={info.sortOrder}
                          onChange={(e) => patch({ sortOrder: e.target.value })}
                          min={-2147483648}
                          max={2147483647}
                          required
                        />
                      </label>
                    </div>
                  </details>
                </section>
              </>
            )}
            {current === "form" && (journal && !restriction ? (
              <div className={dictionaryCard + " grid gap-2"}>
                <p>Студент выбирает способ получения справки. Поля документа сотрудник заполняет по шаблону.</p>
                <p>Чтобы изменить способ получения, откройте шаг «Сроки и результат».</p>
                {!previewVisible && previewToggle}
              </div>
            ) : (
              <>
                <ServiceBasicFields
                  action={!previewVisible && previewToggle}
                  value={basic}
                  onChange={setBasic}
                  fields={fields}
                  confidential={confidential}
                  required={descriptionRequired}
                  onRequired={setDescriptionRequired}
                />
                <ServiceFormFields
                  fields={fields}
                  onChange={(updated) => {
                    if (!updated.some((f) => f.type === FormFieldType.ROOM)) setPreviewRoom(undefined);
                    setFields(updated);
                  }}
                  roomPolicy={preview.roomPolicy}
                />
              </>
            ))}
            {current === "routes" && stages && (
              <WorkflowDraft
                directionId={directionId}
                directions={directions}
                queues={queues}
                statuses={statuses}
                fields={fields}
                stages={workflow}
                onChange={setWorkflow}
              />
            )}
            {current === "routes" && (!stages || departmentRouting) && (
              <>
                {edit && hasWorkflow && (
                  <Link className="font-medium text-primary underline" to="?edit=stages">
                    Настроить очереди этапов
                  </Link>
                )}
                <ServiceRouteFields
                  hasStages={hasWorkflow}
                  routes={routes}
                  queues={localQueues}
                  onChange={setRoutes}
                  confidential={confidential}
                  requiredRoute={requiredRoute}
                />
                {edit ? (
                  <div className={dictionaryCard + " grid gap-2"}>
                    <h2 className="font-semibold">Исполнителей в направлении — {configuration?.executorCount}</h2>
                    <p className="text-sm text-muted-foreground">
                      Если вы изменили очередь, сначала сохраните её. Права сотрудников распространяются на все услуги направления.
                    </p>
                    <Link className="w-fit text-primary underline" to="?edit=access">
                      Настроить исполнителей и права
                    </Link>
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    После создания услуги вы сможете проверить, кто из сотрудников направления может брать заявки в работу.
                  </p>
                )}
              </>
            )}
            {current === "process" && (
              <>
                {!edit ? (
                  <fieldset className="grid gap-3 @min-[40rem]/page:grid-cols-2">
                    <legend className="sr-only">Порядок работы</legend>
                    {[false, true].map((multiple) => (
                      <label
                        key={String(multiple)}
                        className={
                          dictionaryCard +
                          " flex cursor-pointer items-start gap-3 has-checked:border-primary has-checked:bg-primary/5"
                        }
                      >
                        <input
                          className="mt-1 size-4 shrink-0 accent-primary"
                          type="radio"
                          name="mode"
                          checked={stages === multiple}
                          onChange={() => setStages(multiple)}
                        />
                        <span className="grid gap-1">
                          <strong>{multiple ? "Несколько этапов" : "Один этап"}</strong>
                          <span className="text-sm text-muted-foreground">
                            {multiple
                              ? "На следующем шаге укажите очереди, действия и переходы между этапами."
                              : "Исполнитель берёт заявку в работу и завершает её. На следующем шаге выберите очередь."}
                          </span>
                        </span>
                      </label>
                    ))}
                  </fieldset>
                ) : journal ? (
                  <p className="text-sm text-muted-foreground">Заявка на справку проходит один этап. Выдачу и отказ регистрируют в журнале.</p>
                ) : (
                  <div className="rounded-xl bg-muted p-4 text-sm">
                    {configuration?.stageNames.length ? (
                      <p className="mb-2 wrap-anywhere">
                        Чтобы изменить порядок работы или выбрать исполнителей, откройте настройки этапов.
                      </p>
                    ) : null}
                    <Link className="font-medium text-primary underline" to="?edit=stages">
                      Настроить этапы и действия
                    </Link>
                  </div>
                )}
                <section className={dictionaryCard + " grid gap-3"}>
                  <h2 className="font-semibold">При подаче заявки</h2>
                  <div className="grid gap-3 @min-[40rem]/page:grid-cols-2">
                    {!stages && (
                      <DefaultSelect
                        name="initialStatusId"
                        label="Начальный статус"
                        options={statuses.filter((s) => !s.terminal || s.id === selectedInitialStatusId)}
                        selected={selectedInitialStatusId}
                        onChange={setSelectedInitialStatusId}
                      />
                    )}
                    <DefaultSelect
                      name="defaultPriorityId"
                      label="Приоритет по умолчанию"
                      options={priorities}
                      selected={priority}
                      onChange={setPriority}
                    />
                  </div>
                </section>
                {stages ? (
                  <p className="text-sm text-muted-foreground">
                    Начальный статус и очередь определяет первый этап.
                  </p>
                ) : (
                  <ServiceTransitions
                    journal={journal}
                    statuses={statuses}
                    drafts={transitionDrafts}
                    values={transitionValues}
                    onChange={setTransitionDrafts}
                  />
                )}
              </>
            )}
            {(current === "deadline" || current === "result") && (
              <DeadlineFields value={deadline} onChange={setDeadline} />
            )}
            {current === "result" && (
              <div className={dictionaryCard + " grid gap-4"}>
                <h2 className="font-semibold">Что получит заявитель?</h2>
                {stagePDF && (
                  <p className="text-sm">
                    В действиях этапов включена выдача PDF.
                  </p>
                )}
                {(["card", "pdf"] as const).map((key) => (
                  <label key={key} className="flex cursor-pointer items-start gap-3">
                    <input
                      type="radio"
                      name="result"
                      className="mt-1 size-4 shrink-0 accent-primary"
                      disabled={stagePDF}
                      checked={key === (stagePDF ? "pdf" : next)}
                      onChange={() => setNext(key)}
                    />
                    <span>
                      <span className="block font-medium">
                        {key === "card" ? "Ответ в карточке заявки" : "Документ PDF"}
                      </span>
                      <span className="text-sm text-muted-foreground">
                        {key === "card"
                          ? "Заявитель увидит результат в своей заявке."
                          : "Выберите шаблон и настройте выдачу документа."}
                      </span>
                    </span>
                  </label>
                ))}
                {wantsPDF && (
                  <PdfTemplatePicker value={pdfTemplate} onChange={setPdfTemplate} restriction={restriction}
                    delivery={delivery} onDeliveryChange={setDelivery} />
                )}
              </div>
            )}
            {current === "check" && (
              <>
                <div className={dictionaryCard + " divide-y py-0"}>
                  {review.map((value, i) => {
                    const key = steps[i][0];
                    if (key === "check") return null;
                    return (
                      <button
                        key={key}
                        type="button"
                        className="flex w-full cursor-pointer items-center justify-between gap-2 py-3 text-left"
                        onClick={() => {
                          setReturned(true);
                          move(i);
                        }}
                      >
                        <span className="min-w-0 wrap-anywhere">
                          <span className="block font-medium">
                            {key === "routes" && stages
                              ? "Этапы и действия"
                              : key === "result"
                                ? "Сроки и результат"
                                : sections[key]}
                          </span>
                          <span className="text-sm text-muted-foreground">{value}</span>
                        </span>
                        <PencilIcon className="size-4 shrink-0 text-primary" />
                      </button>
                    );
                  })}
                </div>
                {!!warnings.length && (
                  <ul className="list-disc rounded-xl bg-muted p-4 pl-8 text-sm">
                    {warnings.map((w) => (
                      <li key={String(w)}>{w}</li>
                    ))}
                  </ul>
                )}
                {afterCreation ? (
                  <p>
                    {pdfTemplate
                      ? "Услуга сохранится отключённой. Проверьте и опубликуйте шаблон, затем включите услугу в разделе «Название и доступ»."
                      : "Услуга сохранится отключённой. Подключите PDF в разделе «Результат и документы», затем включите услугу в разделе «Название и доступ»."}
                  </p>
                ) : (
                  activation
                )}
              </>
            )}
          </fieldset>
        </form>
        {current === "form" && (
          <aside
            id="task-service-check"
            aria-label="Как видит заявитель"
            className={
              previewVisible
                ? "order-first grid min-w-0 gap-4 rounded-2xl bg-muted/60 p-4 @min-[54rem]/page:order-last @min-[54rem]/page:sticky @min-[54rem]/page:top-24"
                : "hidden"
            }
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-semibold">Как видит заявитель</h2>
              {previewVisible && previewToggle}
            </div>
            <Preview {...preview} onRoomChange={(code, name) => setPreviewRoom({ code, name })} />
            {!journal && <div className="border-t pt-3 text-sm wrap-anywhere">
              <p className="text-muted-foreground">Тема у исполнителя</p>
              {previewTitle(basic, fields, name, confidential, previewRoom)}
            </div>}
          </aside>
        )}
      </div>
      <div className="sticky bottom-0 z-10 grid gap-3 border-t bg-background py-3">
        {conflict && (
          <div role="alert" className="grid justify-items-start gap-2 text-sm">
            <p>Услугу уже изменили. При обновлении несохранённые изменения будут сброшены.</p>
            <Button variant="outline" type="button" onClick={reload}>
              Обновить настройки
            </Button>
          </div>
        )}
        {error && (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2">
          {!edit && step > 0 ? (
            <Button
              variant="ghost"
              type="button"
              disabled={pending}
              onClick={() => {
                move(step - 1);
                setReturned(false);
              }}
            >
              Назад
            </Button>
          ) : (
            <Button variant="ghost" asChild>
              <Link to={path}>{edit ? "Отмена" : "Закрыть"}</Link>
            </Button>
          )}
          {current === "check" && <PreviewDialog {...preview} />}
          <SaveButton form="service-edit" label={action} saving={pending} disabled={conflict || pending} />
        </div>
      </div>
    </div>
  );
}
function DefaultSelect({
  name,
  label,
  options,
  selected,
  onChange,
}: {
  name: string;
  label: string;
  options: { id: bigint; name: string; active?: boolean }[];
  selected?: bigint;
  onChange?: (value: bigint) => void;
}) {
  const available = options.filter(({ id, active }) => active || id === selected);
  return (
    <label className="grid min-w-0 gap-1.5 text-sm font-medium">
      {label}
      <select
        name={name}
        className={selectClass}
        value={selected?.toString() ?? ""}
        onChange={({ target }) => onChange?.(BigInt(target.value))}
      >
        <option value="0" disabled={!!selected}>
          {available.length ? "Не выбрано" : "Нет активных записей в справочнике"}
        </option>
        {available.map(({ id, name, active }) => (
          <option key={String(id)} value={String(id)}>
            {name}
            {active ? "" : " (неактивен)"}
          </option>
        ))}
      </select>
    </label>
  );
}

function saveError(error: unknown) {
  switch (ConnectError.from(error).code) {
    case Code.AlreadyExists:
      return "В этом направлении уже есть услуга с таким кодом.";
    case Code.InvalidArgument:
      if (
        /^(Для включения услуги|Проверьте этапы|Поле или вариант используется|Проверьте статусы начала)/.test(
          ConnectError.from(error).rawMessage,
        )
      )
        return ConnectError.from(error).rawMessage;
      return "Проверьте основные сведения, поля формы и маршруты.";
    case Code.NotFound:
      return "Услуга больше недоступна. Обновите страницу.";
    default:
      return "Не удалось сохранить настройки услуги. Попробуйте ещё раз.";
  }
}
