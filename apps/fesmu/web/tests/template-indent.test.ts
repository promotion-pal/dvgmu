import assert from "node:assert/strict";
import test from "node:test";
import { indentTemplate } from "../src/page/tasks/template-indent.ts";

test("Tab вставляет два пробела в позиции курсора", () => {
  assert.deepEqual(indentTemplate("<p></p>", 3, 3, false), { value: "<p>  </p>", start: 5, end: 5 });
  assert.deepEqual(indentTemplate("a\n", 2, 2, false), { value: "a\n  ", start: 4, end: 4 });
});

test("Tab и Shift+Tab сохраняют выделение и не затрагивают следующую строку", () => {
  const value = "a\nbc\n\nd\ne";
  const result = indentTemplate(value, 3, 8, false);
  assert.deepEqual(result, { value: "a\n  bc\n  \n  d\ne", start: 5, end: 14 });
  assert.deepEqual(indentTemplate(result.value, result.start, result.end, true), { value, start: 3, end: 8 });
});

test("Shift+Tab убирает один уровень, не сдвигая курсор за начало строки", () => {
  assert.deepEqual(indentTemplate("a\n    b", 3, 3, true), { value: "a\n  b", start: 2, end: 2 });
  assert.deepEqual(indentTemplate("\ta\n b\nc", 0, 7, true), { value: "a\nb\nc", start: 0, end: 5 });
  assert.deepEqual(indentTemplate("abc", 1, 1, true), { value: "abc", start: 1, end: 1 });
});
