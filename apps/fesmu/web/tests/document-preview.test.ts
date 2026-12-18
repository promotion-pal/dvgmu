import assert from "node:assert/strict";
import test from "node:test";
import { documentPreview } from "../src/page/tasks/document-preview.ts";

test("предпросмотр заменяет каждое вхождение именем поля и учитывает поля страницы", () => {
  const result = documentPreview('<p class="line">{{ fullName }} {{course_2}} {{fullName}}</p>',
    "@page { size: A4; margin: 20mm 12mm; margin-left: 30mm } .line { color: blue }");
  assert.ok(result.includes('<p class="line">fullName course_2 fullName</p>'));
  assert.ok(result.includes("width: 210mm; min-height: 297mm"));
  assert.ok(result.includes("padding: 20mm 12mm; padding-left: 30mm"));
  assert.ok(result.includes(".line { color: blue }"));
});

test("неподтверждённая разметка не подключает ресурсы и не меняет документ", () => {
  const result = documentPreview('<meta http-equiv="refresh"><img src="x"><p onclick="x">Текст</p>',
    '</style><script>alert(1)</script>');
  assert.doesNotMatch(result, /<meta http-equiv="refresh"|<img|<p onclick|<script/i);
  assert.match(result, /default-src 'none'/);
});

test("макет показывает фразы на бланке и отбрасывает постороннюю разметку варианта", () => {
  const result = documentPreview(`<span data-option="s:true">получает</span> / <span data-option='s:false'>не получает</span>
    <span data-option="s:true" onclick="bad()">опасно</span>
    <span data-option="s:no"><script>bad()</script></span>`, "");
  assert.ok(result.includes("<span>получает</span> / <span>не получает</span>"));
  assert.doesNotMatch(result, /<span[^>]*onclick|<script/i);
});
