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

const version = create(DocumentVersionSchema, {
  id: 21n, version: 3n,
  snapshot: {
    title: "Заявление",
    fields: [
      { name: "reason", type: "text", label: "Причина", required: true, maxLength: 80 },
      { name: "copy", type: "text", label: "Повтор" },
      { name: "note", type: "text", label: "Примечание" },
      { name: "year", type: "number", label: "Год" },
    ],
  },
});
const text = create(FormFieldSchema, {
  name: "Цель обращения", code: "field-a", type: FormFieldType.SHORT_TEXT, required: true,
  settings: { case: "text", value: { maxLength: 80 } },
});
const context = { versions: [version], stages: [{ code: "review", name: "Проверка" }], fields: [text] };
const binding: bindings.ServiceTemplateBinding = {
  versionId: 21n, stageCode: "review",
  fields: { reason: { code: text.code, options: {} } },
};

test("модуль связывает разные переменные одной версии с одним полем формы", () => {
  const choices = bindingChoices([version, create(DocumentVersionSchema, { id: 22n })]);
  assert.equal(choices.length, 1);
  assert.deepEqual(choices[0].variables.map(f => f.name), ["reason", "copy", "note", "year"]);
  assert.deepEqual(bindingErrors(context, { ...binding, fields: { ...binding.fields, copy: binding.fields.reason } }), []);
  assert.deepEqual(bindingErrors(context, binding), []);
  assert.deepEqual(bindingErrors(context), []);
  assert.ok(bindingErrors(context, { ...binding, versionId: 22n }).length);
  assert.ok(bindingErrors(context, { ...binding, fields: { unknown: binding.fields.reason } }).length);
  assert.ok(bindingErrors({ ...context, stages: [] }, binding).length);
});

test("обязательное поле нельзя связать с необязательным, удалённым или несовместимым полем формы", () => {
  for (const fields of [
    [], [{ ...text, required: false }], [{ ...text, code: "new" }],
    [{ ...text, type: FormFieldType.DATE }], [{ ...text, type: FormFieldType.ATTACHMENT }],
    [create(FormFieldSchema, { ...text, settings: { case: "text", value: { maxLength: 81 } } })],
  ]) assert.ok(bindingErrors({ ...context, fields }, binding).length);
  assert.deepEqual(bindingErrors(context, { ...binding, fields: {} }), []);
});

test("переменную можно заполнить отдельно или сопоставить все коды формы", () => {
  const choice = create(DocumentVersionSchema, { id: 37n, version: 1n, snapshot: {
    title: "Варианты", fields: [{ name: "kind", type: "multi", label: "Вид",
      options: [{ code: "one", label: "Первый" }, { code: "two", label: "Второй" }] }],
  } });
  const field = create(FormFieldSchema, { code: "field-b", type: FormFieldType.MULTIPLE_CHOICE, settings: {
    case: "choice", value: { options: [{ code: "opt-a", name: "А" }, { code: "opt-b", name: "Б" }] },
  } });
  const data = { versions: [choice], stages: [], fields: [field] };
  const blank = { versionId: 37n, stageCode: "", fields: {} };
  const map = (options: Record<string, string>) => ({ ...blank, fields: { kind: { code: field.code, options } } });
  assert.deepEqual(bindingErrors(data, blank), []);
  assert.deepEqual(bindingErrors(data, map({ "opt-a": "one", "opt-b": "two" })), []);
  assert.ok(bindingErrors(data, map({ "opt-a": "one" })).length);
  assert.ok(bindingErrors(data, map({ "opt-a": "one", "opt-b": "one" })).length);
});

test("компонент показывает версию, этап и поля только из переданных данных", async () => {
  const { ServiceTemplateFields } = await vite.ssrLoadModule("/src/page/tasks/service-template-fields.tsx");
  const html = renderToStaticMarkup(createElement(ServiceTemplateFields, { ...context, value: binding, onChange: () => assert.fail() }));
  for (const label of ["Заявление", "Версия 3", "Проверка", "Цель обращения", "Ввести вручную"]) assert.ok(html.includes(label));
  assert.doesNotMatch(html, /role="alert"/);
});

