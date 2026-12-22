import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { createServer } from "vite";
import type { Notice } from "@fesmu/contract/notification/service/center.service_pb";
import type * as NoticeUI from "../src/widgets/notifications/notice.ui.tsx";
import type * as PreferencesUI from "../src/widgets/notifications/preferences.ui.tsx";
import { actionPath, inboxQuery, noticeId, noticeState } from "../src/widgets/notifications/notifications.utils.ts";

const notice = {
  source: "portal", id: 17n, createdAt: 1n, readAt: 2n, acknowledgedAt: 0n, resolvedAt: 0n,
  content: { title: "Заголовок <текст>", body: "Завтра в 10:00 <аудитория 115>", category: "announcements", important: true, requireAck: true,
    dueAt: 3n, expiresAt: 4n },
} as Notice;

test("прочтение не заменяет ознакомление, возврат к непрочитанным не отменяет его", () => {
  assert.equal(noticeState(notice, 2000).pending, true);
  assert.equal(noticeState({ ...notice, readAt: 0n, acknowledgedAt: 2n }, 2000).pending, false);
  assert.equal(noticeState(notice, 3000).overdue, true);
  assert.equal(noticeState(notice, 3999).pending, true);
  assert.equal(noticeState(notice, 4000).pending, false);
  assert.equal(noticeState({ ...notice, resolvedAt: 2n }, 2000).pending, false);
});

test("ссылки сохраняют 64-битные идентификаторы и различают фильтры прочтения и ознакомления", () => {
  const maxId = 9223372036854775807n;
  assert.equal(noticeId(String(maxId)), maxId);
  for (const raw of ["", "1.5", "-3", "0e1", String(maxId + 1n)]) assert.equal(noticeId(raw), 0n);
  const query = inboxQuery(new URLSearchParams("before=" + maxId + "&filter=pending&source=portal&category=announcements"));
  assert.deepEqual(query, {
    beforeId: maxId, limit: 20, pendingAckOnly: true, unreadOnly: false, source: "portal", category: "announcements",
  });
});

test("действия ведут только внутрь личного кабинета", () => {
  for (const path of ["/lk", "/lk/my/certificate?id=32", "/cabinet", "/lk/notifications?id=99#test"]) {
    assert.equal(actionPath(path), path);
  }
  for (const path of ["https://example.test", "//example.test", "javascript:void(0)", "/lk/../", "/lk/%2e%2e/site",
    "/lk//external", "/lk/\\outside", "/lk/%252F", "/lk/%00", "/lk/%", "/public", "/cabinet/other"]) {
    assert.equal(actionPath(path), "");
  }
});

test("уведомление открывается с текущими фильтрами, категории писем выключены по умолчанию", async (t) => {
  const vite = await createServer({
    root: fileURLToPath(new URL("../", import.meta.url)),
    optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, ws: false },
  });
  t.after(() => vite.close());
  const { NoticeLink } = await vite.ssrLoadModule("/src/widgets/notifications/notice.ui.tsx") as typeof NoticeUI;
  const { PreferencesForm } = await vite.ssrLoadModule("/src/widgets/notifications/preferences.ui.tsx") as typeof PreferencesUI;
  const params = new URLSearchParams("filter=pending&before=111");
  const html = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(NoticeLink, { notice, params, now: 2100 })));
  assert.match(html, /href="\/lk\/notifications\?filter=pending&amp;before=111&amp;id=17"/);
  assert.match(html, /Требует ознакомления/);
  assert.match(html, /Заголовок &lt;текст&gt;/);
  assert.match(html, /Завтра в 10:00 &lt;аудитория 115&gt;/);
  assert.ok(!params.has("id"));

  const settings = renderToStaticMarkup(createElement(PreferencesForm, {
    data: { $typeName: "contract.notification.service.Preferences", emailCategories: [], availableCategories: ["announcements", "constructor"], sources: [] },
    stale: false, retry: () => undefined, onSave: () => undefined,
  }));
  assert.equal(settings.match(/aria-checked="false"/g)?.length, 2);
  assert.equal(settings.match(/aria-checked="true"/g)?.length, 3);
  assert.match(settings, /На портале/);
  assert.match(settings, /Электронная почта/);
  assert.match(settings, /Отмечать прочитанным при открытии/);

  const { NotificationCenter } = await vite.ssrLoadModule("/src/widgets/notifications/notifications.ui.tsx");
  const center = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(NotificationCenter)));
  assert.match(center, /aria-label="Настройки уведомлений"/);
  assert.match(center, /href="\/lk\/notifications\?settings=1"/);
  assert.doesNotMatch(center, /Входящие|Рассылки|Настройки почты/);
});

