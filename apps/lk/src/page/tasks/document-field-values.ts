import type { JsonValue } from "@bufbuild/protobuf";
import type { Value } from "@bufbuild/protobuf/wkt";
import {
  type DocumentField, type DocumentDraft, type DocumentMdmSource,
} from "@fesmu/contract/tasks/service/document_template_service_pb";

import { asJson, asValue, booleanOptions, option } from "../../shared/components/document/document-values.ts";

export { asJson, asValue, booleanOptions, option };

export const fieldTypes = {
  text: "Текст", multiline: "Многострочный текст", number: "Число", date: "Дата",
  boolean: "Да / нет", choice: "Один вариант", multi: "Несколько вариантов",
};

export const canUnderline = (type: string) => ["boolean", "choice", "multi"].includes(type);

export function fieldTypePatch(field: DocumentField, type: string): Partial<DocumentField> {
  const display = canUnderline(type) && field.display === "underline" ? "underline" : "text";
  let options: DocumentField["options"] = [];
  if (type === "boolean" && display === "underline") options = booleanOptions;
  if (type === "choice" || type === "multi") {
    options = ["choice", "multi"].includes(field.type) ? field.options : [option("a", ""), option("b", "")];
  }
  return {
    type, display, options, maxLength: 0, min: undefined, max: undefined,
    defaultValue: undefined, example: undefined, serviceValues: {},
    ...(field.sourceKey === "task.field" && type !== "text" && type !== "multiline" ? { taskFields: {} } : {}),
  };
}

export const sourceCategory = (source: DocumentMdmSource) => source.category || "МДМ";

export function sourceGroups(sources: DocumentMdmSource[]) {
  const groups = new Map<string, DocumentMdmSource[]>();
  for (const source of sources) {
    const category = sourceCategory(source);
    const group = groups.get(category);
    if (group) group.push(source);
    else groups.set(category, [source]);
  }
  return { groups: Array.from(groups), byKey: new Map(sources.map(source => [source.key, source])) };
}

export function acceptsSource(type: string, source: DocumentMdmSource) {
  if (source.key === "task.field") return ["text", "multiline", "number", "date", "boolean"].includes(type);
  return source.type === "any" || type === source.type || type === "multiline" ||
    (type === "text" && source.type !== "multiline");
}

export function fieldForInput(field: DocumentField) {
  return field.sourceKey === "registry.number" && field.maxLength ? { ...field, maxLength: 0 } : field;
}

export function sourcePatch(field: DocumentField, source?: DocumentMdmSource): Partial<DocumentField> {
  const patch = source && !acceptsSource(field.type, source)
    ? fieldTypePatch(field, source.key === "task.field" ? "text" : source.type)
    : {};
  const mdm = source && sourceCategory(source) === "МДМ";
  return {
    ...patch,
    ...(source?.key === "registry.number" ? { maxLength: 0 } : {}),
    mdmKey: mdm ? source.key : "",
    sourceKey: !mdm && source ? source.key : "",
    serviceValues: source?.key === "service.value" ? field.serviceValues : {},
    ...(field.sourceKey === "task.field" && source?.key !== "task.field" ? { taskFields: {} } : {}),
  };
}

export function setServiceValue(field: DocumentField, id: string, value?: JsonValue) {
  const serviceValues = { ...field.serviceValues };
  const next = asValue(value);
  if (next) serviceValues[id] = next;
  else delete serviceValues[id];
  return { serviceValues };
}

export function previewInputs(draft: DocumentDraft) {
  return Object.fromEntries(draft.fields.map(({ name, example, defaultValue }) => [
    name, (example === undefined ? asJson(defaultValue) : asJson(example)) ?? null,
  ]));
}

export function editOptionCode(field: DocumentField, index: number, after?: string): Partial<DocumentField> {
  const before = field.options[index].code;
  const replace = (value?: Value) => {
    const json = asJson(value);
    if (json === before) return asValue(after);
    if (!Array.isArray(json)) return value;
    const updated = json.flatMap(code => code === before ? (after ? [after] : []) : [code]);
    return asValue(updated.length ? updated : undefined);
  };
  const serviceValues: DocumentField["serviceValues"] = {};
  for (const [id, value] of Object.entries(field.serviceValues)) {
    const next = replace(value);
    if (next) serviceValues[id] = next;
  }
  return {
    serviceValues,
    options: field.options.flatMap((item, i) => i !== index ? [item] : after ? [{ ...item, code: after }] : []),
    defaultValue: replace(field.defaultValue), example: replace(field.example),
  };
}
