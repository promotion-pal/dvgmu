import assert from "node:assert/strict";
import test from "node:test";
import { clone, create } from "@bufbuild/protobuf";
import { DocumentDraftSchema, DocumentTemplateSchema } from "@fesmu/contract/tasks/service/document_template_service_pb";
import { historyShortcut, moveHistory, recordEdit, templateHistory, type CodeEdit } from "../src/page/tasks/template-history.ts";
import { indentTemplate } from "../src/page/tasks/template-indent.ts";

function start(html = "") {
  return templateHistory(create(DocumentTemplateSchema, {
    draft: { html, fields: [{ name: "person", label: "ФИО", type: "text" }] },
    services: { serviceIds: [1n] },
  }));
}

function type(history: ReturnType<typeof start>, letter: string, time: number) {
  const { draft, serviceIds } = history.current;
  const index = draft.html.length;
  const code: CodeEdit = { language: "html", before: [index, index, "none"],
    after: [index + 1, index + 1, "none"], inputType: "insertText", time };
  return recordEdit(history, { draft: { ...draft, html: draft.html + letter }, serviceIds }, code);
}

test("отмена и повтор с Ctrl и Cmd, в том числе на русской раскладке", () => {
  const event = { code: "KeyZ", key: "я", ctrlKey: true, metaKey: false, shiftKey: false, altKey: false, isComposing: false };
  assert.equal(historyShortcut(event), "undo");
  assert.equal(historyShortcut({ ...event, ctrlKey: false, metaKey: true }), "undo");
  assert.equal(historyShortcut({ ...event, metaKey: true, ctrlKey: false, shiftKey: true }), "redo");
  assert.equal(historyShortcut({ ...event, code: "KeyY", key: "н" }), "redo");
  assert.equal(historyShortcut({ ...event, ctrlKey: false }), undefined);
  assert.equal(historyShortcut({ ...event, altKey: true }), undefined);
  assert.equal(historyShortcut({ ...event, isComposing: true }), undefined);
});

test("группа ввода отменяется отдельно от отступа и вставки поля с восстановлением выделения", () => {
  const typed = type(type(start(), "а", 1), "б", 60);
  const tab = indentTemplate("аб", 0, 2, false);
  const indented = recordEdit(typed, { ...typed.current, draft: { ...typed.current.draft, html: tab.value } },
    { language: "html", time: 70, before: [0, 2, "backward"], after: [tab.start, tab.end, "backward"] });
  const markup = recordEdit(indented, { ...indented.current, draft: { ...indented.current.draft, html: "  {{person}}" } },
    { language: "html", time: 80, before: [tab.start, tab.end, "backward"], after: [12, 12, "none"] });
  const undone = moveHistory(moveHistory(markup, "undo"), "undo");
  assert.equal(undone.current.draft.html, "аб");
  assert.deepEqual(undone.restored?.selection, [0, 2, "backward"]);
  assert.equal(moveHistory(undone, "undo").current.draft.html, "");
  const redone = moveHistory(moveHistory(undone, "redo"), "redo");
  assert.equal(redone.current.draft.html, "  {{person}}");
  assert.deepEqual(redone.restored?.selection, [12, 12, "none"]);
});

test("переименование поля откатывается вместе с HTML, услуги и удаление независимо", () => {
  const initial = start("{{person}}");
  const draft = clone(DocumentDraftSchema, initial.current.draft);
  draft.fields[0].name = "student";
  draft.html = "{{student}}";
  const renamed = recordEdit(initial, { ...initial.current, draft });
  const linked = recordEdit(renamed, { draft, serviceIds: [2n] });
  const removed = recordEdit(linked, { ...linked.current, draft: { ...draft, fields: [] } });
  assert.deepEqual(moveHistory(removed, "undo").current, linked.current);
  assert.deepEqual(moveHistory(linked, "undo").current, renamed.current);
  assert.deepEqual(moveHistory(renamed, "undo").current, initial.current);
  assert.equal(initial.current.draft.fields[0].name, "person");
  assert.equal(initial.current.draft.html, "{{person}}");
});

test("новая правка заменяет ветку повтора и не сливается с отменённым вводом", () => {
  const history = type(type(start(), "а", 0), "б", 1000);
  const branch = type(moveHistory(history, "undo"), "в", 1010);
  assert.equal(branch.current.draft.html, "ав");
  assert.equal(moveHistory(branch, "redo"), branch);
  assert.equal(moveHistory(branch, "undo").current.draft.html, "а");
  let many = branch;
  for (let i = 0; i < 55; i++) many = type(many, "г", 2000 + i * 1000);
  assert.equal(many.undo.length, 50);
});
