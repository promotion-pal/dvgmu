import { FormFieldType, type FormField } from "@fesmu/contract/tasks/entity/service_form_pb";
import type { DocumentField, DocumentTarget, DocumentVersion } from "@fesmu/contract/tasks/service/document_template_service_pb";
import type { WorkflowStage } from "@fesmu/contract/tasks/service/service_routes_service_pb";

export type ServiceTemplateBinding = {
  versionId: bigint;
  target?: DocumentTarget;
  stageCode: string;
  fields: Record<string, { code: string; options: Record<string, string> }>;
};

export type BindingContext = {
  versions: DocumentVersion[];
  stages: Pick<WorkflowStage, "code" | "name">[];
  fields: FormField[];
};

export function bindingKey({ versionId, target }: Pick<ServiceTemplateBinding, "versionId" | "target">) {
  return [versionId, target?.module, target?.scenario, target?.purpose].join("/");
}

export function bindingChoices(versions: DocumentVersion[]) {
  return versions.flatMap(({ id, version, snapshot }) => {
    if (!snapshot || id <= 0n) return [];
    const sets = snapshot.scenarios.length ? snapshot.scenarios.filter(s => s.target?.module === "tasks") : [undefined];
    return sets.map(set => {
      const target = set?.target;
      const title = [snapshot.title, "Версия " + version, target && target.scenario + " / " + target.purpose].filter(Boolean).join(" · ");
      const groups = new Map<string, DocumentField[]>();
      for (const field of snapshot.fields) {
        const source = set && Object.hasOwn(set.sources, field.name) ? set.sources[field.name] : field.source;
        if (source !== "manual" && !source.startsWith("form.")) continue;
        const key = source === "manual" ? "manual." + field.name : source;
        const group = groups.get(key) ?? [];
        group.push(field);
        groups.set(key, group);
      }
      return { title, groups, versionId: id, target };
    });
  });
}

export function compatibleField(form: FormField, group: DocumentField[]) {
  return group.every(field => {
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
  });
}

export function bindingErrors(context: BindingContext, value?: ServiceTemplateBinding) {
  if (!value) return [];
  const choice = bindingChoices(context.versions).find(item => bindingKey(item) === bindingKey(value));
  if (!choice) return ["Версия шаблона или набор полей недоступны."];
  const errors: string[] = [];
  if (value.stageCode && !context.stages.some(s => s.code === value.stageCode)) errors.push("Выберите доступный этап.");
  if (Object.keys(value.fields).some(key => !choice.groups.has(key))) errors.push("В привязке есть неизвестные поля.");
  for (const [key, group] of choice.groups) {
    const mapping = value.fields[key];
    if (!mapping && key.startsWith("manual.")) continue;
    const form = context.fields.find(f => f.code === mapping?.code);
    const label = group.map(f => f.label).join(", ");
    if (!form || !compatibleField(form, group)) {
      errors.push("Выберите совместимое поле формы для «" + label + "».");
    } else if (form.settings.case === "choice") {
      const options = form.settings.value.options;
      const codes = options.map(o => mapping.options[o.code]);
      if (new Set(codes).size !== codes.length || codes.some(code => !group.every(f => f.options.some(o => o.code === code)))) {
        errors.push("Сопоставьте каждый вариант «" + label + "» с отдельным вариантом шаблона.");
      }
    }
  }
  return errors;
}
