// Read-only browser smoke test on dev/docker-compose.yml, with real demo sessions.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const users = require("../adfs-mock/users.json");
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  try {
    // Both endpoints must reach Tasks through the portal gateway, even before login.
    const guest = await browser.newContext();
    for (const method of ["ListTaskWorkspace", "PrepareTaskDocument"]) {
      const response = await guest.request.post("http://localhost:18200/tasks.service.TaskService/" + method, { data: {} });
      assert.equal(response.status(), 401, method);
    }
    await guest.close();
    for (const [username, width] of [["demo-student-1", 320], ["staff", 360], ["admin", 1280]]) {
      const context = await browser.newContext({ viewport: { width, height: 850 } });
      await context.request.post("http://localhost:18201/login", {
        form: { username, password: users.find(u => u.login === username).password }, maxRedirects: 0,
      });
      const me = await context.request.get("http://localhost:18201/api/v1/auth/me");
      assert(me.ok(), username + " login failed");
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", e => errors.push(e.message));
      page.setDefaultTimeout(10000);
      for (const route of ["my", "work"]) {
        const response = page.waitForResponse(r => r.url().endsWith("/GetMyTaskAccess") && r.request().method() === "POST");
        await page.goto("http://localhost:18300/lk/tasks/" + route);
        const rights = await response;
        assert(rights.ok(), "rights " + rights.status());
        if (route === "my") await page.getByRole("navigation", { name: "Мои заявки" }).waitFor();
        else await page.waitForURL(url => url.pathname.startsWith("/lk/tasks/") && !url.pathname.endsWith("/work"));
        await page.getByRole("heading").first().waitFor();
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        console.log(username, width, new URL(page.url()).pathname);
      }
      const workspace = page.getByRole("navigation", { name: "Работа с заявками" });
      for (const path of ["dispatch", "archive", "registry"]) {
        const href = "/lk/tasks/" + path;
        if (!(await workspace.locator('a[href="' + href + '"]').count())) continue;
        const rows = page.waitForResponse(r => r.url().endsWith("/ListTaskWorkspace") && r.request().method() === "POST");
        await page.goto("http://localhost:18300" + href);
        assert((await rows).ok(), username + " " + path);
        await workspace.waitFor();
        console.log(username, path, "OK");
      }
      const catalog=page.waitForResponse(r => r.url().endsWith("/ListRequestServices") && r.request().method()==="POST");
      await page.goto("http://localhost:18300/lk/tasks");
      assert((await catalog).ok());
      await page.getByRole("searchbox",{name:/названию и описанию/}).waitFor();
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      if(username==="admin"){
        await page.goto("http://localhost:18300/lk/tasks/admin");
        await page.getByRole("link",{name:"Изменить услугу"}).first().click();
        const settings = page.getByRole("navigation", { name: "Настройки услуги" });
        await settings.waitFor();
        for (const viewport of [1280, 360, 320]) {
          await page.setViewportSize({ width: viewport, height: 850 });
          const fits = async () => assert(
            await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
            "admin overflow " + viewport + " " + page.url(),
          );
          await fits();
          await page.getByRole("button", { name: "Как видит заявитель" }).click();
          await page.getByRole("dialog").waitFor();
          await fits();
          await page.keyboard.press("Escape");
          for (const [label, target] of [
            ["Форма заявки", "#task-service-check"],
            ["Кто обрабатывает заявки", "#task-service-routing"],
            ["Срок и уведомления", "#task-service-alerts"],
            ["Как проходит заявка", "select[name=initialStatusId]"],
          ]) {
            await settings.getByText(label, { exact: true }).click();
            if (target === "#task-service-check" && viewport < 1024) {
              await page.getByRole("button", { name: "Показать предпросмотр" }).click();
            }
            await page.locator(target).waitFor();
            await fits();
            await page.getByRole("link", { name: "К услуге", exact: true }).click();
            await settings.waitFor();
          }
        }
        await settings.getByText("Форма заявки", { exact: true }).click();
        const fields = page.getByLabel("Дополнительные поля", { exact: true });
        await fields.waitFor();
        if (!(await fields.locator("select option:checked").allTextContents()).includes("Помещение из справочника")) {
          await page.getByRole("button", { name: "Добавить поле", exact: true }).click();
          const field = fields.getByRole("group", { name: /^Поле [0-9]+$/ }).last();
          await field.getByLabel("Тип поля").selectOption({ label: "Помещение из справочника" });
        }
        await page.getByRole("button", { name: "Показать предпросмотр" }).click();
        await page.locator("#task-service-check").getByText("Выбрать помещение", {exact:true}).click();
        const roomPicker = page.getByRole("dialog", { name: "Выберите помещение" });
        await roomPicker.getByRole("searchbox", { name: "Поиск помещения" }).waitFor();
        assert(await roomPicker.evaluate(el => el.scrollWidth <= el.clientWidth + 1), "room picker overflow");
        await page.keyboard.press("Escape");
        console.log("admin service, SLA and preview OK");
      }
      assert.deepEqual(errors, []);
      await context.close();
    }
  } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
