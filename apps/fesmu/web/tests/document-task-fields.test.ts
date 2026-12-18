import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { clone, create } from "@bufbuild/protobuf";
import type * as form from "@fesmu/contract/tasks/entity/service_form_pb";
import {
  DocumentDraftSchema, DocumentFieldSchema, DocumentMdmSourceSchema, DocumentTemplateSchema,
} from "@fesmu/contract/tasks/service/document_template_service_pb";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { acceptsSource, asValue, fieldTypePatch, sourceGroups, sourcePatch } from "../src/page/tasks/document-field-values.ts";
import { moveHistory, recordEdit, templateHistory } from "../src/page/tasks/template-history.ts";
import type * as helpers from "../src/page/tasks/document-task-values.ts";

const vite = await createServer({
  root: fileURLToPath(new URL("../", import.meta.url)),
  ssr: { noExternal: ["@fesmu/contract"] },
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, ws: false, watch: null },
});
after(() => vite.close());

const { FormFieldSchema, FormFieldType } = await vite.ssrLoadModule("@fesmu/contract/tasks/entity/service_form_pb") as typeof form;
const { documentServiceName, taskFieldOptions, taskFieldPatch, detachDocumentService, pdfWarnings } =
  await vite.ssrLoadModule("/src/page/tasks/document-task-values.ts") as typeof helpers;
const item = (code: string, type: form.FormFieldType) => create(FormFieldSchema, { code, name: "Вопрос " + code, type });
const fields = [
  item("text", FormFieldType.SHORT_TEXT), item("note", FormFieldType.LONG_TEXT), item("file", FormFieldType.ATTACHMENT),
  item("people", FormFieldType.NUMBER), item("day", FormFieldType.DATE), item("time", FormFieldType.TIME),
  item("approval", FormFieldType.BOOLEAN), item("tool", FormFieldType.SINGLE_CHOICE), item("skills", FormFieldType.MULTIPLE_CHOICE),
];
const source = create(DocumentMdmSourceSchema, { key: "task.field", type: "any", category: "Заявка", label: "Поле заявки" });
const names = new Map([["7", "Первая услуга"], ["9", "Вторая услуга"]]);
const forms = new Map([["7", fields], ["9", []]]);

test("одноимённые услуги с одинаковым кодом различимы в привязках и настройках PDF", async () => {
  const { ServicePDF } = await vite.ssrLoadModule("/src/page/tasks/document-task-fields.tsx");
  const service = { id: 7n, name: "Подтверждение", code: "confirm" };
  const label = documentServiceName(service);
  assert.notEqual(label, documentServiceName({ ...service, id: 9n }));
  assert.match(label, /Подтверждение.*confirm.*7/);
  const render = (certificate: boolean, checked: boolean) => renderToStaticMarkup(createElement(ServicePDF, {
    service, certificate, checked, busy: false, change: () => assert.fail(),
  }));
  assert.ok(render(false, false).includes(label));
  assert.match(render(false, true), /Выдавать PDF при завершении/);
  assert.doesNotMatch(render(true, false), /checkbox|Выдавать PDF|Отключить/);
  assert.match(render(true, true), /Отключить автовыдачу PDF/);
  assert.doesNotMatch(render(true, true), /checkbox|Выдавать PDF/);
});

test("поле заявки предлагает только совместимые ответы и реквизиты, исключая вложения", () => {
  const options = (type: string) => {
    const { properties, answers } = taskFieldOptions(type, fields);
    return [...properties, ...answers].map(f => f.code);
  };
  assert.deepEqual(options("text"), ["@title", "@description", "@number", "@date", "@result",
    "text", "note", "people", "day", "time", "approval", "tool", "skills"]);
  assert.deepEqual(options("multiline"), options("text"));
  assert.deepEqual(options("number"), ["people"]);
  assert.deepEqual(options("date"), ["@date", "day"]);
  assert.deepEqual(options("boolean"), ["approval"]);
  assert.deepEqual(options("choice"), []);
  assert.equal(acceptsSource("multi", source), false);
  assert.equal(sourcePatch(create(DocumentFieldSchema, { type: "choice" }), source).type, "text");
});

