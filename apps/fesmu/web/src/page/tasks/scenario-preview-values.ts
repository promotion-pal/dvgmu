import { toJson, type JsonObject, type JsonValue } from "@bufbuild/protobuf";
import { ValueSchema } from "@bufbuild/protobuf/wkt";
import type {
  DocumentDraft, DocumentField, DocumentScenario, DocumentSource,
} from "@fesmu/contract/tasks/service/document_template_service_pb";

export function previewInputs(draft: DocumentDraft, scenario: DocumentScenario | undefined, sources: DocumentSource[]) {
  const target = scenario?.target;
  const binding = target && draft.scenarios.find(({ target: t }) =>
    t?.module === target.module && t.scenario === target.scenario && t.purpose === target.purpose);
  const fields = draft.fields.map(field => binding && Object.hasOwn(binding.sources, field.name) && binding.sources[field.name] !== field.source
    ? { ...field, source: binding.sources[field.name], defaultValue: undefined } : field);
  const used = sources.filter(({ key }) =>
    !key.startsWith("system.") && fields.some(field => field.source === key));
  const values = Object.fromEntries(used.map(({ key, example }) => {
    const sample = fields.find(f => f.source === key && f.example)?.example ?? example;
    return [key, sample ? toJson(ValueSchema, sample) : null];
  }));
  const manual = Object.fromEntries(fields.filter(f => f.source === "manual" && f.example)
    .map(f => [f.name, toJson(ValueSchema, f.example!)]));
  return { fields, used, values, manual };
}

export function emptyExample(value?: JsonValue) {
  return value == null || (typeof value === "string" && !value.trim()) || (Array.isArray(value) && !value.length);
}

export function changeExample(fields: DocumentField[], manual: JsonObject, key: string, value?: JsonValue) {
  if (emptyExample(value)) return manual;
  const next = { ...manual };
  for (const field of fields) {
    if (field.source === key) delete next[field.name];
  }
  return next;
}
