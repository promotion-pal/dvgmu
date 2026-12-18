import assert from "node:assert/strict";
import test from "node:test";
import { documentFragment, documentNames, renameDocumentName, renameOptionCode } from "../src/page/tasks/document-markup.ts";

test("поля из текста и разметки вариантов обнаруживаются по порядку, без повторов и атрибутов", () => {
  const html = `<p class="{{bad}}">{{ fullName }}</p>
    <table><tr><td><span data-option='funding:paid'>договор</span></td>
    <td><span data-option="funding:budget">бюджет</span></td></tr></table>
    {{course_2}} {{ fullName }} <span data-option="other:code-1">Текст</span> {{1invalid}}`;
  assert.deepEqual(documentNames(html), ["fullName", "funding", "course_2", "other"]);
});

test("переименование меняет только точные вхождения переменной и кода варианта", () => {
  const html = `{{ x }} {{xx}} <span data-option="x:x">x</span> <span data-option='xx:x'>x</span> <span data-option=x:xx>xx</span>`;
  const named = renameDocumentName(html, "x", "answer");
  assert.equal(named, `{{ answer }} {{xx}} <span data-option="answer:x">x</span> <span data-option='xx:x'>x</span> <span data-option=answer:xx>xx</span>`);
  assert.equal(renameOptionCode(named, "answer", "x", "yes"),
    `{{ answer }} {{xx}} <span data-option="answer:yes">x</span> <span data-option='xx:x'>x</span> <span data-option=answer:xx>xx</span>`);
  assert.equal(renameDocumentName(html, "x", ""), html);
  assert.equal(renameOptionCode(html, "x", '"', "<b>"), html);
});

test("фраза на бланке сохраняется, а генерация группы экранирует пользовательский текст", () => {
  assert.deepEqual(documentFragment("<p></p>", 3, 3, "course", { kind: "field" }), { text: "{{course}}" });
  assert.deepEqual(documentFragment("<p>по &amp; от</p>", 3, 14, "value", { kind: "phrase", code: "true" }),
    { text: '<span data-option="value:true">по &amp; от</span>' });
  assert.deepEqual(documentFragment("", 0, 0, "value", {
    kind: "group", options: [{ code: "yes", label: "<получает>" }, { code: "no", label: "не получает" }], separator: " & ",
  }), { text: '<span data-option="value:yes">&lt;получает&gt;</span> &amp; <span data-option="value:no">не получает</span>' });
});

test("фраза не должна разрывать содержимое тега или включать разметку и переменные", () => {
  const action = { kind: "phrase", code: "true" } as const;
  const marked = '<span data-option="value:false">нет</span>';
  for (const [html, start, end] of [
    ["", 0, 0], ["<table>", 1, 3], ["<b>x</b>", 0, 8], ["{{x}}", 0, 5], ["{{x}}", 2, 3],
    [marked, marked.indexOf("нет"), marked.indexOf("нет") + 3],
  ] as const) {
    assert.ok(documentFragment(html, start, end, "value", action).error);
  }
  assert.ok(documentFragment("x", 0, 1, "value", { kind: "phrase", code: 'a" onclick="x' }).error);
});