test("регистрация и способы выдачи задаются для каждой услуги независимо от шаблона", async () => {
  const { journalRestriction, journalSettings } = await vite.ssrLoadModule("/src/page/tasks/service-summary.ts");
  const { ServiceRoomMode } = await vite.ssrLoadModule("@fesmu/contract/tasks/service/service_settings_service_pb");
  const student = { applicantRole: "student" };
  assert.deepEqual(journalSettings(), { certificateJournal: false, paper: false, electronic: false });
  for (const delivery of [{ paper: true, electronic: false }, { paper: false, electronic: true }, { paper: true, electronic: true }]) {
    assert.deepEqual(journalSettings({ ...student, ...delivery }), { certificateJournal: true, ...delivery });
  }
  assert.equal(journalRestriction(student, false, 0, ServiceRoomMode.NONE), "");
  assert.match(journalRestriction({ applicantRole: "all" }, false, 0), /студентов/);
  assert.match(journalRestriction(student, true, 0), /один этап/);
  assert.match(journalRestriction({ ...student, confidential: true }, false, 0), /конфиденциальный/);
  assert.match(journalRestriction(student, false, 1), /поля/);
  assert.match(journalRestriction({ ...student, descriptionRequired: true }, false, 0), /описание/);
  assert.match(journalRestriction(student, false, 0, ServiceRoomMode.ANY), /помещения/);
});

test("предпросмотр заказа показывает только доступные способы получения вместо общей формы", async () => {
  const { Preview } = await vite.ssrLoadModule("/src/page/tasks/service-overview.tsx");
  const preview = (delivery?: { paper: boolean; electronic: boolean }) => renderToStaticMarkup(createElement(Preview, {
    name: "Подтверждение участия", description: "", fields: [text], delivery,
  }));
  const paper = preview({ paper: true, electronic: false });
  assert.match(paper, /Бумажная копия/);
  assert.match(paper, /Количество экземпляров/);
  assert.doesNotMatch(paper, /Электронная справка|Цель обращения/);
  const electronic = preview({ paper: false, electronic: true });
  assert.match(electronic, /Электронная справка/);
  assert.doesNotMatch(electronic, /Бумажная копия|Количество экземпляров|Цель обращения/);
  const ordinary = preview();
  assert.match(ordinary, /Цель обращения/);
  assert.doesNotMatch(ordinary, /Способ получения/);
});

test("после перезагрузки мастер восстанавливает публикацию и выбранные способы получения", async (t) => {
  const { readServiceDraft, steps } = await vite.ssrLoadModule("/src/page/tasks/service-draft.ts");
  const saved = {
    step: 4, returned: false, confidential: false, descriptionRequired: false, basic: {}, fields: [],
    info: { name: "Подтверждение участия", description: "", directionId: "2", code: "participation", sortOrder: "0", applicantRole: "student", active: true },
    stages: false, workflow: [], routes: [], priority: "1", selectedInitialStatusId: "2", transitionDrafts: {},
    deadline: { amount: "0", unit: 60, inherit: true, warning: "0", overdue: false }, next: "pdf",
    pdfTemplate: { id: "72", revision: "12", title: "Участие", publishedVersionId: "9007199254740993" },
    delivery: { paper: false, electronic: true },
  };
  const previous = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "sessionStorage", previous);
    else Reflect.deleteProperty(globalThis, "sessionStorage");
  });
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: { getItem: () => JSON.stringify(saved) } });
  const draft = readServiceDraft("example", steps.length);
  assert.deepEqual(draft.delivery, saved.delivery);
  assert.deepEqual(draft.pdfTemplate, { id: 72n, revision: 12n, title: "Участие", publishedVersionId: 9007199254740993n });
});
