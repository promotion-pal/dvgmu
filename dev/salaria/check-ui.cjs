// Run against the fictional compose stack only. Transitions require a fresh
// disposable project: this option deliberately advances revisions.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const { existsSync, readFileSync } = require("node:fs");
const { execFileSync } = require("node:child_process");
const path = require("node:path");
const url = "http://127.0.0.1:19300/lk/my/payslips";
const transitions = process.argv.includes("--transitions");
function compose(...args) {
  assert.equal(process.env.COMPOSE_PROJECT_NAME, "salaria_check");
  return execFileSync(
    "docker",
    ["compose", "-p", "salaria_check", "-f", path.join(__dirname, "../compose.salaria.yml"), ...args],
    { encoding: "utf8" },
  );
}
function feed(action) {
  return compose("run", "--rm", "--no-deps", "exchange", action).trim().split("\n");
}
const button = (page, name) => page.getByRole("button", { name, exact: true });
const visible = (p, t) => p.getByText(t, { exact: false }).first().waitFor();
const content = async (p) => (await p.locator("body").innerText()).replaceAll("\u00a0", " ");
async function layouts(p, profile) {
  const section = p.locator('section[aria-label="Расчётные листки"]');
  assert.equal(await section.getByRole("button", { name: /^(Тёмная|Светлая) тема$/ }).count(), 0);
  const originalTheme = await p.evaluate(() => document.documentElement.classList.contains("dark"));
  for (let i = 0; i < 2; i++) {
    await p.evaluate((dark) => document.documentElement.classList.toggle("dark", dark), i === 1);
    for (const width of [1440, 768, 390, 320]) {
      await p.setViewportSize({ width, height: 930 });
      await p.waitForTimeout(180);
      const overflow = await p.evaluate(() =>
        Array.from(document.querySelectorAll('section[aria-label="Расчётные листки"] *'))
          .filter((e) => {
            const b = e.getBoundingClientRect();
            return (
              b.width > 0 &&
              (b.right > window.innerWidth + 1 ||
                b.left < -1 ||
                (e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 2))
            );
          })
          .map((e) => e.tagName + "." + e.className)
          .slice(0, 4),
      );
      assert.deepEqual(overflow, [], profile + " width " + width + " " + overflow);
      if (process.env.SALARIA_SCREENSHOTS && [390, 1440].includes(width)) {
        await p.screenshot({
          path: path.join(process.env.SALARIA_SCREENSHOTS, profile + "-" + width + "-" + i + ".png"),
        });
      }
    }
  }
  await p.evaluate((dark) => document.documentElement.classList.toggle("dark", dark), originalTheme);
  await p.setViewportSize({ width: 1440, height: 930 });
}
async function pdf(p, filename, idx = 0) {
  const [download] = await Promise.all([
    p.waitForEvent("download"),
    button(p, "Скачать PDF").nth(idx).click(),
  ]);
  const fixture = path.join(__dirname, filename);
  const file = existsSync(fixture) ? fixture : path.join(
    __dirname, "../../apps/fesmu/web/src/page/payslips/demo-pdf", filename,
  );
  assert.ok(readFileSync(await download.path()).equals(readFileSync(file)), "unexpected PDF");
}
async function month(p, current, next, keyboard = false) {
  await button(p, current).focus();
  await p.keyboard.press("Enter");
  const choice = button(p.getByRole("dialog"), next);
  if (keyboard) await choice.press("Enter");
  else await choice.click();
  const page = p.getByRole("region", { name: "Расчётные листки" });
  await button(page, next).and(p.locator(":focus")).waitFor();
}
async function replyDrafts(p) {
  const entries = ["2", "1"].map((id) => ({
    id, period: "2026-11", documentId: "Б-1126", version: 1,
    text: "Вопрос " + id, createdAt: "2026-12-01T10:00:00Z",
  }));
  const service = "**/contract.fesmu.salaria.v1.SalariaService/";
  await p.route(service + "PayslipQuestionQueueFetch", (route) => route.fulfill({ json: { entries } }));
  await p.route(service + "PayslipQuestionReply", (route) => {
    const { id, text } = route.request().postDataJSON();
    const entry = entries.find((item) => item.id === id);
    entry.reply = text;
    entry.repliedAt = "2026-12-02T10:00:00Z";
    return route.fulfill({ json: entry });
  });
  await p.setViewportSize({ width: 320, height: 900 });
  await button(p, "Обновить данные").click();
  const cards = p.getByRole("article");
  const first = cards.filter({ hasText: "Обращение № 2" });
  const second = cards.filter({ hasText: "Обращение № 1" });
  await first.getByRole("textbox").fill("Готово");
  await second.getByRole("textbox").fill("Доплата будет указана отдельной строкой.");
  await button(first, "Отправить ответ").click();
  await first.getByText("Ответ бухгалтерии").waitFor();
  assert.equal(await second.getByRole("textbox").inputValue(), "Доплата будет указана отдельной строкой.");
  assert.equal(await cards.getByRole("textbox").count(), 1);
}
async function first(p) {
  await visible(p, "Соколова Анна");
  await p.getByRole("link", { name: "Расчётные листки", exact: true }).first().waitFor();
  await p.locator("article").getByText("Выплачено частично", { exact: true }).first().waitFor();
  await p.locator("article").nth(1).waitFor();
  assert.equal(await p.getByRole("link", { name: "Обращения в бухгалтерию", exact: true }).count(), 0);
  assert.equal(await p.locator("article").getByText("Выплачено полностью", { exact: true }).count(), 0);
  assert.ok(!(await content(p)).match(/Орлов|Аналитика зарплаты|Тестовые данные|Локальный стенд|вымышленные данные/i));
  assert.equal(await button(p, "Обратиться в бухгалтерию").count(), 2);
  assert.equal(await button(p, "Мои обращения").count(), 1);
  await layouts(p, "staff");
  await pdf(p, "А-1126-v1.pdf");
  await pdf(p, "Б-1126-v1.pdf", 1);
  await button(p, "Объединить суммы").click();
  await visible(p, "Сводка за месяц");
  assert.ok((await content(p)).includes("42 520,55 ₽"));
  assert.equal(await p.getByText("Выплачено полностью", { exact: true }).count(), 0);
  await layouts(p, "summary");
  await button(p, "К листку").last().click();
  await p.locator("article").last().waitFor();
  await month(p, "Ноябрь 2026", "Декабрь 2026");
  await visible(p, "Листок ещё не сформирован");
  assert.ok(!(await content(p)).includes("Дата неизвестна"));
  await p.getByRole("button", { name: /^Уведомления, непрочитанных/ }).click();
  const panel = p.getByRole("dialog");
  await panel.getByText("Загружаем уведомления…").waitFor({ state: "hidden" });
  assert.equal(await panel.getByText(/Расчётный листок обновлён · 2026-10/).count(), 0);
  await p.keyboard.press("Escape");
  await month(p, "Декабрь 2026", "Октябрь 2026");
  const settledSlip = p.locator("article#А-1026");
  await settledSlip.getByText("Выплачено полностью", { exact: true }).waitFor();
  assert.equal(await settledSlip.getByText("Листок обновлён", { exact: true }).count(), 0);
  await pdf(p, "А-1026-v2.pdf");
  await month(p, "Октябрь 2026", "Сентябрь 2026");
  await pdf(p, "А-926-v1.pdf");
  await p.goBack();
  await button(p, "Октябрь 2026").waitFor();
  await month(p, "Октябрь 2026", "Ноябрь 2026");
  await p.route("**/contract.fesmu.salaria.v1.SalariaService/Month", (r) => r.abort());
  await button(p, "Обновить данные").click();
  await visible(p, "Не удалось получить данные");
  assert.equal(await p.locator("article").count(), 0);
  await p.unroute("**/contract.fesmu.salaria.v1.SalariaService/Month");
  await button(p, "Повторить").click();
  await p.locator("article").first().waitFor();
  if (!transitions) return;
  compose(
    "exec",
    "-T",
    "postgres",
    "psql",
    "-U",
    "postgres",
    "-d",
    "fesmu_salaria",
    "-v",
    "ON_ERROR_STOP=1",
    "-c",
    "INSERT INTO mappings SELECT person,'extra',unit,owner FROM mappings WHERE person='person-a' AND assignment='main'",
  );
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(feed("regression"), [
      "pdf_mismatch",
      "awaiting",
      "invalid_period",
      "invalid",
      "pdf_missing",
      "published",
    ]);
  }
  await button(p, "Обновить данные").click();
  await visible(p, "версия 1");
  await pdf(p, "А-1126-v1.pdf");
  await month(p, "Ноябрь 2026", "Август 2026");
  await visible(p, "Доцент · Ожидаемая дата 15.09.2026");
  const regressionSlip = p.locator("article#Тест-08");
  const headings = (await regressionSlip.locator("tr").allInnerTexts())
    .filter((s) => /Основная работа|совместительству/.test(s))
    .map((s) => s.replace(/\s+/g, " ").trim());
  assert.deepEqual(headings, [
    "Основная работа 48 000,00 ₽",
    "Работа по совместительству в ДВГМУ 12 000,00 ₽",
  ]);
  assert.equal(await regressionSlip.locator('table[aria-label="Начисления"] tbody tr').count(), 9);
  await month(p, "Август 2026", "Ноябрь 2026");
  assert.deepEqual(feed("correct"), ["corrected"]);
  await button(p, "Скачать PDF").first().click();
  await visible(p, "Не удалось скачать эту версию");
  await visible(p, "версия 2");
  await pdf(p, "А-1126-v2.pdf");
  await month(p, "Ноябрь 2026", "Октябрь 2026");
  const notice = p.getByRole("dialog").getByText("Расчётный листок обновлён · 2026-11", { exact: true });
  for (let attempt = 0; attempt < 5; attempt++) {
    await p.getByRole("button", { name: /^Уведомления, непрочитанных/ }).click();
    if (await notice.waitFor({ timeout: 2000 }).then(() => true, () => false)) break;
    await p.keyboard.press("Escape");
  }
  await notice.waitFor();
  assert.ok(!(await p.getByRole("dialog").innerText()).includes("₽"));
  await notice.click();
  await p.waitForURL((u) => u.searchParams.get("period") === "2026-11" && u.searchParams.get("slip") === "А-1126");
  await p.locator("article#А-1126").getByText("Листок обновлён", { exact: true }).waitFor();
  feed("delay");
  await button(p, "Обновить данные").click();
  await visible(p, "Обновление задерживается");
  await pdf(p, "А-1126-v2.pdf");
  feed("recover");
  feed("revoke");
  feed("replay");
  await button(p, "Скачать PDF").first().click();
  await visible(p, "Расчётный лист на актуализации в бухгалтерии");
  assert.equal(await button(p, "Скачать PDF").count(), 1);
  assert.ok(!(await content(p)).includes("Обновление задерживается"));
  await pdf(p, "Б-1126-v1.pdf");
  feed("replace");
  await button(p, "Обновить данные").click();
  await visible(p, "версия 4");
  await visible(p, "PDF недоступен");
}
async function second(p) {
  await month(p, "Ноябрь 2026", "Октябрь 2026", true);
  await p.locator("article").getByRole("row", { name: /Зарплата за месяц.*28\s000,00 ₽/ }).waitFor();
  assert.ok(!(await content(p)).includes("Соколова"));
  await pdf(p, "В-1026-v2.pdf");
  await layouts(p, "staff2");
  await month(p, "Октябрь 2026", "Ноябрь 2026");
  await visible(p, "08.12.2026");
  await month(p, "Ноябрь 2026", "Январь 2026");
  await visible(p, "версия 3");
  await month(p, "Январь 2026", "Декабрь 2025");
  await visible(p, "дек. 2025");
  assert.ok((await content(p)).includes("0,00 ₽"));
  await p.goto(url + "?period=2026-11&slip=" + encodeURIComponent("А-1126"));
  await visible(p, "Листок недоступен");
  assert.equal(await p.locator("article").count(), 0);
  await p.goto(url + "?view=question-queue");
  await visible(p, "Нет доступа к этому разделу");
  assert.equal(await p.locator("article").count(), 0);
  await p.getByRole("link", { name: "К моим листкам" }).click();
  await button(p, "Ноябрь 2026").waitFor();
}
async function main() {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    for (const login of ["staff", "staff2", "accounting", "monitor", "audit", "admin"]) {
      const p = await browser.newPage({ viewport: { width: 1440, height: 930 } });
      p.setDefaultTimeout(12000);
      const errors = [];
      p.on("pageerror", (e) => errors.push(e.message));
      await p.goto(url);
      await p.getByText("Войти", { exact: true }).first().click();
      await p.locator("#username").fill(login);
      await p.locator("#password").fill("local123");
      await p.locator("button[type=submit]").click();
      await p.waitForURL(url);
      if (login === "staff") await first(p);
      if (login === "staff2") await second(p);
      if (login === "accounting") {
        await visible(p, "Листок ещё не получен");
        assert.equal(await button(p, "Мои листки").count(), 0);
        assert.equal(await button(p, "Обращения в бухгалтерию").count(), 0);
        const queue = p.getByRole("link", { name: "Обращения в бухгалтерию", exact: true });
        if (!await queue.isVisible()) await p.getByText("Закупки и зарплата", { exact: true }).first().click();
        await queue.waitFor();
        await queue.click();
        await p.waitForURL(url + "?view=question-queue");
        await p.getByRole("heading", { name: "Обращения в бухгалтерию", exact: true }).waitFor();
        assert.equal(await queue.getAttribute("data-active"), "true");
        assert.equal(await p.getByRole("link", { name: "Расчётные листки", exact: true }).getAttribute("data-active"), "false");
        await replyDrafts(p);
        await p.getByRole("link", { name: "Загрузить расчётные листки", exact: true }).click();
        await p.waitForURL(url + "?view=import");
        await button(p, "Выбрать XLSX").waitFor();
        await visible(p, "Журнал загрузок Excel");
        if (process.env.SALARIA_SAMPLE) {
          await p.locator('input[type="file"]').setInputFiles(process.env.SALARIA_SAMPLE);
          await visible(p, "Проверено листков — 1");
          const row = p.locator("summary").filter({ hasText: "(90001)" });
          await row.click();
          const preview = await content(p);
          for (const value of ["90 000,80", "11 700,00", "78 300,80", "53 300,40", "540 000,80", "22,00 дн."]) {
            assert.ok(preview.includes(value), "Missing control value " + value);
          }
          assert.match(await row.innerText(), /Новый листок|Повтор пропущен/);
        }
      }
      if (login === "monitor") {
        await visible(p, "Найдено несколько профилей");
        await visible(p, "Сотрудник или назначение не найдены");
        if (transitions) {
          for (const reason of [
            "Неверный расчётный период",
            "PDF не соответствует версии листка",
            "Указанный PDF недоступен",
            "Неверный формат документа",
          ]) {
            assert.equal(await p.getByText(reason, { exact: true }).count(), 1);
          }
        }
        assert.ok(!(await content(p)).match(/Орлов|₽|Аудит доступа|Б-1126|Скачать PDF/));
        await layouts(p, login);
      }
      if (login === "audit") {
        await visible(p, "Скачивание PDF");
        assert.ok(!(await content(p)).match(/₽|Контроль обмена|Скачать PDF/));
        await layouts(p, login);
      }
      if (login === "admin") {
        await p
          .getByText(/404|страниц.*не найден/i)
          .first()
          .waitFor();
        assert.equal(await p.locator('section[aria-label="Расчётные листки"]').count(), 0);
      }
      assert.deepEqual(errors, []);
      console.log(login + " OK");
      await p.close();
    }
  } finally {
    await browser.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
