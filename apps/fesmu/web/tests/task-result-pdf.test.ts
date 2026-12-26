import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { create } from "@bufbuild/protobuf";
import type * as tasks from "@fesmu/contract/tasks/service/task_service_pb";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

test("карточка сохраняет текст результата и предлагает PDF только по признаку сервера", async t => {
  const vite = await createServer({
    root: fileURLToPath(new URL("../", import.meta.url)),
    ssr: { noExternal: ["@fesmu/contract"] },
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, ws: false, watch: null },
  });
  t.after(() => vite.close());
  const { GetMyTaskResponseSchema } = await vite.ssrLoadModule("@fesmu/contract/tasks/service/task_service_pb") as typeof tasks;
  const { TaskDetails } = await vite.ssrLoadModule("/src/page/tasks/task-details.tsx");
  const render = (hasResultPdf: boolean, result = "") => {
    const data = create(GetMyTaskResponseSchema, {
      hasResultPdf, task: { uuid: "test", number: "123", result },
    });
    return renderToStaticMarkup(createElement(TaskDetails, { data }));
  };
  const pending = render(false, "Запись оформлена");
  assert.match(pending, /Запись оформлена/);
  assert.doesNotMatch(pending, /Скачать PDF/);
  const rejected = render(false, "Недостаточно данных о месте работы");
  assert.match(rejected, /Недостаточно данных о месте работы/);
  assert.doesNotMatch(rejected, /Скачать PDF/);
  const completed = render(true, "Запись оформлена");
  assert.match(completed, /Запись оформлена/);
  assert.match(completed, /Предпросмотр PDF/);
  assert.match(completed, /aria-haspopup="dialog"/);
  assert.match(completed, /Скачать PDF/);
  assert.match(render(true), /Скачать PDF/);
  assert.doesNotMatch(render(false), /Результат|Скачать PDF/);
});
