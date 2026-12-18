import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { create } from "@bufbuild/protobuf";
import type * as form from "@fesmu/contract/tasks/entity/service_form_pb";
import { DocumentVersionSchema } from "@fesmu/contract/tasks/service/document_template_service_pb";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import type * as bindings from "../src/page/tasks/service-template-binding.ts";

const vite = await createServer({
  root: fileURLToPath(new URL("../", import.meta.url)),
  ssr: { noExternal: ["@fesmu/contract"] },
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, ws: false, watch: null },
});
after(() => vite.close());

const { FormFieldSchema, FormFieldType } = await vite.ssrLoadModule("@fesmu/contract/tasks/entity/service_form_pb") as typeof form;
const { bindingChoices, bindingErrors } = await vite.ssrLoadModule("/src/page/tasks/service-template-binding.ts") as typeof bindings;

const target = { module: "tasks", scenario: "example", purpose: "application" };
const version = create(DocumentVersionSchema, {
  id: 21n, version: 3n,
  snapshot: {
    title: "Заявление",
    fields: [
      { name: "reason", type: "text", label: "Причина", source: "manual", required: true, maxLength: 80 },
      { name: "copy", type: "text", label: "Повтор", source: "form.reason" },
      { name: "note", type: "text", label: "Примечание", source: "manual" },
      { name: "year", type: "number", label: "Год", source: "system.year" },
    ],
    scenarios: [
      { target, sources: { reason: "form.reason" } },
      { target: { module: "certificates", scenario: "study", purpose: "main" } },
    ],
  },
});
const text = create(FormFieldSchema, {
  name: "Цель обращения", code: "field-a", type: FormFieldType.SHORT_TEXT, required: true,
  settings: { case: "text", value: { maxLength: 80 } },
});
const context = { versions: [version], stages: [{ code: "review", name: "Проверка" }], fields: [text] };
const binding: bindings.ServiceTemplateBinding = {
  versionId: 21n, target: version.snapshot!.scenarios[0].target, stageCode: "review",
  fields: { "form.reason": { code: text.code, options: {} } },
};

test("привязка использует снимок версии и объединяет переменные с одним источником", () => {
  const choices = bindingChoices([version, create(DocumentVersionSchema, { id: 22n })]);
  assert.equal(choices.length, 1);
  assert.deepEqual([...choices[0].groups.keys()], ["form.reason", "manual.note"]);
  assert.equal(choices[0].groups.get("form.reason")?.length, 2);
  assert.deepEqual(bindingErrors(context, binding), []);
  assert.deepEqual(bindingErrors(context), []);
  assert.ok(bindingErrors(context, { ...binding, versionId: 22n }).length);
  assert.ok(bindingErrors(context, { ...binding, target: undefined }).length);
  assert.ok(bindingErrors({ ...context, stages: [] }, binding).length);
});

test("обязательное поле нельзя связать с необязательным, удалённым или несовместимым полем формы", () => {
  for (const fields of [
    [], [{ ...text, required: false }], [{ ...text, code: "new" }],
    [{ ...text, type: FormFieldType.DATE }], [{ ...text, type: FormFieldType.ATTACHMENT }],
    [create(FormFieldSchema, { ...text, settings: { case: "text", value: { maxLength: 81 } } })],
  ]) assert.ok(bindingErrors({ ...context, fields }, binding).length);
  assert.ok(bindingErrors(context, { ...binding, fields: {} }).length);
});

test("без набора ручное поле можно заполнить отдельно или сопоставить все коды формы", () => {
  const choice = create(DocumentVersionSchema, { id: 37n, version: 1n, snapshot: {
    title: "Варианты", fields: [{ name: "kind", type: "multi", source: "manual", label: "Вид",
      options: [{ code: "one", label: "Первый" }, { code: "two", label: "Второй" }] }],
  } });
  const field = create(FormFieldSchema, { code: "field-b", type: FormFieldType.MULTIPLE_CHOICE, settings: {
    case: "choice", value: { options: [{ code: "opt-a", name: "А" }, { code: "opt-b", name: "Б" }] },
  } });
  const data = { versions: [choice], stages: [], fields: [field] };
  const blank = { versionId: 37n, stageCode: "", fields: {} };
  const map = (options: Record<string, string>) => ({ ...blank, fields: { "manual.kind": { code: field.code, options } } });
  assert.deepEqual(bindingErrors(data, blank), []);
  assert.deepEqual(bindingErrors(data, map({ "opt-a": "one", "opt-b": "two" })), []);
  assert.ok(bindingErrors(data, map({ "opt-a": "one" })).length);
  assert.ok(bindingErrors(data, map({ "opt-a": "one", "opt-b": "one" })).length);
});

test("компонент показывает версию, этап и поля только из переданных данных", async () => {
  const { ServiceTemplateFields } = await vite.ssrLoadModule("/src/page/tasks/service-template-fields.tsx");
  const html = renderToStaticMarkup(createElement(ServiceTemplateFields, { ...context, value: binding, onChange: () => assert.fail() }));
  for (const label of ["Заявление", "Версия 3", "Проверка", "Цель обращения", "Ввести вручную"]) assert.ok(html.includes(label));
  assert.doesNotMatch(html, /certificates|system.year|role="alert"/);
});
