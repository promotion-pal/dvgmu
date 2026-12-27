import type { GetServiceConfigurationResponse } from "@fesmu/contract/tasks/service/catalog_service_pb";
import { useCatalog } from "@/features/certificate/use-catalog";
import { FileGenerateType } from "@fesmu/contract/file/enum/file.enum_pb";
import { Link, useSearchParams } from "react-router-dom";
import { TaskToggleRow } from "@/features/tasks/task-toggle-row";
import { clone, create, equals } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import type { Service } from "@fesmu/contract/tasks/entity/service_pb";
import {
  DocumentDraftSchema,
  DocumentTemplateSchema,
  type DocumentDraft,
  type DocumentTemplate,
  type DocumentMdmSource,
} from "@fesmu/contract/tasks/service/document_template_service_pb";
import { ArrowLeftIcon, PencilIcon, PlusIcon, Redo2Icon, Undo2Icon } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { documentTemplates as api, taskCatalog, listTaskServices, taskCallOptions } from "@/features/tasks/api";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Checkbox } from "@/shared/ui/checkbox";
import { Input } from "@/shared/ui/input";
import {
  DictionarySearch,
  DictionaryEmpty,
  dictionaryListClass,
  DictionaryData,
  SaveButton,
  dictionaryCard,
  dictionaryFilterClass,
  selectClass,
} from "./dictionary-shared";
import { DocumentFields } from "./document-fields";
import { DocumentTaskBindings, ServicePDF } from "./document-task-fields";
import { detachDocumentService, documentServiceName } from "./document-task-values";
import { DocumentTrial } from "./document-trial";
import { TemplateCode } from "./template-code";
import { historyShortcut, moveHistory, recordEdit, templateHistory, type CodeEdit } from "./template-history";
import { TaskTime } from "./task-time";

const label = "grid min-w-0 gap-1.5 text-sm font-medium";
const card = dictionaryCard + " grid gap-3";
const list = (signal: AbortSignal) => api.listDocumentTemplates({}, { ...taskCallOptions, signal });

export type PdfChoice = { id: bigint; revision: bigint; title: string; publishedVersionId?: bigint; certificateType?: number; needsSetup?: boolean };

function pdfChoice(item: DocumentTemplate): PdfChoice {
  return { id: item.id, revision: item.revision, title: item.publishedTitle || item.draft!.title,
    publishedVersionId: item.versions[0]?.id, certificateType: item.publishedJournalType,
    needsSetup: item.needsRegistrationSetup };
}

export function JournalSummary({ config }: { config: GetServiceConfigurationResponse }) {
  return <>
    <p className="text-sm text-muted-foreground">Сотрудник проверяет справку и формирует PDF. Номер и дату система присваивает автоматически.</p>
    {config.publishedCertificate && <PublishedPreview choice={config.publishedCertificate} />}
  </>;
}

function PublishedPreview({ choice }: { choice: Pick<PdfChoice, "id" | "publishedVersionId"> }) {
  const load = useCallback((signal: AbortSignal) =>
    api.getDocumentTemplate({ id: choice.id }, { ...taskCallOptions, signal }), [choice.id]);
  return <DictionaryData load={load}>{doc => {
    const snapshot = doc.versions.find(v => v.id === choice.publishedVersionId)?.snapshot;
    return snapshot ? <div className="flex flex-wrap items-center gap-3">
      <DocumentTrial draft={snapshot} />
      <span className="text-sm text-muted-foreground">Опубликованная версия · {snapshot.title}</span>
    </div> : <p role="alert">Выберите шаблон заново.</p>;
  }}</DictionaryData>;
}

