// Use a disposable local stack. The access screen temporarily grants test permissions.
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const fixtures = require("./users.json");

const origin = new URL(process.env.SALARIA_WEB_URL ?? "http://127.0.0.1:19300");
assert.equal(origin.origin, `http://127.0.0.1:${origin.port}`, "the check requires the local fixture stack");
const api = new URL(process.env.SALARIA_API_URL ?? "http://127.0.0.1:19200");
assert.equal(api.origin, `http://127.0.0.1:${api.port}`);
const analytics = "/lk/my/payroll-analytics";
const permissions = "/lk/admin/payroll-access";
const nursing = "Кафедра сестринского дела";
const it = "Отдел ИТ-сопровождения";
const button = (page, name) => page.getByRole("button", { name, exact: true });
const scope = (page) => page.locator("#payroll-scope");
const text = (page, value) => page.getByText(value, { exact: true }).first().waitFor();
const url = (path) => new URL(path, origin).href;

async function submitLogin(page, username, path) {
  await page.locator("#username").fill(username);
  await page.locator("#password").fill(fixtures.find((fixture) => fixture.login === username).password);
  await page.locator("button[type=submit]").click();
  await page.waitForURL(url(path));
}

async function login(browser, username, path, width = 1440) {
  const page = await browser.newPage({ viewport: { width, height: 930 } });
  page.setDefaultTimeout(15000);
  await page.goto(url(path));
  await button(page, "Войти").first().click();
  await submitLogin(page, username, path);
  return page;
}

async function rpc(page, method, body = {}) {
  const endpoint = new URL(`/contract.fesmu.salaria.v1.SalariaService/${method}`, api).href;
  return page.evaluate(async ({ endpoint, body }) => {
    const response = await fetch(endpoint, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", "Connect-Protocol-Version": "1" },
      body: JSON.stringify(body),
    });
    return { status: response.status, cache: response.headers.get("cache-control"), data: await response.json() };
  }, { endpoint, body });
}

async function waitScope(page, title) {
  await page.getByRole("heading", { name: title, exact: true }).first().waitFor();
  assert.equal(await scope(page).innerText(), title);
}

async function month(page, current, next) {
  await button(page, current).press("Enter");
  await button(page.getByRole("dialog"), next).click();
  await button(page, next).waitFor();
}

const approverLogin = process.env.SALARIA_APPROVER_LOGIN;
const pendingOnly = process.env.SALARIA_PENDING_ONLY === "1";
assert.ok(pendingOnly || (approverLogin && approverLogin !== "payroll-manager"),
  "Set SALARIA_APPROVER_LOGIN to a second authorized fixture login, or SALARIA_PENDING_ONLY=1 for the one-manager fixture");

async function grant(manager, user, approver, university = false) {
  await button(manager, "Личное исключение").click();
  const dialog = manager.getByRole("dialog");
  await dialog.getByRole("radio", { name: user, exact: true }).check();
  const control = university
    ? dialog.getByRole("checkbox", { name: "Сводка университета", exact: true })
    : dialog.getByRole("group", { name: nursing, exact: true }).getByRole("checkbox", { name: "Персональная детализация" });
  assert.equal(await control.isChecked(), false);
  await control.check();
  const reason = "Проверка интерфейса " + Date.now();
  await dialog.getByLabel("Основание").fill(reason);
  await button(dialog, "Отправить на согласование").click();
  await text(manager, "Заявка отправлена. До подтверждения доступ не расширен.");
  const proposal = manager.getByRole("article").filter({ hasText: reason });
  assert.equal(await button(proposal, "Подтвердить").isDisabled(), true);
  if (!approver) return async () => {
    await button(proposal, "Отклонить").click();
    await text(manager, "Изменения применены.");
  };
  await approver.reload();
  await approver.getByRole("button", { name: /^На согласовании/ }).click();
  await button(approver.getByRole("article").filter({ hasText: reason }), "Подтвердить").click();
  await text(approver, "Изменения применены.");
  return async () => {
    await manager.reload();
    await button(manager.getByRole("article").filter({ hasText: reason }), "Отозвать").click();
    await dialog.getByLabel("Основание").fill("Окончание проверки интерфейса");
    await button(dialog, "Отозвать сейчас").click();
    await text(manager, "Изменения применены.");
  };
}

