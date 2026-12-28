const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const origin = "http://127.0.0.1:" + (Number(process.env.PORT) || 4173);

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  try {
    const p = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
    p.setDefaultTimeout(90000);
    const button = name => p.getByRole("button", { name, exact: true });
    const link = p.getByRole("link", { name: "Открыть бота в MAX" });
    const qr = p.locator('svg[width="144"]');
    const url = "https://max.ru/test?start=" + "a".repeat(48);
    const actions = [];
    let data = { maxConfigured: true, maxEnabled: false };
    await p.route("**/*", route => {
      const request = route.request();
      const target = new URL(request.url());
      if (target.pathname.endsWith("/UserMe")) return route.fulfill({ json: {
        user: { uuid: "11111111-1111-4111-8111-111111111111", mdmId: "1", roles: [3] },
        firstName: "Тест", lastName: "Проверка",
      } });
      if (target.pathname.endsWith("/ChannelSettings")) {
        const body = request.postDataJSON();
        if (body.action !== "get") actions.push(body);
        if (body.action === "start") {
          data = { maxEnabled: true, maxPending: true, maxVersion: "request", maxRetryIn: 60, maxExpiresIn: 600 };
          return route.fulfill({ json: { ...data, link: url } });
        }
        return route.fulfill({ json: data });
      }
      if (target.pathname.includes("/contract.")) return route.fulfill({ json: {} });
      return target.origin === origin && request.method() === "GET" ? route.continue() : route.abort();
    });
    const filters = p.getByRole("group", { name: "Фильтр уведомлений" });
    const open = async () => {
      await filters.getByRole("button", { name: "Актуальные", exact: true }).click();
      await filters.getByRole("button", { name: "Настройки", exact: true }).click();
    };
    await p.goto(origin + "/lk/notifications");
    await open();
    await p.getByText(/Подключение MAX временно недоступно/).waitFor();
    assert.equal(await button("Подключить MAX").count(), 0);

    data.maxEnabled = true;
    await open();
    await button("Подключить MAX").click();
    await link.waitFor();
    await open();
    assert.equal(await link.getAttribute("href"), url);
    assert(await qr.isVisible());
    assert(await button("Новая ссылка").isDisabled());
    assert.deepEqual(actions.map(a => a.action), ["start"]);

    await p.reload();
    await open();
    await p.getByText(/Повторный запрос через/).waitFor();
    assert.equal(await link.count(), 0);
    assert.equal(await qr.count(), 0);
    assert(await button("Новая ссылка").isDisabled());

    data = { maxEnabled: true, max: "711", maxVersion: "confirmed", max_tasks: true, stale: true };
    await button("Отменить").click();
    await p.getByText(/Настройки изменились в другой вкладке/).waitFor();
    assert.deepEqual(actions.at(-1), { action: "cancel", channel: "max", version: "request" });
    assert(await p.getByLabel("Заявки · MAX").isChecked());
    data = { ...data, stale: false, maxPaused: true };
    await open();
    await p.getByText("Приостановлен").waitFor();
    await p.getByText(/снова запустите бота/).waitFor();
    assert.equal(await p.getByText("Подключён", { exact: true }).count(), 0);
    data = { maxEnabled: true };
    await button("Отключить").click();
    await button("Подключить MAX").waitFor();
    assert.deepEqual(actions.at(-1), { action: "disconnect", channel: "max", version: "confirmed" });

    await button("Подключить MAX").click();
    await link.waitFor();
    data.maxVersion = "replacement";
    await open();
    await button("Новая ссылка").waitFor();
    assert.equal(await link.count(), 0);
    assert.equal(await qr.count(), 0);
    console.log("MAX settings OK");
  } finally {
    await browser.close();
  }
})().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
