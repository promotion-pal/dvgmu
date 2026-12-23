import { TaskToggleRow } from "@/features/tasks/task-toggle-row";
import type { Service } from "@fesmu/contract/tasks/entity/service_pb";
import type { DocumentDraft, DocumentField } from "@fesmu/contract/tasks/service/document_template_service_pb";
import { CommonServiceError } from "@/shared/components/state";
import { Button } from "@/shared/ui/button";
import { Checkbox } from "@/shared/ui/checkbox";
import { selectClass } from "./dictionary-shared";
import { useTaskForms } from "./document-task-forms";
import { documentServiceName, pdfWarnings, taskFieldOptions, taskFieldPatch, type TaskForms } from "./document-task-values";

export function ServicePDF({ service, certificate, checked, busy, change }: {
  service: Service;
  certificate: boolean;
  checked: boolean;
  busy: boolean;
  change: (checked: boolean) => void;
}) {
  if (certificate) return <div className="ml-6 text-muted-foreground">
    Справку выдают через журнал.
    {checked && <Button variant="outline" type="button" size="sm" className="mt-1 block" disabled={busy}
      onClick={() => change(false)}>Отключить автовыдачу PDF<span className="sr-only"> · {documentServiceName(service)}</span></Button>}
  </div>;
  return <TaskToggleRow className="ml-6">
    <Checkbox disabled={busy} checked={checked} onCheckedChange={value => change(value === true)} />
    <span>Выдавать PDF при завершении<span className="sr-only"> · {documentServiceName(service)}</span></span>
  </TaskToggleRow>;
}

function linkedServices(fields: DocumentField[]) {
  return [...new Set(fields.flatMap(field => Object.keys(field.taskFields)))];
}

export function DocumentTaskBindings({ draft, services, serviceIds, edit }: {
  draft: DocumentDraft;
  services: Service[];
  serviceIds?: bigint[];
  edit: (change: (draft: DocumentDraft) => void) => void;
}) {
  const names = new Map(services.map(service => [String(service.id), documentServiceName(service)]));
  const selected = serviceIds?.map(String);
  const ids = draft.fields.some(field => field.sourceKey === "task.field") ? selected ?? linkedServices(draft.fields) : [];
  const { forms, retry } = useTaskForms(ids);
  const failed = ids.filter(id => forms.get(id) === null);
  const warnings = selected ? pdfWarnings(draft, forms, names) : [];
  return <>
    {!!failed.length && <CommonServiceError service="форм заявок" onRetry={retry}
      hint={"Не загружены формы услуг: " + failed.map(id => names.get(id) || id).join(", ")} />}
    <DocumentTaskFields fields={draft.fields} forms={forms} serviceNames={names} serviceIds={selected}
      change={(index, patch) => edit(d => Object.assign(d.fields[index], patch))} />
    {!!warnings.length && <div role="alert" className="grid gap-1 rounded-md border border-destructive/40 p-3 text-sm">
      <p className="font-medium">Проверьте поля для автоматической выдачи PDF</p>
      <ul className="list-disc space-y-1 pl-5 wrap-anywhere">
        {warnings.map((warning, i) => <li key={i}>{warning}</li>)}
      </ul>
    </div>}
  </>;
}

export function DocumentTaskFields({ fields, serviceNames, serviceIds, forms, change }: {
  fields: DocumentField[];
  serviceNames: Map<string, string>;
  serviceIds?: string[];
  forms: TaskForms;
  change: (index: number, patch: Partial<DocumentField>) => void;
}) {
  const bindings = fields.map((field, index) => ({ field, index })).filter(({ field }) => field.sourceKey === "task.field");
  if (!bindings.length) return null;
  const ids = serviceIds ?? linkedServices(fields);
  return <div className="grid min-w-0 gap-3 border-t pt-3 text-sm">
    <h3 className="font-semibold">Поля заявки по услугам</h3>
    {!ids.length && <p className="text-muted-foreground">
      {serviceIds ? "Выберите услугу выше, чтобы связать поля заявки с шаблоном." : "В этой версии поля заявки не выбраны."}
    </p>}
    {ids.map(id => {
      const name = serviceNames.get(id) || "Услуга № " + id;
      const form = forms.get(id);
      return <fieldset key={id} disabled={!serviceIds} className="grid min-w-0 gap-2 rounded-lg border p-3">
        <legend className="max-w-full px-1 font-medium wrap-anywhere">{name}</legend>
        {form === undefined && <p className="text-xs text-muted-foreground">Загружаем форму…</p>}
        <div aria-hidden="true" className="hidden gap-3 text-xs text-muted-foreground @min-[45rem]/page:grid @min-[45rem]/page:grid-cols-2">
          <span>Поле шаблона</span><span>Поле заявки</span>
        </div>
        {bindings.map(({ field, index }) => {
          const { properties, answers } = taskFieldOptions(field.type, form ?? []);
          const code = field.taskFields[id] ?? "";
          const missing = code && ![...properties, ...answers].some(item => item.code === code);
          const title = field.label.trim() || field.name;
          return <label key={field.name} className="grid min-w-0 items-center gap-1.5 @min-[45rem]/page:grid-cols-2 @min-[45rem]/page:gap-3">
            <span className="wrap-anywhere">{title}
              {title !== field.name && <span className="ml-2 font-mono text-xs text-muted-foreground">{field.name}</span>}
            </span>
            <span className="grid min-w-0 gap-1">
              <select className={selectClass} value={code} aria-label={title + " · " + name} aria-invalid={!!missing && !!form}
                onChange={e => change(index, taskFieldPatch(field, id, e.target.value))}>
                <option value="">Выберите поле</option>
                {missing && <option disabled value={code}>{form ? "Недоступно · " : ""}{code}</option>}
                {!!properties.length && <optgroup label="Данные заявки">
                  {properties.map(item => <option key={item.code} value={item.code}>{item.name}</option>)}
                </optgroup>}
                {!!answers.length && <optgroup label="Ответы формы">
                  {answers.map(item => <option key={item.code} value={item.code}>{item.name}</option>)}
                </optgroup>}
              </select>
              {form && !properties.length && !answers.length && <span className="text-xs text-muted-foreground">
                Нет полей этого типа. Для вывода любого ответа без вложений выберите «Текст».
              </span>}
            </span>
          </label>;
        })}
      </fieldset>;
    })}
  </div>;
}