async function run(browser) {
  const head = await login(browser, "head", analytics, 390);
  await waitScope(head, nursing);
  await text(head, "507\u00a0350,00\u00a0₽");
  assert.equal(await head.getByText(/Соколова|Орлов|Отдел ИТ-сопровождения/).count(), 0);
  const request = { period: "2026-11", unitId: "nursing" };
  const summary = await rpc(head, "PayrollAnalyticsFetch", request);
  assert.equal(summary.status, 200);
  assert.equal(summary.cache, "private, no-store");
  assert.equal(summary.data.series[10].add, "50735000");
  assert.equal(summary.data.documents, undefined);
  for (const body of [{ ...request, unitId: "it" }, { period: request.period }, { ...request, roster: true }]) {
    assert.equal((await rpc(head, "PayrollAnalyticsFetch", body)).data.code, "permission_denied");
  }
  await head.goto(url(analytics + "?unit=it&period=2026-11"));
  await text(head, "Сводка недоступна");
  assert.equal(await scope(head).count(), 0);
  const headIt = await login(browser, "head-it", analytics);
  await waitScope(headIt, it);
  await headIt.getByRole("link", { name: "Расчётные листки", exact: true }).waitFor();
  assert.equal((await rpc(headIt, "PayrollAnalyticsFetch", request)).data.code, "permission_denied");
  await headIt.close();
  console.log("head and head-it / department scope, direct URL and RPC");

  const rector = await login(browser, "rector", analytics);
  await waitScope(rector, "Весь университет");
  assert.equal(await rector.getByText("Локальный стенд", { exact: true }).count(), 0);
  assert.equal(await rector.getByRole("link", { name: "Расчётные листки", exact: true }).count(), 0);
  for (const value of ["1\u00a0068\u00a0450,55\u00a0₽", "16 чел."]) await text(rector, value);
  const annual = await rpc(rector, "PayrollAnalyticsFetch", { period: request.period });
  assert.equal(annual.status, 200);
  assert.deepEqual(annual.data.series.slice(0, 11).map(({ add, partialAdd }) => [Number(add), Boolean(partialAdd)]), [
    97740000, 99740000, 101190000, 103330000, 105265000, 101500000,
    97470000, 98820000, 101510000, 103230000, 106845055,
  ].map((total) => [total, false]));
  assert.equal(await rector.getByText(/Соколова|Орлов/).count(), 0);
  await month(rector, "Ноябрь 2026", "Январь 2026");
  await text(rector, "Январь – декабрь 2026");
  await rector.setViewportSize({ width: 320, height: 900 });
  const months = rector.getByRole("group", { name: "Начисления по месяцам" });
  await months.getByRole("button", { name: "Декабрь 2026, Нет данных" }).waitFor();
  const sizes = await months.getByRole("button").evaluateAll((buttons) =>
    buttons.map((button) => [button.getBoundingClientRect().width, button.getBoundingClientRect().height]));
  assert.equal(sizes.length, 12);
  assert.ok(sizes.every(([width, height]) => width >= 24 && height >= 24));
  await months.getByRole("button", { name: /^Октябрь 2026,/ }).press("Enter");
  await button(rector, "Октябрь 2026").waitFor();
  await button(rector, "Все суммы по месяцам").click();
  const table = rector.getByRole("dialog").getByRole("table");
  assert.equal(await table.locator("tbody tr").count(), 12);
  assert.match(await table.getByRole("row", { name: /Февраль 2026/ }).innerText(), /997\s400,00/);
  assert.match(await table.getByRole("row", { name: /Май 2026/ }).innerText(), /1\s052\s650,00/);
  assert.match(await table.getByRole("row", { name: /Декабрь 2026/ }).innerText(), /Ожидаются листки/);
  await rector.keyboard.press("Escape");
  await rector.setViewportSize({ width: 1440, height: 930 });
  await month(rector, "Октябрь 2026", "Весь 2026 год");
  await text(rector, "11\u00a0166\u00a0400,55\u00a0₽");
  await text(rector, "16 чел.");
  await text(rector, "697\u00a0900,03\u00a0₽");
  assert.equal(await rector.getByRole("group", { name: "Начисления по месяцам" }).getByRole("button", { pressed: true }).count(), 11);
  await month(rector, "Весь 2026 год", "Ноябрь 2026");

  for (const user of ["staff", "monitor", "audit", "admin"]) {
    const page = await login(browser, user, analytics);
    assert.equal((await rpc(page, "PayrollAnalyticsFetch", request)).data.code, "permission_denied");
    assert.equal((await rpc(page, "PayrollPermissionsFetch")).data.code, "permission_denied");
    await page.close();
  }
  const manager = await login(browser, "payroll-manager", permissions);
  assert.equal((await rpc(manager, "PayrollAnalyticsFetch", request)).data.code, "permission_denied");
  assert.equal((await rpc(manager, "Audit")).data.code, "permission_denied");
  const protectedDirectory = await rpc(manager, "ProtectedAccessFetch", { scope: "analytics" });
  assert.equal(protectedDirectory.status, 200);
  assert.equal(protectedDirectory.cache, "private, no-store");
  assert.equal((await rpc(manager, "ProtectedAccessFetch", { scope: "audit" })).data.code, "permission_denied");
  if (pendingOnly) {
    const cancel = await grant(manager, "Лебедева Вера");
    try {
      assert.equal((await rpc(head, "PayrollAnalyticsFetch", { ...request, roster: true })).data.code, "permission_denied");
    } finally {
      await cancel();
    }
    console.log("one-manager fixture / unconfirmed grants remain inactive; full check requires SALARIA_APPROVER_LOGIN");
    return;
  }
  const approver = await login(browser, approverLogin, permissions);
  const revokeRector = await grant(manager, "Громов Алексей", approver);
  try {
    await rector.goto(url(analytics + "?period=2026-11"));
    await waitScope(rector, "Весь университет");
    await rector.getByRole("button", { name: new RegExp(nursing) }).first().click();
    await waitScope(rector, nursing);
    await rector.getByRole("button", { name: /Соколова Анна/ }).click();
    await waitScope(rector, "Соколова Анна");
    await text(rector, "Листок № А-1126 · версия 1");
    await button(rector, "Ноябрь 2026").waitFor();
    const savedCard = new URL(rector.url());
    assert.equal(savedCard.searchParams.get("period"), request.period);
    assert.equal(savedCard.searchParams.get("unit"), request.unitId);

    await button(rector, "Выйти").click();
    await submitLogin(rector, "head-it", "/");
    await rector.goto(url(analytics));
    await waitScope(rector, it);
    await rector.goto(savedCard.href);
    await text(rector, "Сводка недоступна");
    assert.equal(await rector.getByText(/Соколова Анна|А-1126/).count(), 0);
    const otherScope = await rpc(rector, "PayrollAnalyticsFetch", { ...request, person: savedCard.searchParams.get("person") });
    assert.equal(otherScope.data.code, "permission_denied");
    console.log("rector / waiting table, scoped detail, preserved period and account switch in the same tab");
  } finally {
    await revokeRector();
    await rector.close();
  }

  const revokeStaff = await grant(manager, "Соколова Анна", approver, true);
  try {
    const staff = await login(browser, "staff", analytics);
    try {
      await waitScope(staff, "Весь университет");
      await staff.getByRole("link", { name: "Расчётные листки", exact: true }).click();
      await staff.waitForURL(url("/lk/my/payslips"));
      await staff.locator("article").nth(1).waitFor();
    } finally {
      await staff.close();
    }
  } finally {
    await revokeStaff();
  }

  const revokeHead = await grant(manager, "Лебедева Вера", approver);
  let revoked = false;
  try {
    await head.goto(url(analytics));
    await head.getByRole("searchbox", { name: "Поиск по ФИО или должности" }).fill("соколова");
    await head.getByRole("button", { name: /Соколова Анна/ }).click();
    await waitScope(head, "Соколова Анна");
    await text(head, "Листок № А-1126 · версия 1");
    assert.equal(await head.getByText(/Б-1126|Скачать PDF/).count(), 0);
    const card = new URL(head.url());
    await head.evaluate(() => document.documentElement.classList.add("dark"));
    await month(head, "Ноябрь 2026", "Декабрь 2026");
    await waitScope(head, nursing);
    await text(head, "За выбранный месяц у сотрудника нет доступного листка.");
    await head.waitForFunction(() => document.activeElement?.id === "payroll-scope" && document.documentElement.classList.contains("dark"));
    await head.goBack();
    await waitScope(head, "Соколова Анна");
    await head.goForward();
    await waitScope(head, nursing);
    await head.waitForFunction(() => document.documentElement.classList.contains("dark"));
    await revokeHead();
    revoked = true;
    assert.equal((await rpc(head, "PayrollAnalyticsFetch", { ...request, person: card.searchParams.get("person") })).data.code, "permission_denied");
    await head.goBack();
    await text(head, "Сводка недоступна");
    assert.equal(await head.getByText("Листок № А-1126 · версия 1").count(), 0);
    const audit = await login(browser, "audit", "/lk/my/payslips");
    const log = await rpc(audit, "Audit");
    assert.ok(log.data.entries.some((row) => row.action === "payroll_roster" && row.id === "А-1126" && row.version === 1));
    assert.ok(log.data.entries.some((row) => row.action === "payroll_person" && row.period === "2026-11" && row.unit === nursing));
    console.log("access manager, staff, monitor, auditor and admin / permission, detail, theme, focus and audit");
  } finally {
    if (!revoked) await revokeHead();
  }
}

async function main() {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    await run(browser);
  } finally {
    await browser.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