export function LinkServicePdf({ config }: { config: GetServiceConfigurationResponse }) {
  const serviceId = config.service!.id;
  const student = config.service?.applicantRole === "student" && !config.stageNames.length;
  const [, navigate] = useSearchParams();
  const [choice, choose] = useState<PdfChoice>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  async function link() {
    if (!choice || busy) return;
    setBusy(true);
    setError("");
    try {
      const { id, revision } = choice;
      if (choice.certificateType) {
        await taskCatalog.saveServiceConfiguration({
          service: config.service, form: config.form, routes: config.routes, expectedVersion: config.version,
          initialPdfTemplate: { id, revision, certificateType: choice.certificateType, publishedVersionId: choice.publishedVersionId },
        }, taskCallOptions);
        toast.success("Шаблон справки подключён");
        navigate({});
        return;
      }
      const template = await api.getDocumentTemplate({ id }, taskCallOptions);
      if (template.revision !== revision || !template.draft) throw new ConnectError("", Code.Aborted);
      const serviceIds = [...new Set([...(template.services?.serviceIds ?? []), serviceId])];
      const draft = template.draft;
      if (!draft.autoPdfServiceIds.includes(serviceId)) draft.autoPdfServiceIds.push(serviceId);
      await api.saveDocumentTemplate({ id, revision, draft, services: { serviceIds } }, taskCallOptions);
      navigate({ edit: "templates", template: String(id) });
    } catch (cause) {
      if (ConnectError.from(cause).code === Code.InvalidArgument) {
        setError(ConnectError.from(cause).rawMessage);
        return;
      }
      choose(undefined);
      retry(n => n + 1);
      setError(ConnectError.from(cause).code === Code.Aborted
        ? "Шаблон изменился. Выберите его заново."
        : "Не удалось подключить шаблон. Проверьте привязки услуги и повторите попытку.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <fieldset disabled={busy} className="grid w-full min-w-0 justify-items-start gap-3">
      <PdfTemplatePicker key={attempt} student={student && !config.pdfTemplate} serviceId={serviceId} value={choice} onChange={choose} />
      {choice?.certificateType && config.service?.active ? <p role="alert">Сначала отключите услугу в разделе «Название и доступ».</p> : null}
      {choice && <Button type="button" disabled={choice.needsSetup || (!!choice.certificateType && (!student || config.service?.active))} onClick={link}>{busy ? "Подключаем…" : choice.certificateType ? "Сохранить" : "Подключить и открыть шаблон"}</Button>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </fieldset>
  );
}

export function PdfTemplatePicker({ value, onChange, serviceId, student }: {
  student?: boolean;
  serviceId?: bigint;
  value?: PdfChoice;
  onChange: (choice?: PdfChoice) => void;
}) {
  const load = useCallback(async (signal: AbortSignal) => {
    const data = await list(signal);
    const current = student && serviceId && data.templates.find(t => t.services?.serviceIds.includes(serviceId));
    if (current && !signal.aborted && current.versions.length) {
      onChange(pdfChoice(current));
    }
    return data;
  }, [student, serviceId, onChange]);
  return (
    <DictionaryData load={load}>
      {({ templates }) => {
        const linked = serviceId && templates.find(t => t.services?.serviceIds.includes(serviceId));
        if (linked && !(student && linked.versions.length)) return (
          <Button asChild>
            <Link to={"?edit=templates&template=" + linked.id}>Открыть шаблон «{linked.draft?.title}»</Link>
          </Button>
        );
        const selected = templates.find(t => t.id === value?.id && t.revision === value.revision);
        return (
          <div className="grid w-full min-w-0 gap-2 border-t pt-4">
            <label className={label}>
              Шаблон документа
              <select className={selectClass} disabled={!!linked} value={String(selected?.id ?? "")}
                onChange={event => {
                  const item = templates.find(t => String(t.id) === event.target.value);
                  onChange(item ? pdfChoice(item) : undefined);
                }}>
                <option value="">{serviceId ? "Выберите шаблон" : "Выбрать после создания услуги"}</option>
                {templates.map(t => (
                  <option key={String(t.id)} value={String(t.id)}>{t.publishedTitle || t.draft?.title}</option>
                ))}
              </select>
            </label>
            {value && !selected && <p role="alert">Шаблон изменился. Выберите его заново.</p>}
            {selected?.needsRegistrationSetup && <p role="alert" className="text-sm text-destructive">
              В шаблоне есть поля журнала. Выберите вид справки в разделе «Шаблоны документов» и опубликуйте шаблон.
            </p>}
            {selected?.publishedJournalType ? <p className="text-sm text-muted-foreground">
              {student ? "Сотрудник проверит справку перед выдачей. Номер и дата появятся автоматически." : "Для этой справки выберите студентов и один этап обработки."}
            </p> : null}
            {selected && value?.publishedVersionId && <PublishedPreview key={String(value.id)} choice={value} />}
            {selected && !selected.needsRegistrationSetup && !selected.publishedJournalType &&
              <p className="text-sm text-muted-foreground">
                {selected.versions.length ? "Проверьте настройки выдачи в редакторе шаблона." : "У шаблона пока нет опубликованной версии. Сначала сохраните услугу, затем опубликуйте шаблон."}
              </p>}
            {linked && <Link className="text-sm text-primary underline" to={"?edit=templates&template=" + linked.id}>Изменить шаблон «{linked.draft?.title}»</Link>}
          </div>
        );
      }}
    </DictionaryData>
  );
}

export function DocumentTemplates({ serviceId, templateId }: { serviceId?: bigint; templateId?: bigint }) {
  const [, navigate] = useSearchParams();
  const [search, setSearch] = useState("");
  const [state, setState] = useState("");
  const [selection, open] = useState<{
    id: bigint;
    sources: DocumentMdmSource[];
    certificateServiceIds: bigint[];
  }>();
  const id = templateId ?? selection?.id;
  const load = useCallback(
    async (signal: AbortSignal) => {
      const [template, services, metadata] = await Promise.all([
        id
          ? api.getDocumentTemplate({ id }, { ...taskCallOptions, signal })
          : create(DocumentTemplateSchema, {
              draft: {},
              services: serviceId ? { serviceIds: [serviceId] } : undefined,
            }),
        listTaskServices(signal),
        selection ?? list(signal),
      ]);
      const ordered = serviceId
        ? [...services.filter((s) => s.id === serviceId), ...services.filter((s) => s.id !== serviceId)]
        : services;
      return { template, services: ordered, metadata };
    },
    [id, serviceId, selection],
  );

  if (id !== undefined)
    return (
      <div className="grid min-w-0 gap-3">
        <Button
          variant="ghost"
          className="w-fit"
          onClick={() => {
              if (!serviceId) navigate({ tab: "templates" });
              else if (templateId) navigate({ edit: "templates" });
              else open(undefined);
            }}
        >
          <ArrowLeftIcon />К шаблонам
        </Button>
        <DictionaryData key={String(id)} load={load}>
          {({ template, services, metadata }) => (
            <Editor
              serviceId={serviceId}
              onCreated={
                serviceId
                  ? undefined
                  : (id) => navigate({ tab: "templates", template: String(id) }, { replace: true })
              }
              initial={template}
              services={services}
              sources={metadata.sources}
              certificateServiceIds={metadata.certificateServiceIds}
            />
          )}
        </DictionaryData>
      </div>
    );

  return (
    <DictionaryData load={list}>
      {({ templates, sources, certificateServiceIds }) => {
        const row = ({ id, draft, versions: [latest] }: DocumentTemplate) => (
          <button
            key={String(id)}
            type="button"
            className={
              dictionaryCard +
              " portal-action-card flex flex-wrap items-center justify-between gap-2 text-left transition-colors"
            }
            onClick={() =>
              serviceId
                ? open({ id, sources, certificateServiceIds })
                : navigate({ tab: "templates", template: String(id) })
            }
          >
            <span className="wrap-anywhere font-semibold">{draft?.title}</span>
            <span className="flex items-center gap-3">
              <Badge variant="secondary">{latest ? "Опубликована версия " + latest.version : "Черновик"}</Badge>
              {!serviceId && <PencilIcon aria-hidden className="size-4" />}
            </span>
          </button>
        );
        const linked = (t: DocumentTemplate) => !serviceId || t.services?.serviceIds.includes(serviceId);
        const current = templates
          .filter(linked)
          .filter(
            (t) =>
              (t.draft?.title ?? "").toLowerCase().includes(search.trim().toLowerCase()) &&
              (!state || Boolean(t.versions.length) === (state === "published")),
          );
        const others = templates.filter((t) => !linked(t));
        return (
          <div className={dictionaryListClass}>
            {serviceId ? (
              <Button className="w-fit" onClick={() => open({ id: 0n, sources, certificateServiceIds })}>
                <PlusIcon />
                Создать шаблон
              </Button>
            ) : (
              <div className="flex flex-wrap items-end gap-3">
                <DictionarySearch value={search} onChange={setSearch} />
                <label className={dictionaryFilterClass}>
                  Состояние
                  <select className={selectClass} value={state} onChange={(e) => setState(e.target.value)}>
                    <option value="">Все записи</option>
                    <option value="draft">Черновики</option>
                    <option value="published">Опубликованные</option>
                  </select>
                </label>
              </div>
            )}
            {!current.length && (
              <DictionaryEmpty>
                {serviceId
                  ? "В настройках шаблонов эта услуга пока не выбрана."
                  : search || state
                    ? "Ничего не найдено."
                    : "Шаблонов пока нет."}
              </DictionaryEmpty>
            )}
            {current.map(row)}
            {!!others.length && (
              <details>
                <summary className="cursor-pointer py-3 font-medium">Выбрать другой шаблон</summary>
                <div className="grid gap-3">{others.map(row)}</div>
              </details>
            )}
          </div>
        );
      }}
    </DictionaryData>
  );
}

function Editor({ initial, services, sources, certificateServiceIds, onCreated, serviceId }: {
  serviceId?: bigint;
  onCreated?: (id: bigint) => void;
  initial: DocumentTemplate;
  services: Service[];
  sources: DocumentMdmSource[];
  certificateServiceIds: bigint[];
}) {
  const [saved, setSaved] = useState(initial);
  const form = useRef<HTMLFormElement>(null);
  const [history, setHistory] = useState(() => templateHistory(initial));
  const { draft, serviceIds } = history.current;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [version, showVersion] = useState(0n);
  const selected = saved.versions.find(v => v.id === version);
  const snapshot = selected?.snapshot;
  const view = snapshot ?? draft;
  const latest = saved.versions[0];
  const publication = selected ?? latest;
  const published = latest?.snapshot;
  const registry = draft.fields.some(field => field.sourceKey.startsWith("registry."));
  const catalog = useCatalog();
  const kinds = catalog.active.filter(item => item.type === FileGenerateType.WORD_GEN_STUDY_CERTIFICATE ||
    item.type === FileGenerateType.WORD_GEN_APPLICATION_CERTIFICATE_ENROLLMENT);
  const legacyKinds = [...new Set(Object.values(view.certificateTypes))];
  const journalType = view.journalType || (legacyKinds.length === 1 ? legacyKinds[0] : 0);
  const missingKind = registry && !journalType && !Object.keys(draft.certificateTypes).length &&
    !serviceIds.some(id => certificateServiceIds.includes(id));
  const assigned = saved.services?.serviceIds ?? [];
  const dirty = !saved.id || !equals(DocumentDraftSchema, draft, saved.draft!) ||
    assigned.length !== serviceIds.length || !assigned.every(id => serviceIds.includes(id));

  function edit(change: (draft: DocumentDraft) => void, code?: CodeEdit) {
    const next = clone(DocumentDraftSchema, draft);
    change(next);
    if (equals(DocumentDraftSchema, draft, next)) return;
    setHistory(recordEdit(history, { draft: next, serviceIds }, code));
    setError("");
  }

  function move(direction: "undo" | "redo") {
    setHistory(h => moveHistory(h, direction));
    setError("");
  }

  useEffect(() => {
    if (busy || snapshot) return;
    const editor = form.current!;
    let focused = editor.contains(document.activeElement);
    function focus(e: FocusEvent) {
      focused = editor.contains(e.target as Node);
    }
    function shortcut(e: KeyboardEvent) {
      const direction = historyShortcut(e);
      const target = e.target;
      if (!direction || e.defaultPrevented || !(target instanceof HTMLElement)) return;
      if (!editor.contains(target) && !(focused && target === document.body)) return;
      if (target.isContentEditable || target.matches("input, textarea:not([data-template-code])")) return;
      e.preventDefault();
      move(direction);
    }
    document.addEventListener("focusin", focus);
    document.addEventListener("keydown", shortcut);
    return () => {
      document.removeEventListener("focusin", focus);
      document.removeEventListener("keydown", shortcut);
    };
  }, [busy, snapshot]);

  async function save(publish: boolean) {
    if (busy || snapshot || (publish && dirty)) return;
    setBusy(true);
    setError("");
    try {
      const { id, revision } = saved;
      const updated = publish
        ? await api.publishDocumentTemplate({ id, revision }, { timeoutMs: 30000 })
        : await api.saveDocumentTemplate({ id, revision, draft, services: { serviceIds } }, taskCallOptions);
      if (!id) onCreated?.(updated.id);
      setSaved(updated);
      setHistory(templateHistory(updated));
      toast.success(publish ? "Версия опубликована" : "Шаблон сохранён");
    } catch (cause) {
      const { code, rawMessage } = ConnectError.from(cause);
      setError(code === Code.Aborted ? "Шаблон изменён другим пользователем. Откройте его заново."
        : [Code.FailedPrecondition, Code.InvalidArgument, Code.AlreadyExists].includes(code) ? rawMessage
        : code === Code.PermissionDenied ? "Недостаточно прав для изменения шаблона."
        : publish ? "Не удалось опубликовать версию. Проверьте историю и повторите попытку."
        : "Не удалось сохранить черновик. Попробуйте ещё раз.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form ref={form} className="grid min-w-0 gap-3" onSubmit={e => { e.preventDefault(); void save(false); }}
      onKeyDown={e => {
        if (!e.ctrlKey || e.metaKey || e.defaultPrevented || !/Mac|iPhone|iPad/.test(navigator.platform)) return;
        if (!(e.target instanceof HTMLElement) || !e.target.matches("input, textarea:not([data-template-code])")) return;
        const direction = historyShortcut(e.nativeEvent);
        if (direction && document.execCommand(direction)) e.preventDefault();
      }}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">{snapshot ? "Опубликованная версия" : "Черновик шаблона"}</h2>
        <div className="flex flex-wrap gap-2">
          {!snapshot && <>
            <Button type="button" variant="outline" size="icon" disabled={busy || !history.undo.length}
              aria-label="Отменить изменение" title="Отменить (Ctrl+Z / ⌘Z)" onClick={() => move("undo")}><Undo2Icon /></Button>
            <Button type="button" variant="outline" size="icon" disabled={busy || !history.redo.length}
              aria-label="Повторить изменение" title="Повторить (Ctrl+Shift+Z / ⌘⇧Z)" onClick={() => move("redo")}><Redo2Icon /></Button>
          </>}
          <DocumentTrial draft={view} />
        </div>
        {latest && <label className={label}>
          История публикаций
          <select className={selectClass} value={String(version)} disabled={busy} onChange={e => showVersion(BigInt(e.target.value))}>
            <option value="0">Редактировать черновик</option>
            {saved.versions.map(v => <option key={String(v.id)} value={String(v.id)}>Версия {String(v.version)} · ID {String(v.id)}</option>)}
          </select>
        </label>}
      </div>
      {publication && (
        <p className="wrap-anywhere text-sm text-muted-foreground">
          Версия {String(publication.version)} · <TaskTime value={publication.createdAt} /> · {publication.createdBy}
          {snapshot && !!snapshot.autoPdfServiceIds.length && <span className="mt-1 block">
            Автоматическая выдача PDF · {snapshot.autoPdfServiceIds.map(id => {
              const service = services.find(s => s.id === id);
              return service ? documentServiceName(service) : String(id);
            }).join(", ")}
          </span>}
        </p>
      )}
      <div className="grid min-w-0 gap-3">
        <fieldset disabled={busy || !!snapshot} className={card}>
          <label className={label}>Название
            <Input value={view.title} required onChange={e => edit(d => { d.title = e.target.value; })} />
          </label>
          <label className={label}>Регистрация документа
            <select className={selectClass} value={journalType} disabled={!!snapshot || legacyKinds.length > 1 || serviceIds.some(id =>
                certificateServiceIds.includes(id) || !!published?.certificateTypes[String(id)])}
              onChange={event => {
                const kind = Number(event.target.value);
                if (kind && (serviceIds.length > 1 || serviceIds.some(id => !services.some(s => s.id === id && s.active === false)))) {
                  setError("Для регистрации выберите одну отключённую услугу для студентов или снимите привязки к услугам.");
                  return;
                }
                edit(d => {
                  d.journalType = kind;
                  for (const id of serviceIds) {
                    if (!kind) delete d.certificateTypes[String(id)];
                    else {
                      d.certificateTypes[String(id)] = kind;
                      d.autoPdfServiceIds = d.autoPdfServiceIds.filter(value => value !== id);
                      d.preparationServiceIds = d.preparationServiceIds.filter(value => value !== id);
                    }
                  }
                });
              }}>
              <option value="0">{legacyKinds.length > 1 ? "По настройкам услуг" : "Без регистрации"}</option>
              {kinds.map(k => <option key={k.type} value={k.type}>Журнал справок · {k.label}</option>)}
              {!!journalType && !kinds.some(k => k.type === journalType) && <option value={journalType}>Сохранённый вид справки</option>}
            </select>
          </label>
          {catalog.error && <p role="alert">Не удалось загрузить виды справок. Обновите страницу.</p>}
          {missingKind && <p role="alert">Для номера и даты из журнала выберите вид справки.</p>}
          {!!journalType && <p className="text-sm text-muted-foreground">При первом оформлении PDF журнал присвоит справке номер и дату. При повторной печати они сохранятся.</p>}
          <p className="text-sm text-muted-foreground">Укажите поля в тексте HTML в двойных фигурных скобках, например {"{{full_name}}"}. Скрипты и внешние ресурсы запрещены.</p>
          <div className="grid min-w-0 items-start gap-3 @min-[45rem]/page:grid-cols-[minmax(0,2fr)_minmax(19rem,1fr)]">
            {(["html", "css"] as const).map(key => (
              <TemplateCode key={key} fields={snapshot ? undefined : view.fields} language={key} value={view[key]}
                restore={!snapshot && history.restored?.language === key ? history.restored.selection : undefined}
                onChange={(value, code) => edit(d => { d[key] = value; }, code)} />
            ))}
          </div>
        </fieldset>
        <DocumentFields key={String(version)} sources={sources} draft={view} edit={edit} readOnly={busy || !!snapshot}
          services={services} serviceIds={snapshot ? undefined : serviceIds} />
        {(!snapshot || view.fields.some(field => field.sourceKey === "task.field")) && (
          <fieldset disabled={busy} className={card}>
            <legend className="font-semibold">{serviceId ? "Выдача документа" : "Услуги"}</legend>
            {!snapshot && <p className="text-sm text-muted-foreground">Настройки начнут действовать после публикации шаблона.</p>}
            {!snapshot && services.length === 0 && <p className="text-sm text-muted-foreground">Услуг пока нет.</p>}
            {!snapshot && services.length > 0 && (
              <div className="grid gap-3">
                {services.filter(service => !serviceId || service.id === serviceId).map(service => {
                  const key = String(service.id);
                  const linked = certificateServiceIds.includes(service.id) || !!published?.certificateTypes[key];
                  const journal = !!draft.certificateTypes[key] || !!journalType;
                  return <div key={key} className="grid min-w-0 gap-3 rounded-xl bg-muted/50 p-4 text-sm">
                    {serviceId && serviceIds.includes(service.id) ? <strong>{service.name}</strong> : (
                    <TaskToggleRow>
                      <Checkbox checked={serviceIds.includes(service.id)} disabled={busy ||
                        (!!journalType && !serviceIds.includes(service.id) && (serviceIds.length > 0 || (service.active && !linked)))}
                        onCheckedChange={checked => {
                          const ids = checked === true ? [...serviceIds, service.id] : serviceIds.filter(id => id !== service.id);
                          const next = clone(DocumentDraftSchema, draft);
                          if (checked === true && journalType && !linked) next.certificateTypes[key] = journalType;
                          if (checked !== true) detachDocumentService(next, service.id);
                          setHistory(recordEdit(history, { draft: next, serviceIds: ids }));
                          setError("");
                        }} />
                      <span className="wrap-anywhere">{documentServiceName(service)}{service.active === false && " (неактивна)"}</span>
                    </TaskToggleRow>)}
                    {serviceIds.includes(service.id) && (
                      <ServicePDF service={service} certificate={linked || journal}
                        busy={busy} checked={draft.autoPdfServiceIds.includes(service.id)}
                        change={checked => edit(d => {
                          if (checked) d.autoPdfServiceIds.push(service.id);
                          else {
                            d.autoPdfServiceIds = d.autoPdfServiceIds.filter(id => id !== service.id);
                            d.preparationServiceIds = d.preparationServiceIds.filter(id => id !== service.id);
                          }
                        })} />
                    )}
                    {draft.autoPdfServiceIds.includes(service.id) && !linked && !journal && (
                      <TaskToggleRow className="ml-6">
                        <Checkbox disabled={busy} checked={draft.preparationServiceIds.includes(service.id)}
                          onCheckedChange={checked => edit(d => {
                            d.preparationServiceIds = d.preparationServiceIds.filter(id => id !== service.id);
                            if (checked === true) d.preparationServiceIds.push(service.id);
                          })} />
                        <span>Разрешить исполнителю подготовить документ и проверить данные перед выдачей</span>
                      </TaskToggleRow>
                    )}
                  </div>;
                })}
              </div>
            )}
            {!missingKind && <DocumentTaskBindings draft={view} services={services} serviceIds={snapshot ? undefined : serviceIds} edit={edit} />}
          </fieldset>
        )}
      </div>
      {!snapshot && <>
        <p className="text-sm text-muted-foreground">
          {serviceIds.length > 1 || (published?.autoPdfServiceIds.length ?? 0) > 1
            ? "Публикация применит все изменения черновика ко всем связанным услугам."
            : "Публикация сохранит неизменяемую версию в справочнике."}
        </p>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <SaveButton saving={busy && dirty} disabled={busy || !dirty} label="Сохранить" />
          <Button type="button" variant="outline" disabled={busy || dirty || missingKind || (!saved.hasUnpublishedServiceChanges && published && equals(DocumentDraftSchema, draft, published))}
            onClick={() => void save(true)}>Опубликовать версию</Button>
          {serviceId && (published?.autoPdfServiceIds.includes(serviceId) || !!published?.certificateTypes[String(serviceId)]) &&
            services.some(s => s.id === serviceId && s.active === false) && (
              <Button asChild><Link to="?edit=info">Перейти к включению услуги</Link></Button>
            )}
        </div>
      </>}
    </form>
  );
}