test("привязки по услугам независимы, отключение услуги отменяется целиком", () => {
  const template = create(DocumentTemplateSchema, {
    draft: { autoPdfServiceIds: [7n, 9n], fields: [
      { sourceKey: source.key, type: "text", taskFields: { "7": "people", "9": "@number" } },
      { sourceKey: "service.value", type: "text", serviceValues: { "7": asValue("Да")!, "9": asValue("Длинный ответ")! } },
    ] },
    services: { serviceIds: [7n, 9n] },
  });
  const history = templateHistory(template);
  const draft = clone(DocumentDraftSchema, history.current.draft);
  const field = draft.fields[0];
  assert.deepEqual(taskFieldPatch(field, "7", "@title").taskFields, { "7": "@title", "9": "@number" });
  assert.deepEqual(taskFieldPatch(field, "7", "").taskFields, { "9": "@number" });
  assert.deepEqual(sourcePatch(field).taskFields, {});
  assert.deepEqual(fieldTypePatch(field, "boolean").taskFields, {});
  detachDocumentService(draft, 9n);
  const edited = recordEdit(history, { draft, serviceIds: [7n] });
  assert.deepEqual(edited.current.draft.autoPdfServiceIds, [7n]);
  assert.deepEqual(edited.current.draft.fields[0].taskFields, { "7": "people" });
  assert.deepEqual(edited.current.draft.fields[1].serviceValues, { "7": asValue("Да") });
  assert.deepEqual(moveHistory(edited, "undo").current, history.current);
});

test("автоматическая выдача предупреждает об ошибках источников и пропущенных привязках", () => {
  const draft = create(DocumentDraftSchema, { fields: [
    { label: "Вручную", required: true }, { label: "Порядковый номер", sourceKey: "registry.number", required: true },
    { label: "Номер заявки", sourceKey: "order.task_number", required: true },
    { label: "Согласие", type: "boolean", required: true, defaultValue: asValue(false) },
    { label: "Число", type: "number", required: true, defaultValue: asValue(0) },
    { label: "Дата", type: "date", sourceKey: source.key, taskFields: { "7": "day" } },
  ] });
  assert.deepEqual(pdfWarnings(draft, forms, names), []);
  draft.autoPdfServiceIds = [7n, 9n];
  const warnings = pdfWarnings(draft, forms, names);
  assert.equal(warnings.length, 3);
  assert.match(warnings[0], /Вручную/);
  assert.match(warnings[1], /Порядковый номер/);
  assert.match(warnings[2], /Дата.*Вторая услуга/);
  draft.fields[5].taskFields["9"] = "@date";
  assert.equal(pdfWarnings(draft, forms, names).length, 2);
});

test("для обязательного поля PDF нужен обязательный ответ или значение по умолчанию", () => {
  const draft = create(DocumentDraftSchema, { autoPdfServiceIds: [7n], fields: [
    { label: "Количество", type: "number", sourceKey: source.key, required: true, taskFields: { "7": "people" } },
    { label: "Описание", type: "text", sourceKey: source.key, required: true, taskFields: { "7": "@description" } },
    { label: "Дата", type: "date", sourceKey: source.key, required: true, taskFields: { "7": "@date" } },
    { label: "Результат", type: "text", sourceKey: source.key, required: true, taskFields: { "7": "@result" } },
    { label: "Согласие", type: "boolean", sourceKey: source.key, required: true, taskFields: { "7": "approval" }, defaultValue: asValue(false) },
  ] });
  const warnings = pdfWarnings(draft, forms, names);
  assert.equal(warnings.length, 2);
  assert.match(warnings[0], /Количество.*Первая услуга.*значение по умолчанию/);
  assert.match(warnings[1], /Описание.*Первая услуга.*значение по умолчанию/);
  const requiredForms = new Map(forms);
  requiredForms.set("7", fields.map(field => field.code === "people" ? { ...field, required: true } : field));
  assert.deepEqual(pdfWarnings(draft, requiredForms, names), [warnings[1]]);
  draft.fields[0].defaultValue = asValue(0);
  draft.fields[1].defaultValue = asValue("Без описания");
  assert.deepEqual(pdfWarnings(draft, forms, names), []);
});

