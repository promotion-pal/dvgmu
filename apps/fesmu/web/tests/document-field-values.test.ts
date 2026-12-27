import assert from "node:assert/strict";
import test from "node:test";
import { create, fromJson } from "@bufbuild/protobuf";
import { ValueSchema } from "@bufbuild/protobuf/wkt";
import { DocumentFieldSchema, DocumentDraftSchema, DocumentMdmSourceSchema } from "@fesmu/contract/tasks/service/document_template_service_pb";
import {
  acceptsSource, asJson, asValue, editOptionCode, fieldForInput, fieldTypePatch, option, previewInputs, setServiceValue, sourceGroups, sourcePatch,
} from "../src/page/tasks/document-field-values.ts";

test("пустое значение, ноль и ответ «нет» не смешиваются", () => {
  for (const value of [undefined, 0, false, "2026-03-01", ["a", "b"]]) assert.deepEqual(asJson(asValue(value)), value);
});

test("при смене типа сбрасываются несовместимые значения и ограничения", () => {
  const field = create(DocumentFieldSchema, {
    label: "Подпись", type: "number", min: 5, max: 10, defaultValue: asValue(5), example: asValue(10),
  });
  const next = { ...field, ...fieldTypePatch(field, "choice") };
  assert.equal(next.label, "Подпись");
  assert.equal(next.type, "choice");
  assert.deepEqual(next.options.map(o => o.code), ["a", "b"]);
  assert.equal(next.min, undefined);
  assert.equal(next.max, undefined);
  assert.equal(next.defaultValue, undefined);
  assert.equal(next.example, undefined);
});

test("подчёркивание доступно для логического выбора и сбрасывается при переходе к дате", () => {
  const field = create(DocumentFieldSchema, { type: "choice", display: "underline" });
  const boolean = { ...field, ...fieldTypePatch(field, "boolean") };
  assert.deepEqual(boolean.options.map(o => o.code), ["true", "false"]);
  const date = fieldTypePatch(boolean, "date");
  assert.deepEqual(date.options, []);
  assert.equal(date.display, "text");
});

test("переименование и удаление кода обновляют пример и значение по умолчанию", () => {
  const field = create(DocumentFieldSchema, {
    options: [option("a", "А"), option("b", "Б")], defaultValue: asValue(["a", "b"]), example: asValue(["b"]),
  });
  const updated = { ...field, ...editOptionCode(field, 1, "x") };
  assert.deepEqual(updated.options.map(o => o.code), ["a", "x"]);
  assert.deepEqual(asJson(updated.defaultValue), ["a", "x"]);
  assert.deepEqual(asJson(updated.example), ["x"]);
  const removed = editOptionCode(updated, 1);
  assert.deepEqual(asJson(removed.defaultValue), ["a"]);
  assert.equal(removed.example, undefined);
  const single = editOptionCode({ ...field, defaultValue: asValue("a") }, 0, "x");
  assert.equal(asJson(single.defaultValue), "x");
});

test("пробное заполнение берёт примеры по именам переменных и сохраняет ноль и ответ «нет»", () => {
  const draft = create(DocumentDraftSchema, { fields: [
    { name: "count", type: "number", example: asValue(0), defaultValue: asValue(42) },
    { name: "answer", type: "boolean", example: asValue(false), defaultValue: asValue(true) },
    { name: "items", type: "multi", example: asValue(["a", "b"]) },
    { name: "note", type: "text", defaultValue: asValue("Текст") },
    { name: "date", type: "date" },
    { name: "cleared", type: "text", example: fromJson(ValueSchema, null), defaultValue: asValue("Не подставлять") },
  ] });
  const values = previewInputs(draft);
  assert.deepEqual(values, { count: 0, answer: false, items: ["a", "b"], note: "Текст", date: null, cleared: null });
  values.note = null;
  assert.equal(previewInputs(draft).note, "Текст");
});

test("источник МДМ не зависит от имени переменной и сбрасывается при выборе ручного ввода", () => {
  const source = create(DocumentMdmSourceSchema, { key: "student.group", type: "text" });
  const field = create(DocumentFieldSchema, { name: "recipient", type: "number", min: 1, example: asValue(5) });
  const bound = { ...field, ...sourcePatch(field, source) };
  assert.equal(bound.type, "text");
  assert.equal(bound.min, undefined);
  assert.equal(bound.example, undefined);
  assert.equal(bound.mdmKey, source.key);
  assert.equal(bound.name, "recipient");
  assert.deepEqual(sourcePatch(bound), { mdmKey: "", sourceKey: "", serviceValues: {} });
});

