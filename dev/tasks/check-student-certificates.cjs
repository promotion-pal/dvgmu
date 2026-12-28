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
      const service = {
        id: "9007199254740993",
        directionId: "1",
        name: "Справка о стипендии",
        active: true,
        certificateJournal: true,
        publishedVersionId: "101",
        paper: true,
        electronic: true,
      };
      const electronic = { ...service, id: "87", name: "Расчёт стипендии", paper: false };
      const paper = { ...service, id: "88", name: "Выписка", electronic: false };
      const task = {
        uuid,
        title: service.name,
        number: "REQ-42",
        description: "Заказ справки №700. Бумажная копия",
      };
      const order = {
        id: "700",
        serviceId: service.id,
        serviceName: service.name,
        versionId: service.publishedVersionId,
        deliveryMethod: "paper",
        copies: 2,
        faculty: "Лечебный",
        status: 1,
        createdAt: new Date().toISOString(),
      };
      const old = { ...order, id: "701", status: 2 };
      const attempts = [];
      let catalogReads = 0;
      let registered = false,
        confirmations = 0,
        submissions = 0,
        electronicSubmissions = 0;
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
            catalogReads++;
            json = {
              services: [
                service, electronic, paper,
                { ...service, id: "89", name: "Без публикации", publishedVersionId: "0" },
                { ...service, id: "90", name: "Неактивная", active: false },
                { ...service, id: "91", name: "Нет доставки", paper: false, electronic: false },
                { ...service, id: "92", name: "Только регистратор", registrationOnly: true },
              ],
            };
            break;
          case "CertificateOrder": {
            const body = r.request().postDataJSON();
            assert(!("type" in body));
            if (body.serviceId === paper.id) {
              attempts.push([body.versionId, body.deliveryMethod, body.copies]);
              if (body.versionId !== paper.publishedVersionId) {
                return r.fulfill({
                  status: 400,
                  json: { code: "failed_precondition", message: "Шаблон изменился, откройте форму заново" },
                });
              }
              json = { success: true, order: { ...order, id: "703", serviceId: paper.id, serviceName: paper.name,
                versionId: body.versionId, deliveryMethod: body.deliveryMethod, copies: body.copies } };
              break;
            }
            assert.equal(body.versionId, service.publishedVersionId);
            if (body.serviceId === electronic.id) {
              assert.equal(body.deliveryMethod, "electronic");
              assert.equal(body.copies, 1);
              electronicSubmissions++;
              json = { success: true, order: { ...order, id: "702", serviceId: electronic.id, serviceName: electronic.name, deliveryMethod: "electronic", copies: 1 } };
              break;
            }
            assert.equal(body.serviceId, service.id);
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
                r.request().postDataJSON().search !== "о стипендии" &&
                !!r.request().postDataJSON().completed === (order.status === 2)
                  ? [task]
                  : [],
            };
            break;
          case "GetMyTaskHistory":
            if (order.deliveryMethod === "electronic") json = { events: [{ kind: "certificate_signature" }] };
            break;
          case "GetMyTask":
            assert.equal(r.request().postDataJSON().uuid, uuid);
            json = order.status === 2
              ? { task: { ...task, completedAt: new Date().toISOString() }, statusName: "Выдана" }
              : { task, statusName: "Заказана" };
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
      const dlg = page.getByRole("dialog");
      await button(`Заказать справку «${paper.name}»`).click();
      assert.equal(await dlg.getByRole("radio").count(), 1);
      assert(await dlg.getByRole("radio", { name: "Бумажная копия" }).isChecked());
      await button("Отмена").click();
      await dlg.waitFor({ state: "detached" });
      assert.equal(await page.getByRole("button", { name: /Заказать справку/ }).count(), 3);
      await button(`Заказать справку «${electronic.name}»`).click();
      assert.equal(await dlg.getByRole("radio").count(), 1);
      assert(await dlg.getByRole("radio", { name: "Электронная справка" }).isChecked());
      await button("Отправить заявку").click();
      await dlg.getByRole("link", { name: "Открыть заявку" }).waitFor();
      assert.equal(electronicSubmissions, 1);
      await page.keyboard.press("Escape");
      await dlg.waitFor({ state: "detached" });
      await button(`Заказать справку «${paper.name}»`).click();
      await dlg.locator("input[type=number]").fill("3");
      const previousReads = catalogReads;
      Object.assign(paper, { publishedVersionId: "102", paper: false, electronic: true });
      await button("Отправить заявку").click();
      await dlg.getByText("Условия заказа изменились").waitFor();
      await button("Отмена").click();
      await dlg.waitFor({ state: "detached" });
      await button(`Заказать справку «${paper.name}»`).click();
      assert(catalogReads > previousReads);
      assert.equal(await dlg.getByRole("radio").count(), 1);
      assert(await dlg.getByRole("radio", { name: "Электронная справка" }).isChecked());
      assert.equal(await dlg.locator("input[type=number]").count(), 0);
      assert.deepEqual(attempts, [["101", "paper", 3]]);
      await button("Отправить заявку").click();
      await dlg.getByRole("link", { name: "Открыть заявку" }).waitFor();
      assert.deepEqual(attempts, [["101", "paper", 3], ["102", "electronic", 1]]);
      await page.keyboard.press("Escape");
      await dlg.waitFor({ state: "detached" });
      await button(`Заказать справку «${service.name}»`).click();
      await dlg.getByText("Электронная справка", { exact: true }).click();
      assert.equal(await dlg.locator("input[type=number]").count(), 0);
      await dlg.getByText("Бумажная копия", { exact: true }).click();
      await dlg.locator("input[type=number]").fill("11");
      assert(await button("Отправить заявку").isDisabled());
      await dlg.locator("input[type=number]").fill("2");
      await button("Отправить заявку").click();
      await page.getByRole("link", { name: "Открыть заявку" }).click();
      await page.getByText(/Номер заявки появится/).waitFor();
      assert.equal(submissions, 1);
      registered = true;
      order.taskNumber = task.number;
      order.registryNumber = "04-15";
      order.registeredAt = "2026-12-27T15:00:00Z";
      order.status = 3;
      await page.waitForURL(my + "/" + uuid, { timeout: 8500 });
      await button("Забрал справку").waitFor();
      await page.getByText("Реестр № 04-15 от 28.12.2026", { exact: true }).waitFor();
      await page.getByText("Данные заявки", { exact: true }).click();
      assert(!(await page.locator("main").innerText()).includes("700"));
      await fits();
      await page.goto(my);
      await button("Забрал справку").click();
      await button("Отмена").click();
      assert.equal(confirmations, 0);
      await button("Забрал справку").click();
      const closure = page.waitForResponse(r => r.url().endsWith("/GetMyTask") && r.request().method() === "POST");
      await button("Подтвердить получение").click();
      assert((await (await closure).json()).task.completedAt);
      await page.getByText(/Активных заявок нет/).waitFor();
      assert.equal(await page.getByRole("link", { name: task.title }).count(), 0);
      assert.equal(await button("Забрал справку").count(), 0);
      assert.equal(confirmations, 1);
      await page.getByRole("link", { name: /Завершённые/ }).click();
      await page.getByRole("link", { name: task.title }).waitFor();
      await page.getByText("Выдана", { exact: true }).nth(1).waitFor();
      assert.equal(await page.getByText("Выдана", { exact: true }).count(), 2);
      await page.getByLabel("Название или номер заявки").fill("о стипендии");
      await button("Найти").click();
      await page.getByRole("link", { name: task.title }).waitFor({ state: "detached" });
      await page.getByText("Выдана", { exact: true }).waitFor();
      assert.equal(await page.getByText(/По этим фильтрам заявки не найдены/).count(), 0);
      await button("Очистить").click();
      await page.getByRole("link", { name: task.title }).waitFor();
      order.status = 3;
      order.deliveryMethod = "electronic";
      await page.getByRole("link", { name: /Активные/ }).click();
      await page.getByText("Ожидает подписи", { exact: true }).waitFor();
      assert.equal(await button("Забрал справку").count(), 0);
      await page.goto(my + "?certificate=700");
      await page.waitForURL(my + "/" + uuid);
      await page.getByText("Ожидает подписи", { exact: true }).waitFor();
      await page.getByRole("region", { name: "Ход выполнения" }).getByText("Электронная справка ожидает подписи").waitFor();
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
