// Local portal with simulated Connect calls. No orders are created in the journal.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const origin = "http://127.0.0.1:" + (Number(process.env.PORT) || 4173);
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  try {
    for (const width of [1280, 360, 320]) {
      const page = await browser.newPage({ viewport: { width, height: 840 } });
      page.setDefaultTimeout(5000);
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      const uuid = "11111111-1111-4111-8111-111111111112";
      const task = {
        uuid,
        title: "Справка об обучении",
        number: "REQ-42",
        description: "Заказ справки №700. Бумажная копия",
      };
      const order = {
        id: "700",
        type: 6,
        deliveryMethod: "paper",
        copies: 2,
        faculty: "Лечебный",
        status: 1,
        createdAt: new Date().toISOString(),
      };
      const old = { ...order, id: "701", status: 2 };
      let registered = false,
        confirmations = 0,
        submissions = 0;
      const kind = { type: 6, label: "Об обучении", archived: false };
      await page.route("**/certificate-catalog", (r) => r.fulfill({ json: [kind] }));
      await page.route(/\/(contract\.|tasks\.service\.)/, async (r) => {
        const method = r.request().url().split("/").pop();
        let json = {};
        switch (method) {
          case "UserMe":
            json = { user: { uuid, mdmId: "1", roles: [3] }, firstName: "Анна", lastName: "Тестова" };
            break;
          case "ListDirections":
            json = { directions: [{ id: "1", name: "Справки", active: true }] };
            break;
          case "ListRequestServices":
            json = { services: [{ id: "12", directionId: "1", name: "Тест", certificateType: 6, active: true }] };
            break;
          case "CertificateOrder": {
            const body = r.request().postDataJSON();
            assert.equal(body.deliveryMethod, "paper");
            assert.equal(body.copies, 2);
            submissions++;
            json = { success: true, order };
            break;
          }
          case "CertificateConfirmPickup":
            assert.equal(r.request().postDataJSON().id, "700");
            confirmations++;
            order.status = 2;
            json = { order };
            break;
          case "CertificateMyFetch":
            json = { orders: [order, old] };
            break;
          case "ListMyTasks":
            json = {
              tasks:
                registered &&
                r.request().postDataJSON().search !== "об обучении" &&
                !!r.request().postDataJSON().completed === (order.status === 2)
                  ? [task]
                  : [],
            };
            break;
          case "GetMyTask":
            json = { task, statusName: "Заказана" };
            break;
          case "CreateTask":
            throw Error("Generic task must not be submitted");
        }
        await r.fulfill({ json });
      });
      const button = (name) => page.getByRole("button", { name, exact: true });
      const fits = async () =>
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      const my = origin + "/lk/tasks/my";
      await page.goto(my);
      await page.getByRole("link", { name: "Подать заявку", exact: true }).click();
      await button("Заказать справку «Об обучении»").click();
      const dlg = page.getByRole("dialog");
      await dlg.getByText("Электронная справка", { exact: true }).click();
      assert.equal(await dlg.locator("input[type=number]").count(), 0);
      await dlg.getByText("Бумажная копия", { exact: true }).click();
      await dlg.locator("input[type=number]").fill("2");
      await button("Отправить заявку").click();
      await page.getByRole("link", { name: "Открыть заявку" }).click();
      await page.getByText(/Номер заявки появится/).waitFor();
      assert.equal(submissions, 1);
      registered = true;
      order.taskNumber = task.number;
      order.status = 3;
      await page.waitForURL(my + "/" + uuid, { timeout: 8500 });
      await button("Забрал справку").waitFor();
      await page.getByText("Данные заявки", { exact: true }).click();
      assert(!(await page.locator("main").innerText()).includes("700"));
      await fits();
      await page.goto(my);
      await button("Забрал справку").click();
      await button("Отмена").click();
      assert.equal(confirmations, 0);
      await button("Забрал справку").click();
      await button("Подтвердить получение").click();
      await page.getByText("Выдана", { exact: true }).waitFor();
      assert.equal(confirmations, 1);
      await page.getByRole("link", { name: /Завершённые/ }).click();
      await page.getByRole("link", { name: task.title }).waitFor();
      await page.getByText("Выдана", { exact: true }).nth(1).waitFor();
      assert.equal(await page.getByText("Выдана", { exact: true }).count(), 2);
      await page.getByLabel("Название или номер заявки").fill("об обучении");
      await button("Найти").click();
      await page.getByRole("link", { name: task.title }).waitFor({ state: "detached" });
      await page.getByText("Выдана", { exact: true }).waitFor();
      assert.equal(await page.getByText(/По этим фильтрам заявки не найдены/).count(), 0);
      order.status = 3;
      order.deliveryMethod = "electronic";
      await page.goto(my + "?certificate=700");
      await page.waitForURL(my + "/" + uuid);
      await page.getByText("Подготовлена", { exact: true }).waitFor();
      assert.equal(await button("Забрал справку").count(), 0);
      assert.equal(await page.getByText(/Скачать PDF/).count(), 0);
      await fits();
      assert.deepEqual(errors, []);
      console.log(width, "OK");
      await page.close();
    }
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
