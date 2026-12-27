import { create } from "@bufbuild/protobuf";
import { TaskBasicInputs } from "@/features/tasks/task-basic-fields";
import { ServiceBasicFields } from "./service-basic-fields";
import { previewTitle, titleProblem } from "./service-title";
import { TaskRequestField } from "@/features/tasks/task-request-fields";
import { DirectionAccess } from "./direction-access";
import { TaskToggleRow } from "@/features/tasks/task-toggle-row";
import { FormFieldType, TaskBasicFieldsSchema, TaskTitleMode } from "@fesmu/contract/tasks/entity/service_form_pb";
import { WorkflowEditor } from "./workflow-editor";
import { Code, ConnectError } from "@connectrpc/connect";
import { ArrowLeftIcon } from "lucide-react";
import { useCallback, useId, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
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
import {
  DictionaryData,
  DictionaryFields,
  DictionaryHeading,
  SaveButton,
  dictionaryCard,
  dictionaryPage,
  selectClass,
} from "./dictionary-shared";
import { ServiceFormFields, ServiceRouteFields } from "./service-configuration-fields";
import {
  prepareNewTransitions,
  resolveNewTransitions,
  type NewTransitionUpdate,
  type TransitionDrafts,
  type TransitionKind,
} from "./service-transition-settings";
import { NewServiceTransitions, ServiceTransitions } from "./service-transitions";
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

type EditorData = Awaited<ReturnType<typeof loadConfiguration>>;

export default function TaskServiceEditor() {
  const { serviceId } = useParams();
  const id = serviceId && /^[1-9]\d{0,18}$/.test(serviceId) ? BigInt(serviceId) : undefined;
  const invalid = serviceId !== undefined && (id === undefined || id > 9223372036854775807n);
  const load = useCallback((signal: AbortSignal) => loadConfiguration(id, signal), [id]);

  return (
    <div className={dictionaryPage}>
      <div className="mx-auto max-w-[52rem]">
        <Button asChild variant="ghost" className="mb-4">
          <Link to={ROUTE.TASK_DICTIONARIES}>
            <ArrowLeftIcon />К справочникам
          </Link>
        </Button>
        {invalid ? (
          <p className={dictionaryCard}>Услуга не найдена.</p>
        ) : (
          <DictionaryData key={serviceId ?? "new"} load={load}>
            {(data) => <LoadedEditor initialData={data} id={id} load={load} />}
          </DictionaryData>
        )}
      </div>
    </div>
  );
}

function LoadedEditor({
  initialData,
  id,
  load,
}: {
  initialData: EditorData;
  id?: bigint;
  load: (signal: AbortSignal) => Promise<EditorData>;
}) {
  const [snapshot, setSnapshot] = useState({ data: initialData, revision: 0 });
  const { data } = snapshot;
  const service = data.configuration?.service;
  if (id !== undefined && !service) {
    return <p className={dictionaryCard}>Услуга не найдена.</p>;
  }

  async function reload() {
    const data = await load(AbortSignal.timeout(15000));
    setSnapshot((previous) => ({ data, revision: previous.revision + 1 }));
  }

  return (
    <>
      <DictionaryHeading
        title={service?.name ?? "Создать услугу"}
        description="Конструктор услуг"
      />
      {data.directions.length === 0 ? (
        <div className={dictionaryCard}>
          <p className="mb-3">Сначала добавьте направление.</p>
          <Button asChild variant="outline">
            <Link to={`${ROUTE.TASK_DICTIONARIES}?tab=directions`}>К направлениям</Link>
          </Button>
        </div>
      ) : (
        <EditorForm key={snapshot.revision} data={data} reload={reload} />
      )}
    </>
  );
}

function EditorForm({ data, reload }: { data: EditorData; reload: () => Promise<void> }) {
  const navigate = useNavigate();
  const formId = useId();
  const { directions, statuses, priorities, configuration } = data;
  const service = configuration?.service;
  const [confidential, setConfidential] = useState(service?.confidential ?? false);
  const [requiredRoute, setRequiredRoute] = useState(service?.requiredRoute ?? false);
  const defaults = configuration?.settings;
  const [basic, setBasic] = useState(() => configuration?.form?.basic ?? create(TaskBasicFieldsSchema));
  const [descriptionRequired, setDescriptionRequired] = useState(service?.descriptionRequired ?? false);
  const effective = confidential ? { ...basic, titleMode: TaskTitleMode.MANUAL, titleLabel: "", titleHint: "" } : basic;
  const [fields, setFields] = useState(configuration?.form?.fields ?? []);
  const titleError = titleProblem(effective, fields);
  const [queues, setQueues] = useState(data.queues);
  const [routes, setRoutes] = useState(() =>
    (configuration?.routes ?? []).map(({ applicantDepartmentId, queueId, active }, index) => ({
      key: String(index),
      applicantDepartmentId,
      queueId,
      active: active !== false,
    })),
  );
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [pending, setPending] = useState<"save" | "reload" | null>(null);
  const [selectedInitialStatusId, setSelectedInitialStatusId] = useState(defaults?.initialStatusId ?? 0n);
  const [transitionDrafts, setTransitionDrafts] = useState<TransitionDrafts>({});
  const [createdServiceId, setCreatedServiceId] = useState<bigint>();
  const [savedTransitions, setSavedTransitions] = useState<TransitionKind[]>([]);
  const [preview,setPreview] = useState({title:service?.name ?? "",description:service?.description ?? "",direction:String(service?.directionId ?? ""),priority:String(defaults?.defaultPriorityId ?? "")});
  const activeQueues = routes.filter(r=>r.active).map(r=>queues.find(q=>q.code===r.queueId && q.active));
  const warnings = [
    titleError,
    !preview.title.trim() && "Укажите название",
    !directions.some(d=>d.active && String(d.id)===preview.direction) && "Выберите активное направление",
    (!selectedInitialStatusId || !BigInt(preview.priority)) && "Задайте начальный статус и приоритет",
    (confidential || requiredRoute) && !activeQueues.some(Boolean) && "Добавьте маршрут в активную очередь",
    activeQueues.some(q=>!q) && "Проверьте отключённые очереди",
    fields.some(field=>!field.name.trim()) && "Заполните названия полей",
  ].filter(Boolean);
  const transitionValues = resolveNewTransitions(transitionDrafts, selectedInitialStatusId);

  async function finishCreation(serviceId: bigint, updates: NewTransitionUpdate[]) {
    for (const { config, transition } of updates) {
      try {
        await config.update({ serviceId, transition }, taskCallOptions);
        setSavedTransitions((saved) => [...saved, config.kind]);
      } catch (cause) {
        const detail = ConnectError.from(cause).code === Code.FailedPrecondition
          ? "Откройте созданную услугу, чтобы выбрать доступные статусы."
          : "Повторите сохранение переходов.";
        setError(`Услуга создана. Не удалось сохранить переход «${config.title}». ${detail}`);
        return;
      }
    }
    navigate(ROUTE.TASK_DICTIONARIES);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || conflict) return;

    const { updates, error: transitionError } = prepareNewTransitions(transitionValues, statuses, savedTransitions);
    if (!updates) return setError(transitionError);
    if (createdServiceId !== undefined) {
      setPending("save");
      setError("");
      try {
        await finishCreation(createdServiceId, updates);
      } finally {
        setPending(null);
      }
      return;
    }

    const form = new FormData(event.currentTarget);
    const name = String(form.get("name")).trim();
    const initialStatusId = BigInt(String(form.get("initialStatusId") ?? ""));
    const defaultPriorityId = BigInt(String(form.get("defaultPriorityId") ?? ""));
    if (titleError) return setError(titleError);
    if (!name) return setError("Укажите название услуги.");
    if ((initialStatusId === 0n) !== (defaultPriorityId === 0n)) {
      return setError("Выберите начальный статус и приоритет по умолчанию.");
    }
    if (fields.some((field) => !field.name.trim())) return setError("Заполните названия полей.");
    if (
      fields.some(
        ({ settings }) =>
          settings.case === "choice" &&
          (!settings.value.options.length ||
            settings.value.options.some(({ name }) => !name.trim())),
      )
    ) {
      return setError("Добавьте и заполните варианты для каждого списка значений.");
    }
    for (const field of fields) {
      if (field.afterTimeField && !fields.some(f =>
        f.code === field.afterTimeField && f.type === FormFieldType.TIME && !f.afterTimeField
      )) return setError("Заново выберите начало интервала для поля «" + field.name + "».");
    }
    for (const { name, settings } of fields) {
      if (settings.case === "number") {
        const { min, max } = settings.value;
        if (min !== undefined && max !== undefined && min > max) {
          return setError(`В поле «${name}» минимум должен быть не больше максимума.`);
        }
      }
      if (settings.case === "attachment") {
        const { allowedMimeTypes, maxFileSizeBytes } = settings.value;
        if (
          allowedMimeTypes.length === 0 ||
          new Set(allowedMimeTypes).size !== allowedMimeTypes.length ||
          allowedMimeTypes.some((type) => !attachmentMimeType.test(type))
        ) {
          return setError(`Укажите допустимые MIME-типы без повторов для поля «${name}».`);
        }
        if (maxFileSizeBytes <= 0n || maxFileSizeBytes > 9223372036854775807n) {
          return setError(`Укажите допустимый положительный размер файла в поле «${name}».`);
        }
      }
    }
    if (routes.some(({ queueId }) => !queueId.trim()))
      return setError("Выберите очередь для каждого маршрута.");
    const routeKeys = routes.map(({ queueId, applicantDepartmentId }) =>
      JSON.stringify([applicantDepartmentId.trim(), queueId.trim()]),
    );
    if (new Set(routeKeys).size !== routes.length)
      return setError("Удалите повторяющиеся маршруты.");

    // Submit one snapshot so a conflict or validation error cannot partially save the service.
    const input = {
      service: {
        id: service?.id ?? 0n,
        name,
        code: String(form.get("code")),
        directionId: BigInt(String(form.get("directionId"))),
        description: String(form.get("description")).trim(),
        sortOrder: Number(form.get("sortOrder")),
        active: form.has("active"),
        applicantRole: String(form.get("applicantRole")),
        confidential,
        requiredRoute,
        descriptionRequired,
      },
      form: { fields, basic: { ...effective, titleParts: effective.titleMode === TaskTitleMode.TEMPLATE ? effective.titleParts : [] } },
      settings: initialStatusId ? { initialStatusId, defaultPriorityId } : undefined,
      routes: routes.map(({ applicantDepartmentId, queueId, active }) => ({
        applicantDepartmentId,
        queueId,
        active,
      })),
      expectedVersion: configuration?.version ?? "",
    };
    setPending("save");
    setError("");
    try {
      const { serviceId } = await taskCatalog.saveServiceConfiguration(input, taskCallOptions);
      if (!service && updates.length > 0) {
        setCreatedServiceId(serviceId);
        await finishCreation(serviceId, updates);
      } else {
        navigate(ROUTE.TASK_DICTIONARIES);
      }
    } catch (cause) {
      const code = ConnectError.from(cause).code;
      if (code === Code.Aborted) {
        setConflict(true);
      } else if (code === Code.FailedPrecondition) {
        try {
          const updatedQueues = await listTaskQueues(AbortSignal.timeout(15000));
          setQueues(updatedQueues);
          const invalidRoute = routes.some((route) =>
            route.active && !updatedQueues.some(({ code, active }) => active && code === route.queueId),
          );
          setError(invalidRoute
            ? "Выберите активную очередь для отмеченных маршрутов."
            : "Проверьте доступность направления, начального статуса и приоритета, затем повторите сохранение.");
        } catch {
          setError("Не удалось обновить список очередей. Повторите сохранение, чтобы загрузить список ещё раз.");
        }
      } else {
        setError(saveError(cause));
      }
    } finally {
      setPending(null);
    }
  }

  async function refresh() {
    setPending("reload");
    setError("");
    try {
      await reload();
    } catch {
      setError("Не удалось загрузить актуальные настройки. Попробуйте ещё раз.");
      setPending(null);
    }
  }

  return (
    <div className="grid min-w-0 gap-3">
      <nav aria-label="Шаги настройки услуги" className={dictionaryCard}>
        <ol className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3">
          {[
            ["main","Основное"],["audience","Заявители"],["fields","Форма заявки"],
            ["routing","Маршрут"],["executors","Исполнители"],["deadline","Срок исполнения"],
            ["result","Результат и документы"],["alerts","Уведомления"],["check","Проверка и сохранение"],
          ].map(([id,title],i) => (
            <li key={id}><Button type="button" className="min-h-11 w-full justify-start whitespace-normal text-left" variant="ghost"
              disabled={!service && i>=4 && i<8} onClick={()=>{
                const target=document.getElementById("task-service-"+id);
                if (target) {target.tabIndex=-1;target.focus({preventScroll:true});target.scrollIntoView({block:"center"});}
              }}>{i+1}. {title}</Button></li>
          ))}
        </ol>
        <p className="mt-2 text-sm text-muted-foreground">{service ? "Права, переходы, сроки и дополнительные настройки сохраняются в своих разделах." : "Дополнительные настройки откроются после создания услуги."}</p>
      </nav>
      <form id={formId} onSubmit={submit} onChange={event=>{
        const values=new FormData(event.currentTarget);
        setPreview({title:String(values.get("name")??""),description:String(values.get("description")??""),direction:String(values.get("directionId")??""),priority:String(values.get("defaultPriorityId")??"")});
      }}>
        <fieldset className="grid min-w-0 gap-3" disabled={pending !== null}>
          <fieldset className="grid min-w-0 gap-3" disabled={createdServiceId !== undefined}>
            <section className={`${dictionaryCard} grid gap-3`} aria-labelledby="task-service-main">
              <h2 id="task-service-main" className="text-lg font-semibold">
                Основное
              </h2>
              <DictionaryFields entry={service} label="Название услуги">
                <label className="grid min-w-0 gap-1.5 text-sm font-medium">
                  Направление
                  <select
                    name="directionId"
                    className={selectClass}
                    defaultValue={String(service?.directionId ?? "")}
                    required
                  >
                    <option value="" disabled>
                      Выберите направление
                    </option>
                    {directions.map((direction) => (
                      <option key={String(direction.id)} value={String(direction.id)}>
                        {direction.name}
                        {direction.active ? "" : " (отключено)"}
                      </option>
                    ))}
                  </select>
                </label>
              </DictionaryFields>
              <label id="task-service-audience" className="grid gap-1.5 text-sm font-medium">
                Кто может подать заявку
                <select name="applicantRole" className={selectClass} defaultValue={service?.applicantRole ?? "all"}>
                  <option value="all">Все пользователи портала</option>
                  <option value="student">Студенты</option>
                  <option value="staff">Сотрудники</option>
                  <option value="teacher">Преподаватели</option>
                </select>
                <span className="text-sm font-normal text-muted-foreground">
                  При регистрации за другого человека проверяется роль заявителя.
                </span>
              </label>
              <div className="grid gap-1.5 text-sm">
                <TaskToggleRow className="font-medium">
                  <Switch name="confidential" checked={confidential} onCheckedChange={setConfidential} />
                  Конфиденциальные обращения
                </TaskToggleRow>
                <p className="text-muted-foreground">
                  Содержание доступно автору и назначенному специалисту. Диспетчер может назначить
                  другого специалиста без просмотра обращения. Подача за другого человека отключена.
                  Изменение действует только на новые заявки. Ранее поданные сохраняют прежний режим доступа.
                </p>
              </div>
              <label className="grid gap-1.5 text-sm font-medium">
                Описание
                <Textarea name="description" defaultValue={service?.description} />
              </label>
              <TaskToggleRow>
                <Switch name="active" defaultChecked={service?.active ?? true} />
                Услуга активна
              </TaskToggleRow>
            </section>
            <ServiceBasicFields value={basic} onChange={setBasic} fields={fields} confidential={confidential}
              required={descriptionRequired} onRequired={setDescriptionRequired} />
            <ServiceFormFields fields={fields} onChange={setFields} />
            <ServiceRouteFields
              routes={routes}
              queues={queues}
              onChange={setRoutes}
              confidential={confidential}
              requiredRoute={requiredRoute}
              onRequiredRouteChange={setRequiredRoute}
            />
            <section className={`${dictionaryCard} grid gap-3`} aria-labelledby="task-service-defaults">
              <h2 id="task-service-defaults" className="text-lg font-semibold">
                Настройки новой заявки
              </h2>
              <div className="grid gap-3 @min-[45rem]/page:grid-cols-2">
                <DefaultSelect
                  name="initialStatusId"
                  label="Начальный статус"
                  options={statuses}
                  selected={defaults?.initialStatusId}
                  onChange={setSelectedInitialStatusId}
                />
                <DefaultSelect
                  name="defaultPriorityId"
                  label="Приоритет по умолчанию"
                  options={priorities}
                  selected={defaults?.defaultPriorityId}
                />
              </div>
              {!defaults && (
                <p className="text-sm text-muted-foreground">
                  Чтобы по услуге можно было подавать заявки, задайте начальный статус и приоритет.
                </p>
              )}
            </section>
          </fieldset>
          {!service && (
            <fieldset className="min-w-0" disabled={createdServiceId !== undefined}>
              <NewServiceTransitions
                statuses={statuses}
                drafts={transitionDrafts}
                values={transitionValues}
                saved={savedTransitions}
                onChange={(kind, value) => setTransitionDrafts((drafts) => ({ ...drafts, [kind]: value }))}
              />
            </fieldset>
          )}
          {conflict && (
            <div className="grid gap-3 rounded-lg border border-warning bg-muted text-warning p-4">
              <p role="alert" className="text-sm">
                Настройки услуги уже изменились. Загрузите актуальную версию, чтобы продолжить. При
                обновлении несохранённые изменения будут сброшены.
              </p>
              <Button className="w-fit" type="button" variant="outline" onClick={refresh}>
                {pending === "reload" ? "Обновляем…" : "Обновить настройки"}
              </Button>
            </div>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </fieldset>
      </form>
      {service && (
        <>
          <section className={dictionaryCard} id="task-service-executors">
            <h2 className="text-lg font-semibold">Исполнители и права направления</h2>
            <p className="mb-3 text-sm text-muted-foreground">Изменения затронут все услуги сохранённого направления. При смене направления сначала сохраните услугу.</p>
            <DirectionAccess key={String(service.directionId)} directionId={service.directionId} />
          </section>
          <WorkflowEditor directionId={service.directionId} serviceId={service.id} statuses={statuses} queues={queues} fields={fields} />
          <section className={dictionaryCard} id="task-service-result">
            <h2 className="text-lg font-semibold">Результат и документы</h2>
            <p className="my-2 text-sm">Выберите переход завершения ниже. Настройте поля и выдачу PDF в шаблоне услуги.</p>
            <Button asChild variant="outline"><Link target="_blank" rel="noopener" to={ROUTE.TASK_DICTIONARIES+"?tab=templates"}>Открыть шаблоны документов</Link></Button>
          </section>
          <ServiceTransitions serviceId={service.id} statuses={statuses} />
          <ServiceRoomsSettings key={String(service.id)} serviceId={service.id} />
          <AutoPrioritySettings serviceId={service.id} fields={configuration?.form?.fields ?? []} priorities={priorities} />
          <ServiceWorkflowSettings serviceId={service.id} statuses={statuses} />
        </>
      )}
      <section id="task-service-check" className={dictionaryCard+" space-y-3"}>
        <h2 className="text-lg font-semibold">Проверка перед сохранением</h2>
        {warnings.length ? <ul className="list-disc pl-5">{warnings.map(w=><li key={String(w)}>{w}</li>)}</ul> : <p>Основные параметры заполнены.</p>}
        {configuration && <div>
          <h3 className="font-medium">Сохранённая конфигурация на момент открытия</h3>
          {configuration.readinessWarnings.map((w,i)=><p key={i} className="text-destructive">{w}</p>)}
          {!!configuration.stageNames.length && <p className="wrap-anywhere">{configuration.stageNames.join(" → ")}</p>}
        </div>}
        <details><summary className="cursor-pointer py-2 font-medium">Форма заявителя</summary>
          <div className="grid gap-3 wrap-anywhere"><h3>{preview.title}</h3><p>{preview.description}</p>
            <TaskBasicInputs basic={basic} confidential={confidential} descriptionRequired={descriptionRequired} />
            {fields.map(field=><TaskRequestField key={field.code} field={field} name={"preview-"+field.code} />)}
          </div>
        </details>
        <details><summary className="cursor-pointer py-2 font-medium">Карточка исполнителя и маршрут</summary>
          <div className="space-y-2 wrap-anywhere"><h3>{previewTitle(basic, fields, preview.title, confidential)}</h3>
            <p>{statuses.find(s=>s.id===selectedInitialStatusId)?.name ?? "Без статуса"} · {priorities.find(p=>String(p.id)===preview.priority)?.name ?? "Без приоритета"}</p>
            <p>Очереди · {activeQueues.map(q=>q?.name ?? "Недоступна").join(", ") || "Не указаны"}</p>
            {fields.map(f=><p key={f.code}>{f.name} — ответ заявителя</p>)}
          </div>
        </details>
      </section>
      <div className="flex flex-wrap justify-between gap-2">
        <Button asChild variant="ghost">
          <Link to={ROUTE.TASK_DICTIONARIES}>К справочникам</Link>
        </Button>
        <div className="flex flex-wrap gap-2">
          {createdServiceId !== undefined && pending === null && (
            <Button asChild variant="outline">
              <Link to={ROUTE.TASK_SERVICE_EDIT.replace(":serviceId", String(createdServiceId))}>
                Открыть созданную услугу
              </Link>
            </Button>
          )}
          <SaveButton
            form={formId}
            saving={pending === "save"}
            label={createdServiceId === undefined ? "Сохранить услугу" : "Повторить сохранение переходов"}
            disabled={conflict || pending !== null}
          />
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
        defaultValue={selected?.toString() ?? ""}
        onChange={({ target }) => onChange?.(BigInt(target.value))}
      >
        <option value="" disabled={selected !== undefined}>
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
      if (ConnectError.from(error).rawMessage.startsWith("Поле или вариант используется")) return ConnectError.from(error).rawMessage;
      return "Проверьте основные сведения, поля формы и маршруты.";
    case Code.NotFound:
      return "Услуга больше недоступна. Обновите страницу.";
    default:
      return "Не удалось сохранить настройки услуги. Попробуйте ещё раз.";
  }
}
