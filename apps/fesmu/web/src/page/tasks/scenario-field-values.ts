import { create, fromJson, toJson, type JsonValue } from "@bufbuild/protobuf";
import { ValueSchema, type Value } from "@bufbuild/protobuf/wkt";
import {
  DocumentOptionSchema, type DocumentField, type DocumentSource,
} from "@fesmu/contract/tasks/service/document_template_service_pb";

export const fieldTypes = {
  text: "Текст", multiline: "Многострочный текст", number: "Число", date: "Дата",
  boolean: "Да / нет", choice: "Один вариант", multi: "Несколько вариантов",
};

export const asJson = (value?: Value) => value && toJson(ValueSchema, value);
export const asValue = (value?: JsonValue) => value == null ? undefined : fromJson(ValueSchema, value);

export const option = (code: string, label: string) => create(DocumentOptionSchema, { code, label });
export const booleanOptions = [option("true", "Да"), option("false", "Нет")];
export const canUnderline = (type: string) => ["boolean", "choice", "multi"].includes(type);

export function fieldTypePatch(field: DocumentField, type: string, source?: DocumentSource): Partial<DocumentField> {
  const display = canUnderline(type) && field.display === "underline" ? "underline" : "text";
  let options = source?.options ?? [];
  if (type === "boolean" && display === "underline" && !options.length) options = booleanOptions;
  if (!source && (type === "choice" || type === "multi")) {
    options = ["choice", "multi"].includes(field.type) ? field.options : [option("a", ""), option("b", "")];
  }
  return {
    type, display, options, fallback: false, maxLength: 0, min: undefined, max: undefined,
    defaultValue: undefined, example: undefined,
  };
}

export function sourcePatch(field: DocumentField, key: string, source?: DocumentSource): Partial<DocumentField> {
  if (key === "constant") return {
    source: key, fallback: false, example: undefined, maxLength: 0, min: undefined, max: undefined, hint: "",
  };
  if (!source) return { source: key, fallback: false };
  return {
    source: key,
    label: field.label && field.label !== field.name ? field.label : source.label.split(" · ").at(-1),
    ...fieldTypePatch(field, source.type, source),
  };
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
  return {
    options: field.options.flatMap((item, i) => i !== index ? [item] : after ? [{ ...item, code: after }] : []),
    defaultValue: replace(field.defaultValue), example: replace(field.example),
  };
}