test("в колокольчике видны заголовок, текст и только иконка для запроса ознакомления", async (t) => {
  const vite = await createServer({
    root: fileURLToPath(new URL("../", import.meta.url)),
    optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, ws: false, watch: null },
  });
  t.after(() => vite.close());
  const { NoticeLink } = await vite.ssrLoadModule("/src/widgets/notifications/notice.ui.tsx") as typeof NoticeUI;
  const render = (now: number, acknowledgedAt = 0n) => renderToStaticMarkup(createElement(
    MemoryRouter, null, createElement(NoticeLink, { compact: true, now, notice: { ...notice, readAt: 0n, acknowledgedAt } }),
  ));
  const html = render(2100);
  assert.match(html, /aria-label="Требует ознакомления"/);
  assert.doesNotMatch(html, /<time|Портал|Объявления|Новое|Срок прошёл/);
  assert.equal(html.replace(/<[^>]+>/g, "").trim(), "Заголовок &lt;текст&gt;Завтра в 10:00 &lt;аудитория 115&gt;");
  assert.doesNotMatch(render(4100), /Требует ознакомления|Срок действия истёк/);
  assert.doesNotMatch(render(2100, 2n), /Требует ознакомления|Ознакомление подтверждено/);
});

test("смена учётной записи в другой вкладке сбрасывает предыдущую сессию", async (t) => {
  const vite = await createServer({
    root: fileURLToPath(new URL("../", import.meta.url)),
    optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, ws: false, watch: null },
  });
  t.after(() => vite.close());
  const { Code, ConnectError } = await import("@connectrpc/connect");
  const { useUserProvider } = await vite.ssrLoadModule("/src/features/provider/user.provider.ts");
  const { connectTransport } = await vite.ssrLoadModule("/src/shared/config/api.ts");
  const { inbox } = await vite.ssrLoadModule("/src/widgets/notifications/notifications.api.ts");
  const { campaigns } = await vite.ssrLoadModule("/src/widgets/notifications/admin/admin.api.ts");
  const sessions: boolean[] = [];
  useUserProvider.setState({ user: { uuid: "student" }, load: (force: boolean) => {
    sessions.push(force);
    useUserProvider.setState({ status: "loading" });
  } });
  t.mock.method(connectTransport, "unary", async (_method, _signal, _timeout, headers: Headers) => {
    assert.equal(headers.get("X-Notification-Account"), "student");
    throw new ConnectError("Аккаунт изменился", Code.FailedPrecondition);
  });
  await assert.rejects(inbox.unreadCount({}), /Аккаунт изменился/);
  await assert.rejects(campaigns.getAccess({}), /Аккаунт изменился/);
  assert.deepEqual(sessions, [true]);
});

test("уведомления повторно проверяют профиль только после подтверждённого выхода", async (t) => {
  const vite = await createServer({
    root: fileURLToPath(new URL("../", import.meta.url)),
    optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, ws: false, watch: null },
  });
  t.after(() => vite.close());
  const { Code, ConnectError } = await import("@connectrpc/connect");
  const { useUserProvider } = await vite.ssrLoadModule("/src/features/provider/user.provider.ts");
  const { connectTransport } = await vite.ssrLoadModule("/src/shared/config/api.ts");
  const { inbox } = await vite.ssrLoadModule("/src/widgets/notifications/notifications.api.ts");
  const reload = t.mock.fn();
  useUserProvider.setState({ status: "ready", user: { uuid: "student" }, load: reload });
  t.mock.method(connectTransport, "unary", async () => {
    throw new ConnectError("unauthenticated", Code.Unauthenticated);
  });
  let status = 200;
  t.mock.method(globalThis, "fetch", async () => new Response("{}", { status }));
  await assert.rejects(inbox.unreadCount({}), /unauthenticated/);
  assert.equal(reload.mock.callCount(), 0);
  status = 401;
  await assert.rejects(inbox.unreadCount({}), /unauthenticated/);
  assert.equal(reload.mock.callCount(), 1);
});
