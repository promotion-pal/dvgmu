import { FormFieldType, type FormField } from "@fesmu/contract/tasks/entity/service_form_pb";
import type { DocumentField, DocumentVersion } from "@fesmu/contract/tasks/service/document_template_service_pb";
import type { WorkflowStage } from "@fesmu/contract/tasks/service/service_routes_service_pb";

export type ServiceTemplateBinding = {
  versionId: bigint;
  stageCode: string;
  fields: Record<string, { code: string; options: Record<string, string> }>;
};

export type BindingContext = {
  versions: DocumentVersion[];
  stages: Pick<WorkflowStage, "code" | "name">[];
  fields: FormField[];
};

export function bindingChoices(versions: DocumentVersion[]) {
  return versions.flatMap(({ id, version, snapshot }) =>
    snapshot && id > 0n ? [{
      title: snapshot.title + " · Версия " + version,
      versionId: id,
      variables: snapshot.fields,
    }] : []);
}

export function compatibleField(form: FormField, field: DocumentField) {
  if (field.required && !form.required) return false;
  const settings = form.settings;
  switch (form.type) {
    case FormFieldType.SHORT_TEXT:
    case FormFieldType.LONG_TEXT: {
      const max = settings.case === "text" ? settings.value.maxLength : 0;
      return (field.type === "multiline" || (field.type === "text" && form.type === FormFieldType.SHORT_TEXT))
        && (!field.maxLength || (max > 0 && max <= field.maxLength));
    }
    case FormFieldType.NUMBER: {
      const bounds = settings.case === "number" ? settings.value : undefined;
      return field.type === "number" && (field.min === undefined || (bounds?.min ?? -Infinity) >= field.min)
        && (field.max === undefined || (bounds?.max ?? Infinity) <= field.max);
    }
    case FormFieldType.DATE: return field.type === "date";
    case FormFieldType.BOOLEAN: return field.type === "boolean";
    case FormFieldType.TIME: return field.type === "text" && (!field.maxLength || field.maxLength >= 5);
    case FormFieldType.SINGLE_CHOICE:
    case FormFieldType.MULTIPLE_CHOICE:
      return field.type === (form.type === FormFieldType.SINGLE_CHOICE ? "choice" : "multi")
        && settings.case === "choice" && settings.value.options.length > 0
        && settings.value.options.length <= field.options.length;
    default: return false;
  }
}

export function bindingErrors(context: BindingContext, value?: ServiceTemplateBinding) {
  if (!value) return [];
  const choice = bindingChoices(context.versions).find(item => item.versionId === value.versionId);
  if (!choice) return ["Версия шаблона недоступна."];
  const errors: string[] = [];
  if (value.stageCode && !context.stages.some(s => s.code === value.stageCode)) errors.push("Выберите доступный этап.");
  if (Object.keys(value.fields).some(key => !choice.variables.some(f => f.name === key))) errors.push("В привязке есть неизвестные поля.");
  for (const field of choice.variables) {
    if (!Object.hasOwn(value.fields, field.name)) continue;
    const mapping = value.fields[field.name];
    const form = context.fields.find(f => f.code === mapping?.code);
    const label = field.label;
    if (!form || !compatibleField(form, field)) {
      errors.push("Выберите совместимое поле формы для «" + label + "».");
    } else if (form.settings.case === "choice") {
      const options = form.settings.value.options;
      const codes = options.map(o => mapping.options[o.code]);
      if (new Set(codes).size !== codes.length || codes.some(code => !field.options.some(o => o.code === code))) {
        errors.push("Сопоставьте каждый вариант «" + label + "» с отдельным вариантом шаблона.");
      }
    }
  }
  return errors;
}
