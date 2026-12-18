import assert from "node:assert/strict";
import test from "node:test";
import { fromJson, type JsonValue } from "@bufbuild/protobuf";
import { ValueSchema } from "@bufbuild/protobuf/wkt";
import type {
  DocumentDraft, DocumentField, DocumentScenario, DocumentSource,
} from "@fesmu/contract/tasks/service/document_template_service_pb";
import { changeExample, previewInputs } from "../src/page/tasks/scenario-preview-values.ts";

const sample = (value: JsonValue) => fromJson(ValueSchema, value);

test("пробное заполнение учитывает выбранный набор, переопределения и типы значений", () => {
  const target = { module: "tasks", scenario: "study", purpose: "main" };
  const draft = {
    scenarios: [
      { target: { ...target, purpose: "letter" }, sources: { subject: "form.other" } },
      { target, sources: { subject: "form.topic" } },
    ],
    fields: [
      { name: "subject", source: "form.reason" },
      { name: "copies", source: "form.copies", example: sample(0) },
      { name: "count", source: "form.copies" },
      { name: "number", source: "manual", example: sample("01") },
      { name: "paid", source: "manual", example: sample(false) },
      { name: "issued", source: "system.today" },
      { name: "org", source: "constant", example: sample("Вуз") },
    ],
  } as DocumentDraft;
  const sources = [
    { key: "form.copies", example: sample(5) },
    { key: "form.other" }, { key: "form.reason" },
    { key: "form.topic", example: sample(["a", "b"]) },
    { key: "system.today" },
  ] as DocumentSource[];
  const result = previewInputs(draft, { target } as DocumentScenario, sources);
  assert.deepEqual(result.values, { "form.copies": 0, "form.topic": ["a", "b"] });
  assert.deepEqual(result.manual, { number: "01", paid: false });
  assert.equal(result.fields[0].source, "form.topic");
  assert.equal(draft.fields[0].source, "form.reason");
  assert.equal(result.used.length, 2);
});

test("возврат автоматических данных очищает резервный ввод только у связанных полей", () => {
  const manual = { first: "a", second: "b", third: "c" };
  const fields = [
    { name: "first", source: "profile.x" }, { name: "second", source: "profile.x" },
    { name: "third", source: "manual" },
  ] as DocumentField[];
  for (const empty of [null, undefined, " ", []]) {
    assert.equal(changeExample(fields, manual, "profile.x", empty), manual);
  }
  for (const value of [false, 0, ["a"], "x"]) {
    assert.deepEqual(changeExample(fields, manual, "profile.x", value), { third: "c" });
  }
  assert.equal(manual.first, "a");
});

test("при замене константы ручным вводом старое значение не показывается", () => {
  const target = { module: "tasks", scenario: "study", purpose: "main" };
  const draft = {
    scenarios: [{ target, sources: { place: "manual" } }],
    fields: [{ name: "place", source: "constant", defaultValue: sample("Банк") }],
  } as DocumentDraft;
  const result = previewInputs(draft, { target } as DocumentScenario, []);
  assert.equal(result.fields[0].defaultValue, undefined);
  assert.deepEqual(result.manual, {});
});

test("без набора примеров в запрос попадает только пробный ручной ввод", () => {
  const draft = {
    scenarios: [],
    fields: [
      { name: "count", source: "manual", example: sample(0) },
      { name: "today", source: "system.today" },
      { name: "org", source: "constant", defaultValue: sample("Вуз") },
    ],
  } as DocumentDraft;
  const result = previewInputs(draft, undefined, [{ key: "system.today" }] as DocumentSource[]);
  assert.deepEqual(result.values, {});
  assert.deepEqual(result.used, []);
  assert.deepEqual(result.manual, { count: 0 });
  assert.deepEqual(result.fields, draft.fields);
});
