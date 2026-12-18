import type { JsonObject, JsonValue } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import type {
  DocumentDraft, DocumentResult, DocumentScenario, DocumentSource,
} from "@fesmu/contract/tasks/service/document_template_service_pb";
import { FileTextIcon, FlaskConicalIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { documentTemplates as api } from "@/features/tasks/api";
import { PdfPreview } from "@/shared/components/pdf-preview";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/shared/ui/dialog";
import { ValueInput } from "./scenario-fields";
import { asJson } from "./scenario-field-values";
import { changeExample, emptyExample, previewInputs } from "./scenario-preview-values";

type Props = { draft: DocumentDraft; scenario?: DocumentScenario; sources: DocumentSource[] };

function message(cause: unknown) {
  const { code, rawMessage } = ConnectError.from(cause);
  if (code === Code.InvalidArgument || code === Code.FailedPrecondition) return rawMessage;
  if (code === Code.PermissionDenied) return "Недостаточно прав для пробного заполнения.";
  return "Не удалось получить данные предпросмотра. Повторите попытку.";
}

export function ScenarioPreview(props: Props) {
  const { draft, scenario } = props;
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" disabled={!draft.html.trim()}><FlaskConicalIcon />Пробное заполнение</Button>
      </DialogTrigger>
      <DialogContent className="max-h-[94dvh] grid-cols-1 grid-rows-[auto_minmax(0,1fr)] gap-4 overflow-hidden sm:max-w-3xl">
        <DialogHeader className="pr-8">
          <DialogTitle>Пробное заполнение</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            {scenario ? [scenario.moduleLabel, scenario.scenarioLabel, scenario.purposeLabel].join(" · ") : draft.title || "Шаблон без набора примеров"}
          </DialogDescription>
        </DialogHeader>
        <Trial {...props} />
      </DialogContent>
    </Dialog>
  );
}

function Trial({ draft, scenario, sources }: Props) {
  const [initial] = useState(() => previewInputs(draft, scenario, sources));
  const { fields, used } = initial;
  const [values, setValues] = useState<JsonObject>(initial.values);
  const [manual, setManual] = useState<JsonObject>(initial.manual);
  const [result, setResult] = useState<DocumentResult>();
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(true);
  const [rendering, setRendering] = useState(false);
  const [pdf, setPdf] = useState<Uint8Array>();
  const [retry, setRetry] = useState(0);
  const target = scenario?.target;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(async () => {
      try {
        const response = await api.previewDocument({ draft, target, values, manual, prepareOnly: true },
          { timeoutMs: 10000, signal });
        if (!signal.aborted) setResult(response);
      } catch (cause) {
        if (!signal.aborted) setError(message(cause));
      } finally {
        if (!signal.aborted) setChecking(false);
      }
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [draft, target, values, manual, retry]);

  function check() {
    setError("");
    setChecking(true);
  }

  function editExample(key: string, value?: JsonValue) {
    check();
    setValues({ ...values, [key]: value ?? null });
    setManual(changeExample(fields, manual, key, value));
  }

  async function render() {
    setRendering(true);
    try {
      const response = await api.previewDocument({ draft, target, values, manual }, { timeoutMs: 30000 });
      if (response.content.length) setPdf(response.content);
      else setError("Сервис не вернул PDF. Повторите попытку.");
    } catch (cause) {
      setError(message(cause));
    } finally {
      setRendering(false);
    }
  }

  if (pdf) return (
    <div className="grid min-h-0 gap-3 overflow-auto">
      <Button type="button" variant="outline" className="w-fit" onClick={() => setPdf(undefined)}>Изменить данные</Button>
      <PdfPreview content={pdf} title={draft.title || "Пробное заполнение"} />
    </div>
  );

  const missing = checking || error ? [] : result?.missing ?? [];
  return (
    <div className="grid min-h-0 grid-cols-1 grid-rows-[minmax(0,1fr)_auto] gap-3">
      <fieldset disabled={rendering} className="grid min-w-0 content-start gap-4 overflow-y-auto p-1">
        <p className="text-muted-foreground">Используйте вымышленные данные. Заявки и записи в журнале не создаются.</p>
        {used.length > 0 && (
          <details className="min-w-0 rounded-lg border bg-muted/30 p-3">
            <summary className="cursor-pointer font-medium">Тестовые данные источников · {used.length}</summary>
            <p className="mt-1 text-xs text-muted-foreground">Очистите значение, чтобы проверить поведение при отсутствии данных.</p>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {used.map(source => (
                <div key={source.key} className="grid min-w-0 content-start gap-1.5">
                  <span className="font-medium wrap-anywhere">{source.label}</span>
                  <ValueInput field={{ ...source, maxLength: 0 }} aria-label={"Источник · " + source.label}
                    value={values[source.key]} onChange={value => editExample(source.key, value)} />
                </div>
              ))}
            </div>
          </details>
        )}
        <div className="grid min-w-0 gap-4 sm:grid-cols-2">
          {fields.map((field, i) => {
            const { name, source, hint, required } = field;
            const label = field.label || name;
            const editable = source === "manual" || (result?.editable.includes(name) && emptyExample(values[source]));
            const note = source === "manual" ? "Вручную" : source === "constant" ? "Постоянное значение"
              : editable ? "Нет данных · введите вручную" : sources.find(s => s.key === source)?.label;
            const value = editable
              ? Object.hasOwn(manual, name) ? manual[name] : asJson(field.defaultValue)
              : result?.resolved?.[name];
            return (
              <div key={i} className="grid min-w-0 content-start gap-1.5">
                <div className="wrap-anywhere">
                  <span className="font-medium">{label}{required && " *"}</span>
                  <p className="text-xs text-muted-foreground">{note}</p>
                </div>
                <ValueInput field={field} aria-label={label} value={value} disabled={!editable || rendering}
                  onChange={next => { check(); setManual({ ...manual, [name]: next ?? null }); }} />
                {hint && <p className="text-xs wrap-anywhere text-muted-foreground">{hint}</p>}
                {missing.includes(name) && <p className="text-xs text-destructive">Не заполнено обязательное поле</p>}
              </div>
            );
          })}
        </div>
      </fieldset>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
        {error ? (
          <>
            <span role="alert" className="max-h-20 min-w-0 flex-1 overflow-y-auto wrap-anywhere text-destructive">{error}</span>
            <Button type="button" variant="outline" onClick={() => { check(); setRetry(retry + 1); }}>Повторить проверку</Button>
          </>
        ) : (
          <>
            <span role="status" className="max-h-20 min-w-0 flex-1 overflow-y-auto wrap-anywhere text-muted-foreground">
              {checking ? "Проверяем данные…" : missing.length
                ? "Заполните " + fields.filter(f => missing.includes(f.name)).map(f => "«" + (f.label || f.name) + "»").join(", ")
                : "Обязательные поля заполнены"}
            </span>
            <Button type="button" disabled={checking || rendering || !!missing.length} onClick={() => void render()}>
              <FileTextIcon />{rendering ? "Готовим PDF…" : "Сформировать PDF"}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
