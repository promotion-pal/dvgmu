// Local Vite preview with simulated user sessions and Connect responses.
// No access to anyone's real inbox is needed.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const origin = "http://127.0.0.1:" + (Number(process.env.PORT) || 4173);
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  try {
    for (const width of [1280, 360, 320]) {
      const p = await b.newPage({
        viewport: { width, height: 820 },
        colorScheme: width === 360 ? "dark" : "light",
      });
      p.setDefaultTimeout(5000);
      const errors = [];
      p.on("pageerror", (err) => errors.push(err.message));
      let moderator = false;
      let account = "11111111-1111-4111-8111-111111111111";
      let items = Array.from({ length: 105 }, (_, i) => ({
        id: String(105 - i),
        kind: i === 1 ? 6 : 1,
        period: i === 1 ? "2026-12-24" : "",
        text:
          i === 0
            ? "Справка готова к выдаче"
            : i === 1
              ? "Изменение расписания. " + "занятие по анатомии ".repeat(9)
              : "Напоминаем, что справку можно забрать",
        targetId: String(i + 1),
        occurredAt: "2026-12-24T11:00:00Z",
      }));
      const archived = (x) => x.archiveAt && Date.parse(x.archiveAt) <= Date.now();
      const count = () => items.filter((x) => !archived(x) && !x.readAt).length;
      const nextArchive = () => items.filter((x) => !archived(x) && x.archiveAt)
        .map((x) => x.archiveAt).sort()[0];
      items.push({
        id: "999", kind: 6, text: "Прошедшее занятие", period: "2026-12-01",
        targetId: "past", archiveAt: "2026-12-01T04:30:00Z",
      });
      let reads = 0,
        mode = "ok";
      await p.route("**/contract.**", async (r) => {
        const req = r.request(),
          method = req.url().split("/").pop();
        let body = {};
        try {
          body = req.postDataJSON() || {};
        } catch {}
        let data = {};
        if (method === "UserMe")
          data = {
            user: { uuid: account, mdmId: "1", roles: [3, 2], permissions: moderator ? ["halls.post"] : [] },
            firstName: "Анна",
            lastName: "Тестова",
          };
        if (method === "HallFetch") data = { list: [{ id: "1", name: "Аудитория 1", tone: "sky" }] };
        if (method === "HallBookingMineFetch" || method === "HallBookingFetch") {
          data = { list: [{
            id: "42", hallId: "1", title: "Тестовое мероприятие", date: "2099-12-26",
            timeStart: "11:00", timeEnd: "12:00", status: moderator ? 1 : 3,
            reviewComment: moderator ? "" : "Помещение занято",
          }] };
        }
        if (method === "UnreadFetch") data = { unread: String(count()), nextArchiveAt: nextArchive() };
        if (method === "InboxFetch") {
          if (mode === "error")
            return r.fulfill({ status: 503, json: { code: "unavailable", message: "test" } });
          const rows = items.filter(
            (x) => !!body.archived === !!archived(x) &&
              (!body.unreadOnly || !x.readAt) && (!body.beforeId || +x.id < +body.beforeId),
          );
          const page = rows.slice(0, body.limit);
          data = {
            items: page,
            throughId: items.find((x) => !archived(x) && !x.readAt)?.id || "0",
            nextArchiveAt: nextArchive(),
            unread: String(count()),
            nextBeforeId: rows.length > page.length ? page.at(-1).id : "0",
          };
        }
        if (method === "MarkRead" || method === "MarkAllRead") {
          reads++;
          if (method === "MarkAllRead")
            items.unshift({
              id: "106",
              kind: 1,
              text: "Новое сообщение",
              targetId: "111",
              occurredAt: "2026-12-24T10:00:00Z",
            });
          items.forEach((item) => {
            if (item.id === body.id || +item.id <= +body.throughId) item.readAt = "2026-12-24T12:00:00Z";
          });
          data = { unread: String(count()) };
        }
        await r.fulfill({ json: data });
      });
      await p.goto(origin + "/lk/notifications");
      const bell = p.getByRole("button", { name: /Уведомления, непрочитанных/ });
      await bell.waitFor().catch(async (e) => {
        console.log((await p.locator("body").innerText()).slice(0, 450), errors);
        throw e;
      });
      assert.equal(await bell.innerText(), "99+");
      await bell.focus();
      await p.keyboard.press("Enter");
      const panel = p.getByRole("dialog");
      await panel.getByText("Справка готова к выдаче", { exact: true }).waitFor();
      await panel.evaluate((el) => Promise.all(el.getAnimations().map((anim) => anim.finished)));
      assert.equal(await panel.locator("li").count(), 5);
      assert.equal(reads, 0);
      const box = await panel.boundingBox();
      assert(box.x >= 0 && box.x + box.width <= width + 1);
      const region = panel.getByRole("region", { name: "Последние уведомления" });
      const feed = await region.boundingBox();
      const footer = await panel.getByRole("link", { name: "Все уведомления" }).boundingBox();
      assert(feed.y + feed.height <= footer.y && footer.y + footer.height <= box.y + box.height + 1);
      await region.locator("li").last().scrollIntoViewIfNeeded();
      const last = await region.locator("li").last().boundingBox();
      assert(last.y + last.height <= footer.y + 1);
      await p.keyboard.press("Escape");
      await panel.waitFor({ state: "hidden" });
      assert(await bell.evaluate((el) => document.activeElement === el));
      await p.getByRole("button", { name: "Показать ещё" }).click();
      await p.waitForFunction(() => document.querySelectorAll("main li").length === 50);
      await p.getByRole("button", { name: "Непрочитанные", exact: true }).click();
      await p
        .getByRole("button", { name: /Отметить прочитанным/ })
        .first()
        .click();
      await p.waitForFunction(() => document.querySelector('button[aria-label*="непрочитанных 104"]'));
      await p.getByRole("button", { name: "Прочитать все" }).click();
      await p.getByText("Новое сообщение", { exact: true }).waitFor();
      assert.equal(count(), 1);
      assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await p.reload();
      await bell.waitFor();
      assert.equal(await bell.innerText(), "1");
      mode = "error";
      await bell.click();
      await panel.getByText("Сервис недоступен").waitFor();
      mode = "ok";
      await panel.getByRole("button", { name: /Повторить подключение/ }).click();
      await panel.getByText("Новое сообщение", { exact: true }).click();
      await p.waitForURL(/\/lk\/(tasks\/my\?certificate=111|my\/certificate)$/);
      assert.equal(count(), 0);
      await bell.click();
      await panel.getByText("Все уведомления").click();
      await p.waitForURL("**/lk/notifications");
      await p.getByRole("button", { name: "Непрочитанные", exact: true }).click();
      await p.getByText("Все уведомления прочитаны").waitFor();
      await p.getByRole("button", { name: "Архив", exact: true }).click();
      await p.getByText("Прошедшее занятие").waitFor();
      await p.getByText(/В архиве с/).waitFor();
      assert.equal(await p.getByRole("button", { name: "Прочитать все" }).count(), 0);
      assert.equal(await p.getByRole("button", { name: /Отметить прочитанным/ }).count(), 0);
      await p.getByRole("button", { name: "Актуальные", exact: true }).click();
      await p.getByText(/^Изменение расписания/).click();
      await p.waitForURL(
        (u) =>
          u.pathname === "/lk/schedula" &&
          u.searchParams.get("day") === "2026-12-24" &&
          u.hash === "#event=2",
      );
      account = "22222222-2222-4222-8222-222222222222";
      // Expiration of a read notification must refresh the visible feed
      // even though the number of unread messages remains zero.
      items = [{
        id: "200", kind: 6, text: "Последняя пара", targetId: "now",
        readAt: new Date().toISOString(), archiveAt: new Date(Date.now() + 1800).toISOString(),
      }];
      await p.goto(origin + "/lk/notifications");
      await p.getByText("Последняя пара", { exact: true }).waitFor();
      await p.getByText("Уведомлений пока нет").waitFor();
      assert.equal(await bell.innerText(), "");
      await p.getByRole("button", { name: "Архив", exact: true }).click();
      await p.getByText("Последняя пара", { exact: true }).waitFor();
      if (process.env.CHECK_TASKS === "1") {
        const uuid = "33333333-3333-4333-8333-333333333333";
        await p.route("**/tasks.service.**", async (r) => {
          const method = r.request().url().split("/").pop();
          let data = {};
          if (method === "GetMyTask") data = { task: { uuid, number: "REQ-1", title: "Тестовая заявка" } };
          if (method === "GetTaskResultReview") data = { result: "Готово", dueAt: "2099-12-26T10:00:00Z", canDecide: true };
          await r.fulfill({ json: data });
        });
        items = [{ id: "250", kind: 5, text: "№ REQ-1 · Результат готов", targetId: uuid, occurredAt: new Date().toISOString() }];
        await p.goto(origin + "/lk/notifications");
        await p.getByText("№ REQ-1 · Результат готов", { exact: true }).click();
        await p.waitForURL(origin + "/lk/tasks/my/" + uuid);
        await p.getByRole("button", { name: "Проблема не решена" }).click();
        await p.getByRole("button", { name: "Вернуть в работу" }).waitFor();
      }
      const openHall = async (kind, text, path) => {
        items = [{ id: "300", kind, text, targetId: "42", occurredAt: new Date().toISOString() }];
        await p.goto(origin + "/lk/notifications");
        await p.getByText(text, { exact: true }).click();
        await p.waitForURL(origin + path + "?booking=42");
        await p.getByText("Тестовое мероприятие", { exact: true }).waitFor();
      };
      await openHall(17, "Заявка на бронирование помещения отклонена", "/lk/my/hall-bookings");
      await p.getByText(/Помещение занято/).waitFor();
      await p.goto(origin + "/lk/my/hall-bookings?booking=99");
      await p.getByText("Заявка недоступна.").waitFor();
      moderator = true;
      await openHall(15, "Новая заявка на бронирование помещения", "/lk/study/schedule-hall");
      await p.getByRole("button", { name: "Одобрить" }).waitFor();
      await p.goto(origin + "/schedula");
      assert.equal(await p.getByRole("button", { name: /^Уведомления/ }).count(), 0);
      assert.deepEqual(errors, []);
      console.log(width, "ok");
      await p.close();
    }
  } finally {
    await b.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
