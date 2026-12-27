import type { Service } from "@fesmu/contract/tasks/entity/service_pb";
import { FormFieldType, type FormField } from "@fesmu/contract/tasks/entity/service_form_pb";
import type { DocumentDraft, DocumentField } from "@fesmu/contract/tasks/service/document_template_service_pb";
import { asJson } from "../../shared/components/document/document-values.ts";

export type TaskForms = ReadonlyMap<string, FormField[] | null>;

export function documentServiceName(service: Pick<Service, "id" | "name" | "code">) {
  if (/^service-[a-f0-9]+$/i.test(service.code)) return service.name;
  return `${service.name} · ${service.code} (№ ${service.id})`;
}

const taskProperties = [
  { code: "@title", name: "Тема заявки", type: FormFieldType.SHORT_TEXT },
  { code: "@description", name: "Описание заявки", type: FormFieldType.LONG_TEXT },
  { code: "@number", name: "Номер заявки", type: FormFieldType.SHORT_TEXT },
  { code: "@date", name: "Дата регистрации", type: FormFieldType.DATE },
  { code: "@result", name: "Результат выполнения", type: FormFieldType.LONG_TEXT },
];

export function taskFieldOptions(type: string, fields: FormField[] = []) {
  function compatible(item: Pick<FormField, "type">) {
    if (item.type === FormFieldType.ATTACHMENT || item.type === FormFieldType.UNSPECIFIED) return false;
    return type === "text" || type === "multiline" ||
      (type === "date" && item.type === FormFieldType.DATE) ||
      (type === "number" && item.type === FormFieldType.NUMBER) ||
      (type === "boolean" && item.type === FormFieldType.BOOLEAN);
  }
  return { properties: taskProperties.filter(compatible), answers: fields.filter(compatible) };
}

export function taskFieldPatch(field: DocumentField, id: string, code: string) {
  const taskFields = { ...field.taskFields };
  if (code) taskFields[id] = code;
  else delete taskFields[id];
  return { taskFields };
}

export function detachDocumentService(draft: DocumentDraft, serviceId: bigint) {
  draft.preparationServiceIds = (draft.preparationServiceIds ?? []).filter(id => id !== serviceId);
  draft.autoPdfServiceIds = draft.autoPdfServiceIds.filter(id => id !== serviceId);
  const id = String(serviceId);
  delete draft.certificateTypes[id];
  for (const field of draft.fields) {
    delete field.taskFields[id];
    delete field.serviceValues[id];
  }
}

function exceedsPdfLimits(field: DocumentField, answer: FormField) {
  const settings = answer.settings;
  if (field.type === "number") {
    const bounds = settings.case === "number" ? settings.value : undefined;
    return (field.min !== undefined && (bounds?.min ?? -Infinity) < field.min) ||
      (field.max !== undefined && (bounds?.max ?? Infinity) > field.max);
  }
  if (field.maxLength && (answer.type === FormFieldType.SHORT_TEXT || answer.type === FormFieldType.LONG_TEXT)) {
    return settings.case !== "text" || settings.value.maxLength > field.maxLength;
  }
  return false;
}

export function pdfWarnings(draft: DocumentDraft, forms: TaskForms, names: Map<string, string>) {
  const warnings: string[] = [];
  if (!draft.autoPdfServiceIds.length) return warnings;
  for (const field of draft.fields) {
    const label = field.label || field.name;
    const value = asJson(field.defaultValue);
    const empty = value == null || (typeof value === "string" && !value.trim()) || (Array.isArray(value) && !value.length);
    if (field.required && empty) {
      const key = field.sourceKey;
      if (field.executorInput) {
        if (draft.autoPdfServiceIds.some(id => !draft.preparationServiceIds.includes(id))) warnings.push("«" + label + "» требует подготовки документа исполнителем.");
      } else if (!key && !field.mdmKey) {
        warnings.push("«" + label + "» заполняется вручную. Задайте значение по умолчанию или выберите источник данных.");
      } else if (key.startsWith("registry.")) {
        if (!warnings.some(w => w.includes("из журнала деканата"))) {
          warnings.push("Поле «" + label + "» заполняется из журнала деканата. Для студенческой услуги выберите вид справки. Для обычной заявки смените источник данных.");
        }
      } else if (key === "employee.department" ||
        (key.startsWith("order.") && key !== "order.task_number" && key !== "order.date")) {
        warnings.push("«" + label + "» недоступно для заявок. Выберите другой источник или задайте значение по умолчанию.");
      }
    }
    if (field.sourceKey !== "task.field") continue;
    for (const serviceId of draft.autoPdfServiceIds) {
      const id = String(serviceId);
  delete draft.certificateTypes[id];
      const code = field.taskFields[id];
      const fields = forms.get(id);
      if (code && !code.startsWith("@") && fields == null) continue;
      const { properties, answers } = taskFieldOptions(field.type, fields ?? []);
      const property = properties.find(item => item.code === code);
      const answer = answers.find(item => item.code === code);
      const service = names.get(id) || id;
      if (!property && !answer) {
        warnings.push("«" + label + "» — выберите совместимое поле заявки для услуги «" + service + "».");
      } else if (field.required && empty && (property ? property.code === "@description" : !answer?.required)) {
        warnings.push("«" + label + "» может остаться пустым в услуге «" + service + "». Выберите обязательный источник или задайте значение по умолчанию.");
      } else if (answer && field.required && empty && exceedsPdfLimits(field, answer)) {
        warnings.push("Ограничения поля «" + label + "» строже, чем в услуге «" + service + "». Согласуйте ограничения или задайте значение по умолчанию.");
      }
    }
  }
  return warnings;
}
