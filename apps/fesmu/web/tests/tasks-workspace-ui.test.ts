import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { createServer } from "vite";
import { fileURLToPath } from "node:url";
import { collectHighlights } from "../src/widgets/overview/highlights.ts";

const vite = await createServer({
  root: fileURLToPath(new URL("../", import.meta.url)),
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, ws: false, watch: null },
});
after(() => vite.close());
const { ROUTE } = await vite.ssrLoadModule("/src/shared/config/path.ts");
const { updateLoaders } = await vite.ssrLoadModule("/src/widgets/overview/section-updates.ts");
const { taskClient } = await vite.ssrLoadModule("/src/features/tasks/api.ts");
const { certificateClient } = await vite.ssrLoadModule("/src/features/certificate/certificate.fn.ts");
const { CertificateOrderStatus } = await vite.ssrLoadModule("@fesmu/contract/fesmu/service/v1/certificate.service_pb");
const { TaskSlaState } = await vite.ssrLoadModule("@fesmu/contract/tasks/entity/task_pb");
const task = { title: "Заявка", uuid: "example", number: "104", statusName: "В работе" };

test("student highlights include unlinked certificates once and skip closed orders", async (t) => {
  const orders = [
    { id: 12n, status: CertificateOrderStatus.ISSUED, deliveryMethod: "paper", taskNumber: "" },
    { id: 13n, status: CertificateOrderStatus.CANCELLED, deliveryMethod: "paper", taskNumber: "" },
    { id: 14n, status: CertificateOrderStatus.READY, deliveryMethod: "paper", taskNumber: "" },
  ];
  const tasks: (typeof task)[] = [];
  t.mock.method(taskClient, "listMyTasks", async () => ({ tasks }));
  t.mock.method(certificateClient, "certificateMyFetch", async () => ({ orders }));
  const load = async () => {
    const sources = updateLoaders(new AbortController().signal, { student: true, reviewHalls: false });
    const result = await collectHighlights([ROUTE.MY_TASKS], sources);
    assert.deepEqual(result.failed, []);
    assert.equal(result.items.length, 1);
    return result.items[0];
  };
  const ready = await load();
  assert.equal(ready.to, ROUTE.MY_TASKS + "?certificate=14");
  assert.ok(ready.urgent);
  assert.match(ready.detail, /Заберите/);
  orders[2].deliveryMethod = "electronic";
  assert.match((await load()).detail, /подпис/);
  orders[2].deliveryMethod = "paper";
  tasks.push(task);
  const both = await load();
  assert.equal(both.to, ready.to);
  assert.equal(both.links?.[0].to, ROUTE.MY_TASKS + "/" + task.uuid);
  orders[2].taskNumber = task.number;
  const linked = await load();
  assert.equal(linked.to, ROUTE.MY_TASKS + "/" + task.uuid);
  assert.ok(!linked.links?.length);
  tasks.pop();
  orders.pop();
  assert.ok((await load()).summaryOnly);
});

test("only executors load assigned work and only students load personal certificates", async (t) => {
  const assigned = t.mock.method(taskClient, "listAssignedTasks", async () => ({
    tasks: [task, { ...task, uuid: "late", sla: { state: TaskSlaState.OVERDUE } }],
  }));
  const orders = t.mock.method(certificateClient, "certificateMyFetch", async () => ({ orders: [] }));
  t.mock.method(taskClient, "listMyTasks", async () => ({ tasks: [] }));
  const load = (canExecute: boolean) => collectHighlights(
    [ROUTE.TASK_WORK, ROUTE.MY_TASKS], updateLoaders(new AbortController().signal, { canExecute, reviewHalls: false }),
  );
  await load(false);
  assert.equal(assigned.mock.callCount(), 0);
  const { items } = await load(true);
  assert.equal(assigned.mock.callCount(), 1);
  assert.equal(orders.mock.callCount(), 0);
  assert.equal(items[0].to, ROUTE.ASSIGNED_TASKS + "/late");
  assert.ok(items[0].urgent);
  assert.match(items[0].detail, /Срок истёк/);
});

test("the work entry checks access with and without a trailing slash", async () => {
  const { TaskAccessContext } = await vite.ssrLoadModule("/src/features/tasks/task-access.ts");
  const { TaskWorkspace } = await vite.ssrLoadModule("/src/page/tasks/TaskWorkspace.tsx");
  for (const suffix of ["", "/"]) {
    const html = renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: [ROUTE.TASK_WORK + suffix] },
      createElement(TaskAccessContext.Provider, { value: { failed: false } }, createElement(TaskWorkspace))));
    assert.match(html, /Проверяем доступ/);
  }
});

test("service overview ends days, hours and minutes with a single period", async () => {
  const { ServiceOverview } = await vite.ssrLoadModule("/src/page/tasks/service-overview.tsx");
  for (const [completionMinutes, expected] of [[4320, "3 дн."], [120, "2 ч."], [75, "75 мин."]]) {
    for (const confidential of [true, false]) {
      const configuration = {
        service: { name: "Услуга", confidential }, processing: { completionMinutes, warningHours: 1 },
        routes: [], readinessWarnings: [], stageNames: [],
      };
      const data = { configuration, directions: [], queues: [], statuses: [] };
      const html = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(ServiceOverview, { data })));
      assert.ok(html.includes("Срок выполнения — " + expected));
      assert.ok(!html.includes(expected + "."));
      assert.equal(html.includes("Исполнитель получит напоминание"), !confidential);
    }
  }
});
