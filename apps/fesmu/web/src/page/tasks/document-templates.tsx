import { clone, create, equals } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import {
  DocumentDraftSchema, DocumentTemplateSchema, type DocumentDraft, type DocumentTemplate,
} from "@fesmu/contract/tasks/service/document_template_service_pb";
import { ArrowLeftIcon, EyeIcon, PlusIcon } from "lucide-react";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { documentTemplates as api, taskCallOptions } from "@/features/tasks/api";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { DictionaryData, SaveButton, dictionaryCard, selectClass } from "./dictionary-shared";
import { DocumentScenarios } from "./document-scenarios";
import { documentPreview } from "./document-preview";
import { TemplateCode } from "./template-code";
import { TaskTime } from "./task-time";

const label = "grid min-w-0 gap-1.5 text-sm font-medium";
const card = dictionaryCard + " grid gap-3";
const list = (signal: AbortSignal) => api.listDocumentTemplates({}, { ...taskCallOptions, signal });

export function DocumentTemplates() {
  const [id, open] = useState<bigint>();
  const load = useCallback(async (signal: AbortSignal) =>
    id ? api.getDocumentTemplate({ id }, { ...taskCallOptions, signal }) : create(DocumentTemplateSchema, { draft: {} }),
  [id]);

  if (id !== undefined) return (
    <div className="grid min-w-0 gap-3">
      <Button variant="ghost" className="w-fit" onClick={() => open(undefined)}><ArrowLeftIcon />К шаблонам</Button>
      <DictionaryData key={String(id)} load={load}>
        {template => <Editor initial={template} />}
      </DictionaryData>
    </div>
  );

  return <DictionaryData load={list}>
    {({ templates }) => (
      <div className="grid gap-3">
        <Button className="w-fit" onClick={() => open(0n)}><PlusIcon />Создать шаблон</Button>
        {!templates.length && <p className={dictionaryCard}>Шаблонов пока нет.</p>}
        {templates.map(({ id, draft, versions: [latest] }) => (
          <button key={String(id)} type="button" className={dictionaryCard + " flex flex-wrap items-center justify-between gap-2 text-left hover:bg-muted"}
            onClick={() => open(id)}>
            <span className="wrap-anywhere font-semibold">{draft?.title}</span>
            <Badge variant="secondary">{latest ? "Опубликована версия " + latest.version : "Черновик"}</Badge>
          </button>
        ))}
      </div>
    )}
  </DictionaryData>;
}

function fitPage(frame: HTMLIFrameElement | null) {
  if (!frame) return;
  const observer = new ResizeObserver(([{ contentRect }]) => {
    const scale = Math.min(contentRect.width / frame.offsetWidth, contentRect.height / frame.offsetHeight);
    frame.style.transform = `scale(${scale})`;
  });
  observer.observe(frame.parentElement!);
  return () => observer.disconnect();
}

function Editor({ initial }: { initial: DocumentTemplate }) {
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState(initial.draft!);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState("");
  const [version, showVersion] = useState(0n);
  const selected = saved.versions.find(v => v.id === version);
  const snapshot = selected?.snapshot;
  const view = snapshot ?? draft;
  const latest = saved.versions[0];
  const publication = selected ?? latest;
  const published = latest?.snapshot && {
    ...latest.snapshot, scenarios: latest.snapshot.scenarios.map(b => ({ ...b, snapshot: [] })),
  };
  const dirty = !saved.id || !equals(DocumentDraftSchema, draft, saved.draft!);

  function edit(change: (draft: DocumentDraft) => void) {
    const next = clone(DocumentDraftSchema, draft);
    change(next);
    setDraft(next);
    setError("");
  }

  async function save(publish: boolean) {
    if (busy || snapshot || (publish && dirty)) return;
    setBusy(true);
    setError("");
    try {
      const { id, revision } = saved;
      const updated = publish
        ? await api.publishDocumentTemplate({ id, revision }, { timeoutMs: 30000 })
        : await api.saveDocumentTemplate({ id, revision, draft }, taskCallOptions);
      setSaved(updated);
      setDraft(updated.draft!);
      toast.success(publish ? "Версия опубликована" : "Черновик сохранён");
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
    <form className="grid min-w-0 gap-3" onSubmit={e => { e.preventDefault(); void save(false); }}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">{snapshot ? "Опубликованная версия" : "Черновик шаблона"}</h2>
        <Dialog onOpenChange={open => setPreview(open ? documentPreview(view.html, view.css) : "")}>
          <DialogTrigger asChild>
            <Button type="button" variant="outline" disabled={!view.html.trim()}><EyeIcon />Предпросмотр</Button>
          </DialogTrigger>
          <DialogContent className="h-[96dvh] max-h-[96dvh] grid-rows-[auto_minmax(0,1fr)] gap-3 p-3 sm:max-w-[min(calc(100%_-_2rem),max(36rem,68dvh))] sm:p-4">
            <DialogHeader className="pr-8">
              <DialogTitle>Предпросмотр шаблона</DialogTitle>
              <DialogDescription>Вместо данных показаны имена полей. Переносы строк и страниц в PDF могут отличаться.</DialogDescription>
            </DialogHeader>
            <div className="grid min-h-0 min-w-0 grid-cols-1 grid-rows-1 place-items-center overflow-hidden rounded-md border bg-muted">
              <iframe ref={fitPage} title="Предпросмотр HTML" sandbox="" srcDoc={preview} className="block h-[297mm] w-[210mm] max-w-none bg-white shadow-sm" />
            </div>
          </DialogContent>
        </Dialog>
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
        </p>
      )}
      <fieldset disabled={busy || !!snapshot} className="grid min-w-0 gap-3">
        <section className={card}>
          <label className={label}>Название
            <Input value={view.title} required onChange={e => edit(d => { d.title = e.target.value; })} />
          </label>
          <p className="text-sm text-muted-foreground">Укажите поля в тексте HTML в двойных фигурных скобках, например {"{{full_name}}"}. Скрипты и внешние ресурсы запрещены.</p>
          <div className="grid min-w-0 items-start gap-3 lg:grid-cols-[minmax(0,2fr)_minmax(19rem,1fr)]">
            {(["html", "css"] as const).map(key => (
              <TemplateCode key={key} fields={snapshot ? undefined : view.fields} language={key} value={view[key]} onChange={value => edit(d => { d[key] = value; })} />
            ))}
          </div>
        </section>
      </fieldset>
      <fieldset className="grid min-w-0 gap-3" disabled={busy}>
        <DocumentScenarios key={String(version)} draft={view} edit={edit} readOnly={!!snapshot} />
      </fieldset>
      {!snapshot && <>
        <p className="text-sm text-muted-foreground">Публикация сохранит версию в справочнике. Она не изменит заявки и справки.</p>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <SaveButton saving={busy && dirty} disabled={busy || !dirty} label="Сохранить черновик" />
          <Button type="button" variant="outline" disabled={busy || dirty || (published && equals(DocumentDraftSchema, draft, published))}
            onClick={() => void save(true)}>Опубликовать версию</Button>
        </div>
      </>}
    </form>
  );
}