test("каталог группирует старые и новые источники, привязки не пересекаются", () => {
  const mdm = create(DocumentMdmSourceSchema, { key: "student.group", type: "text" });
  const order = create(DocumentMdmSourceSchema, { key: "order.date", category: "Заказ", type: "date" });
  const student = create(DocumentMdmSourceSchema, { key: "student.faculty", category: "МДМ", type: "text" });
  const catalog = sourceGroups([mdm, order, student]);
  assert.deepEqual(catalog.groups, [["МДМ", [mdm, student]], ["Заказ", [order]]]);
  assert.equal(catalog.byKey.get(order.key), order);
  const field = create(DocumentFieldSchema, { name: "document", type: "text", mdmKey: mdm.key });
  const bound = { ...field, ...sourcePatch(field, order) };
  assert.equal(bound.sourceKey, order.key);
  assert.equal(bound.mdmKey, "");
  assert.equal(sourcePatch(bound).sourceKey, "");
  const rebound = { ...bound, ...sourcePatch(bound, student) };
  assert.equal(rebound.mdmKey, student.key);
  assert.equal(rebound.sourceKey, "");
});

test("только номер справки снимает ограничение длины при смене источника текста", () => {
  const source = create(DocumentMdmSourceSchema, { key: "registry.number", category: "Реестр документов", type: "text" });
  for (const type of ["text", "multiline"]) {
    const field = create(DocumentFieldSchema, { type, maxLength: 32 });
    assert.equal(sourcePatch(field, source).maxLength, 0);
    const saved = { ...field, sourceKey: source.key };
    assert.equal(fieldForInput(saved).maxLength, 0);
    assert.equal(saved.maxLength, 32);
    assert.equal(fieldForInput({ ...field, ...sourcePatch(field, { ...source, key: "order.task_number" }) }).maxLength, 32);
    assert.equal(fieldForInput({ ...field, ...sourcePatch(field) }).maxLength, 32);
  }
});

test("многострочный источник нельзя привязать к однострочному тексту", () => {
  const source = create(DocumentMdmSourceSchema, { type: "multiline", category: "Услуга", key: "description" });
  assert.equal(acceptsSource("text", source), false);
  assert.equal(acceptsSource("multiline", source), true);
  assert.equal(sourcePatch(create(DocumentFieldSchema, { type: "text" }), source).type, "multiline");
});

test("значения разных услуг независимы и очищаются при смене типа или источника", () => {
  const source = create(DocumentMdmSourceSchema, { key: "service.value", category: "Услуга", type: "any" });
  const field = create(DocumentFieldSchema, { type: "number" });
  const bound = { ...field, ...sourcePatch(field, source) };
  assert.equal(bound.type, "number");
  const first = { ...bound, ...setServiceValue(bound, "42", 0) };
  const second = { ...first, ...setServiceValue(first, "73", 5) };
  assert.equal(asJson(second.serviceValues["42"]), 0);
  assert.equal(asJson(second.serviceValues["73"]), 5);
  assert.equal(first.serviceValues["73"], undefined);
  assert.deepEqual(setServiceValue(second, "73").serviceValues, first.serviceValues);
  assert.deepEqual(sourcePatch(second, source).serviceValues, second.serviceValues);
  assert.deepEqual(fieldTypePatch(second, "text").serviceValues, {});
  assert.deepEqual(sourcePatch(second).serviceValues, {});
});

test("переименование и удаление вариантов обновляют значения по услугам", () => {
  const field = create(DocumentFieldSchema, {
    type: "multi", sourceKey: "service.value", options: [option("a", "А"), option("b", "Б")],
    serviceValues: { "42": asValue(["a", "b"]), "73": asValue(["b"]) },
  });
  const next = { ...field, ...editOptionCode(field, 1, "c") };
  assert.deepEqual(asJson(next.serviceValues["42"]), ["a", "c"]);
  assert.deepEqual(asJson(next.serviceValues["73"]), ["c"]);
  const removed = editOptionCode(next, 1);
  assert.deepEqual(asJson(removed.serviceValues["42"]), ["a"]);
  assert.equal(removed.serviceValues["73"], undefined);
});
