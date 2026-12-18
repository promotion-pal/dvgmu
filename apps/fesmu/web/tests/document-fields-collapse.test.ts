import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { create } from "@bufbuild/protobuf";
import { DocumentDraftSchema } from "@fesmu/contract/tasks/service/document_template_service_pb";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

test("поля шаблона открываются свёрнутыми в черновике и истории", async t => {
  const vite = await createServer({
    root: fileURLToPath(new URL("../", import.meta.url)),
    ssr: { noExternal: ["@fesmu/contract"] },
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, ws: false, watch: null },
  });
  t.after(() => vite.close());
  const { DocumentFields } = await vite.ssrLoadModule("/src/page/tasks/document-fields.tsx");
  const draft = create(DocumentDraftSchema, {
    html: "{{person}} {{date}}",
    fields: [
      { name: "person", label: "Получатель", type: "text" },
      { name: "date", label: "Дата регистрации", type: "date" },
    ],
  });
  for (const readOnly of [false, true]) {
    const html = renderToStaticMarkup(createElement(DocumentFields, {
      draft, readOnly, services: [], sources: [], edit: () => assert.fail(),
    }));
    assert.equal(html.match(/aria-expanded="false"/g)?.length, 2);
    assert.match(html, /Получатель/);
    assert.match(html, /Дата регистрации/);
    assert.doesNotMatch(html, /Источник данных|Обязательное поле|Переменная|Удалить поле|person|\bdate\b/);
    assert.equal(html.includes("Добавить поле"), !readOnly);
  }
});
