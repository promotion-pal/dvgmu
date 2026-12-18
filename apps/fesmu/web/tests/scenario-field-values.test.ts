import assert from "node:assert/strict";
import test from "node:test";
import { create } from "@bufbuild/protobuf";
import { DocumentFieldSchema, DocumentSourceSchema } from "@fesmu/contract/tasks/service/document_template_service_pb";
import {
  asJson, asValue, editOptionCode, fieldTypePatch, option, sourcePatch,
} from "../src/page/tasks/scenario-field-values.ts";

test("пустое значение, ноль и ответ «нет» не смешиваются", () => {
  for (const value of [undefined, 0, false, "2026-03-01", ["a", "b"]]) assert.deepEqual(asJson(asValue(value)), value);
});

test("выбор источника задаёт тип и варианты из каталога, сбрасывает старые настройки", () => {
  const field = create(DocumentFieldSchema, {
    label: "Моя подпись", type: "number", min: 5, max: 10, fallback: true, defaultValue: asValue(5), example: asValue(10),
  });
  const source = create(DocumentSourceSchema, {
    key: "study.funding", label: "Финансирование", type: "choice", options: [option("budget", "Бюджет"), option("paid", "Платно")],
  });
  const next = { ...field, ...sourcePatch(field, source.key, source) };
  assert.equal(next.label, "Моя подпись");
  assert.equal(next.type, "choice");
  assert.deepEqual(next.options, source.options);
  assert.equal(next.fallback, false);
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

test("у постоянного значения не остаются скрытые ограничения и пример ручного поля", () => {
  const field = create(DocumentFieldSchema, { type: "number", min: 5, max: 10, example: asValue(7), defaultValue: asValue(6) });
  const result = { ...field, ...sourcePatch(field, "constant") };
  assert.equal(result.min, undefined);
  assert.equal(result.max, undefined);
  assert.equal(result.example, undefined);
  assert.equal(asJson(result.defaultValue), 6);
});