test("для обязательных полей PDF проверяются длина ответа и диапазон числа", () => {
  const schema = new Map([["7", [
    create(FormFieldSchema, { code: "topic", type: FormFieldType.SHORT_TEXT, required: true,
      settings: { case: "text", value: { maxLength: 20 } } }),
    create(FormFieldSchema, { code: "count", type: FormFieldType.NUMBER, required: true,
      settings: { case: "number", value: { min: 0, max: 5 } } }),
  ]]]);
  const draft = create(DocumentDraftSchema, { autoPdfServiceIds: [7n], fields: [
    { label: "Тема", type: "text", maxLength: 5, sourceKey: source.key, required: true, taskFields: { "7": "topic" } },
    { label: "Число", type: "number", min: 1, sourceKey: source.key, required: true, taskFields: { "7": "count" } },
  ] });
  assert.equal(pdfWarnings(draft, schema, names).length, 2);
  draft.fields[0].required = false;
  draft.fields[1].defaultValue = asValue(1);
  assert.deepEqual(pdfWarnings(draft, schema, names), []);
  draft.fields[0].required = true;
  draft.fields[0].maxLength = 20;
  draft.fields[1].defaultValue = undefined;
  draft.fields[1].min = 0;
  assert.deepEqual(pdfWarnings(draft, schema, names), []);
});

const templateFields = create(DocumentDraftSchema, { fields: [
  { name: "student", label: "ФИО студента", type: "text", sourceKey: "computed.full_name" },
  { name: "visit", label: "Дата посещения", type: "date", sourceKey: source.key, taskFields: { "7": "day", "9": "missing" } },
  { name: "note", label: "Ручное поле", type: "text" },
  { name: "issued", label: "Дата выдачи", type: "date", sourceKey: source.key, taskFields: { "7": "@date", "9": "@date" } },
] }).fields;

async function renderBindings(serviceIds?: string[]) {
  const { DocumentTaskFields } = await vite.ssrLoadModule("/src/page/tasks/document-task-fields.tsx");
  return renderToStaticMarkup(createElement(DocumentTaskFields, {
    fields: templateFields, forms, serviceNames: new Map([...names, ["11", "Лишняя услуга"]]), serviceIds,
    change: () => assert.fail(),
  }));
}

test("в блоке услуг поля заявки сгруппированы по услуге, варианты зависят от формы", async () => {
  const html = await renderBindings(["7", "9"]);
  const text = html.replace(/<[^>]*>/g, " ");
  const groups = text.split(/Первая услуга|Вторая услуга/);
  assert.equal(groups.length, 3);
  for (const group of groups.slice(1)) {
    for (const label of ["Дата посещения", "Дата выдачи", "Дата регистрации"]) assert.ok(group.includes(label));
  }
  assert.match(groups[1], /Вопрос day/);
  assert.doesNotMatch(groups[1], /Недоступно|missing/);
  assert.doesNotMatch(groups[2], /Вопрос day/);
  assert.match(groups[2], /Недоступно.*missing/s);
  assert.doesNotMatch(text, /ФИО студента|Ручное поле|Лишняя услуга|Вопрос file|Вопрос people|Заголовок заявки/);
  assert.equal(html.match(/<select\b/g)?.length, 4);
  assert.doesNotMatch(html, /<select\b[^>]*\bdisabled/);
  assert.doesNotMatch(await renderBindings(["7"]), /Вторая услуга|missing/);
});

test("история показывает только сохранённые услуги и не позволяет менять привязки", async () => {
  const html = await renderBindings();
  for (const text of ["Первая услуга", "Вторая услуга", "Дата посещения", "Дата выдачи", "missing"]) assert.ok(html.includes(text));
  assert.doesNotMatch(html, /Лишняя услуга|Ручное поле|ФИО студента/);
  const selects = html.match(/<select\b[^>]*>/g) ?? [];
  assert.equal(selects.length, 4);
  if (!/<fieldset\b[^>]*\bdisabled/.test(html)) {
    for (const tag of selects) assert.match(tag, /\bdisabled/);
  }
});

test("в раскрытой карточке поля выбирают источник, без повторного выбора привязки к форме услуги", async () => {
  const { DocumentFieldEditor } = await vite.ssrLoadModule("/src/page/tasks/document-field-editor.tsx");
  const html = renderToStaticMarkup(createElement(DocumentFieldEditor, {
    field: templateFields[1], catalog: sourceGroups([source]), serviceNames: names, serviceIds: ["7", "9"],
    readOnly: false, change: () => assert.fail(), onMenuChange: () => assert.fail(),
  }));
  assert.match(html, /Источник данных/);
  assert.match(html, /Поле заявки/);
  assert.equal(html.match(/<select\b/g)?.length, 2);
  assert.doesNotMatch(html, /Первая услуга|Вторая услуга|Вопрос day|Дата регистрации|Недоступно · missing/);
});
