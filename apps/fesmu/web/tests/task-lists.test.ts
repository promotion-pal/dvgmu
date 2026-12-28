import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { createServer } from "vite";

const vite = await createServer({
  root: fileURLToPath(new URL("../", import.meta.url)),
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, ws: false, watch: null },
});
after(() => vite.close());

test("выданная бумажная справка ждёт закрытия только в активных заявках", async () => {
  const { splitPickups } = await vite.ssrLoadModule("/src/page/tasks/certificate-pickup.ts");
  const { CertificateOrderStatus: Status } = await vite.ssrLoadModule("@fesmu/contract/fesmu/service/v1/certificate.service_pb");
  const tasks = ["ready", "issued", "other", "digital"].map((number) => ({ number }));
  const orders = new Map([
    ["ready", { deliveryMethod: "paper", status: Status.READY }],
    ["issued", { deliveryMethod: "paper", status: Status.ISSUED }],
    ["digital", { deliveryMethod: "electronic", status: Status.ISSUED }],
  ]);
  assert.deepEqual(splitPickups(tasks, orders), {
    tasks: [tasks[0], tasks[2], tasks[3]],
    waiting: [tasks[1]],
  });
  assert.deepEqual(splitPickups(tasks), { tasks, waiting: [] });
});

test("полный сброс очищает форму поиска в распределении, реестре и архиве", async () => {
  const { TaskAccessContext } = await vite.ssrLoadModule("/src/features/tasks/task-access.ts");
  const { WorkspaceList } = await vite.ssrLoadModule("/src/page/tasks/WorkspaceList.tsx");
  const { TaskArchive } = await vite.ssrLoadModule("/src/page/tasks/TaskArchive.tsx");
  const rights = { canViewQueues: true, canExecute: true, canViewRegistry: true, canDispatch: true };
  for (const page of [createElement(WorkspaceList), createElement(WorkspaceList, { registry: true }), createElement(TaskArchive)]) {
    const html = renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: ["/?q=REQ&assignee=Ivanov"] },
      createElement(TaskAccessContext.Provider, { value: { rights } }, page)));
    assert.match(html, /<form[^>]*>.*name="q".*<button[^>]*type="reset"[^>]*>Сбросить всё<\/button>.*<\/form>/);
  }
});
