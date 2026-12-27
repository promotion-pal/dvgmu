import { useSearchParams } from "react-router-dom";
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
import { documentTemplates as api, listTaskServices, taskCallOptions } from "@/features/tasks/api";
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
          onClick={() => (serviceId ? open(undefined) : navigate({ tab: "templates" }))}
        >
          <ArrowLeftIcon />К шаблонам
        </Button>
        <DictionaryData key={String(id)} load={load}>
          {({ template, services, metadata }) => (
            <Editor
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

function Editor({ initial, services, sources, certificateServiceIds, onCreated }: {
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
            <legend className="font-semibold">Услуги</legend>
            {!snapshot && <p className="text-sm text-muted-foreground">Привязки услуг и настройки выдачи PDF вступят в силу после публикации.</p>}
            {!snapshot && services.length === 0 && <p className="text-sm text-muted-foreground">Услуг пока нет.</p>}
            {!snapshot && services.length > 0 && (
              <div className="grid max-h-56 gap-2 overflow-auto p-1 @min-[45rem]/page:grid-cols-2">
                {services.map(service => (
                  <div key={String(service.id)} className="grid min-w-0 content-start gap-2 text-sm">
                    <TaskToggleRow>
                      <Checkbox checked={serviceIds.includes(service.id)} disabled={busy}
                        onCheckedChange={checked => {
                          const ids = checked === true ? [...serviceIds, service.id] : serviceIds.filter(id => id !== service.id);
                          const next = clone(DocumentDraftSchema, draft);
                          if (checked !== true) detachDocumentService(next, service.id);
                          setHistory(recordEdit(history, { draft: next, serviceIds: ids }));
                          setError("");
                        }} />
                      <span className="wrap-anywhere">{documentServiceName(service)}{service.active === false && " (неактивна)"}</span>
                    </TaskToggleRow>
                    {serviceIds.includes(service.id) && (
                      <ServicePDF service={service} certificate={certificateServiceIds.includes(service.id)}
                        busy={busy} checked={draft.autoPdfServiceIds.includes(service.id)}
                        change={checked => edit(d => {
                          if (checked) d.autoPdfServiceIds.push(service.id);
                          else {
                            d.autoPdfServiceIds = d.autoPdfServiceIds.filter(id => id !== service.id);
                            d.preparationServiceIds = d.preparationServiceIds.filter(id => id !== service.id);
                          }
                        })} />
                    )}
                    {draft.autoPdfServiceIds.includes(service.id) && !certificateServiceIds.includes(service.id) && (
                      <TaskToggleRow className="ml-6">
                        <Checkbox disabled={busy} checked={draft.preparationServiceIds.includes(service.id)}
                          onCheckedChange={checked => edit(d => {
                            d.preparationServiceIds = d.preparationServiceIds.filter(id => id !== service.id);
                            if (checked === true) d.preparationServiceIds.push(service.id);
                          })} />
                        <span>Разрешить исполнителю подготовить документ и проверить данные перед выдачей</span>
                      </TaskToggleRow>
                    )}
                  </div>
                ))}
              </div>
            )}
            <DocumentTaskBindings draft={view} services={services} serviceIds={snapshot ? undefined : serviceIds} edit={edit} />
          </fieldset>
        )}
      </div>
      {!snapshot && <>
        <p className="text-sm text-muted-foreground">Публикация сохранит неизменяемую версию в справочнике.</p>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <SaveButton saving={busy && dirty} disabled={busy || !dirty} label="Сохранить" />
          <Button type="button" variant="outline" disabled={busy || dirty || (!saved.hasUnpublishedServiceChanges && published && equals(DocumentDraftSchema, draft, published))}
            onClick={() => void save(true)}>Опубликовать версию</Button>
        </div>
      </>}
    </form>
  );
}
