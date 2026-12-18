import assert from "node:assert/strict";
import test from "node:test";
import type { DocumentDraft } from "@fesmu/contract/tasks/service/document_template_service_pb";
import { editDocumentField, showSourceOverrides } from "../src/page/tasks/document-fields.ts";

function draft() {
  return {
    fields: [{ name: "reason", type: "text", source: "form.reason" }],
    scenarios: [
      { sources: { reason: "form.field-a" } },
      { sources: { reason: "form.field-b" } },
    ],
  } as DocumentDraft;
}

test("переименование поля сохраняет разные источники у двух наборов", () => {
  const value = draft();
  editDocumentField(value, 0, { name: "requestReason" });
  assert.equal(value.fields[0].source, "form.reason");
  assert.deepEqual(value.scenarios.map(b => b.sources), [{ requestReason: "form.field-a" }, { requestReason: "form.field-b" }]);
});

test("изменение типа и удаление поля убирают устаревшие привязки", () => {
  for (const patch of [{ type: "number" }, undefined]) {
    const value = draft();
    editDocumentField(value, 0, patch);
    assert.deepEqual(value.scenarios.map(b => b.sources), [{}, {}]);
  }
});

test("переименование переменной сохраняет выбранный ключ формы и видимость переопределений после удаления первого набора", () => {
  const value = draft();
  value.scenarios = [{ sources: {} }, { sources: { reason: "form.topic" } }] as DocumentDraft["scenarios"];
  editDocumentField(value, 0, { name: "purpose" });
  assert.equal(value.fields[0].source, "form.reason");
  assert.equal(showSourceOverrides(value, 0), false);
  value.scenarios.shift();
  assert.equal(showSourceOverrides(value, 0), true);
  assert.deepEqual(value.scenarios[0].sources, { purpose: "form.topic" });
});

test("поля редактируются без наборов примеров", () => {
  const value = draft();
  value.scenarios = [];
  editDocumentField(value, 0, { name: "today", source: "system.today", type: "date" });
  assert.equal(showSourceOverrides(value, -1), false);
  assert.equal(showSourceOverrides(value, 0), false);
  assert.equal(value.fields[0].source, "system.today");
  editDocumentField(value, 0);
  assert.equal(value.fields.length, 0);
});
