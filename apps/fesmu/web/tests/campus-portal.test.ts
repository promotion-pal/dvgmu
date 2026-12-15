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

test("old Campus links preserve query, anchor, session and the public exam URL", async () => {
  const { legacyCampusLocation } = await vite.ssrLoadModule("/src/shared/config/path.ts");
  for (const [from, to] of [
    ["/exam-test", "/lk/testing/exam"],
    ["/education/testing/", "/lk/testing"],
    ["/education/testing/sessions/41", "/lk/testing/session/41"],
    ["/education", "/lk/deanery/grades"],
    ["/dean/reports/education", "/lk/deanery/grades"],
    ["/dean/certificates", "/lk/admin/certificates"],
    ["/dean/students", "/lk/deanery/students"],
    ["/my-document-requests", "/lk/my/certificate"],
    ["/dormitory", "/lk/dormitory"],
    ["/tasks", "/lk/tasks/my"],
    ["/documents", "/docs"],
  ]) {
    assert.deepEqual(legacyCampusLocation(from, "?category=gia", "#question", true),
      { pathname: to, search: "?category=gia", hash: "#question" }, from);
  }
  assert.equal(legacyCampusLocation("/education/exam-test", "?from=2026", "", true).search, "?from=2026&category=exam");
  assert.equal(legacyCampusLocation("/tasks", "", "", false).pathname, "/lk");
  assert.equal(legacyCampusLocation("/support", "", "", false).search, "?doc=staff-sso-problems");
  for (const path of ["/exam-testing", "/education/testing/sessions/0", "/schedule", "/analytics"]) {
    assert.equal(legacyCampusLocation(path, "", "", true), undefined);
  }
});

test("campus entry points require authentication", async () => {
  const { default: App } = await vite.ssrLoadModule("/src/App.tsx");
  const { useUserProvider } = await vite.ssrLoadModule("/src/features/provider/user.provider.ts");
  const state = useUserProvider.getInitialState();
  const status = state.status;
  try {
    state.status = "signedOut";
    for (const path of ["/lk/testing/exam", "/lk/testing", "/lk/testing/session/41", "/lk/dormitory", "/lk/clinic/content"]) {
      const html = renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: [path] }, createElement(App)));
      assert.match(html, /Авторизуйтесь/, path);
    }
  } finally {
    state.status = status;
  }
});

test("a student who also manages tests sees only one active testing link", async (t) => {
  const { AppSidebar } = await vite.ssrLoadModule("/src/widgets/layout/sidebar/app-sidebar.tsx");
  const { SidebarProvider } = await vite.ssrLoadModule("/src/shared/ui/sidebar.tsx");
  const { useUserProvider } = await vite.ssrLoadModule("/src/features/provider/user.provider.ts");
  const { ACCESS } = await vite.ssrLoadModule("/src/shared/config/access.ts");
  const { visibleGroups } = await vite.ssrLoadModule("/src/widgets/layout/sidebar/nav.ts");
  const state = useUserProvider.getInitialState();
  t.mock.method(state, "hasPermission", (...codes: string[]) => codes.includes("test.manage"));
  t.mock.method(state, "hasRole", (...roles: number[]) => roles.includes(ACCESS.STUDENT[0]));
  const admin = visibleGroups(() => true, () => true, ACCESS.ADMIN);
  assert.ok(!admin.flatMap((group: { items: { url: string }[] }) => group.items).some((item: { url: string }) => item.url === "/lk/testing/exam"));
  for (const [path, url] of [
    ["/lk/testing/exam", "/lk/testing/exam"],
    ["/lk/testing/exam/", "/lk/testing/exam"],
    ["/lk/testing", "/lk/testing"],
    ["/lk/testing/session/41?tab=results", "/lk/testing"],
  ]) {
    const html = renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: [path] },
      createElement(SidebarProvider, null, createElement(AppSidebar))));
    const active = [...html.matchAll(/<a\b[^>]*>/g)].filter(([tag]) => tag.includes('data-active="true"'));
    assert.equal(active.length, 1, path);
    assert.ok(active[0][0].includes('href="' + url + '"'), path);
  }
});

test("the dashboard excludes disabled questionnaire categories", async () => {
  const { AnalyticsPage } = await vite.ssrLoadModule("/src/features/campus/page/analytics.page.tsx");
  const html = renderToStaticMarkup(createElement(AnalyticsPage));
  assert.match(html, /Санузлы/);
  assert.doesNotMatch(html, /Техническое снабжение|Снабжение/);
});

test("duty selection skips occupied dates and stops if the whole month is taken", async () => {
  const { availableDutyDate } = await vite.ssrLoadModule("/src/features/campus/widgets/dormitory/dormitory.utils.ts");
  const range = { min: "2026-02-27", max: "2026-02-28" };
  assert.equal(availableDutyDate(range.min, range, [range.min]), range.max);
  assert.equal(availableDutyDate(range.max, range, [range.max]), range.min);
  assert.equal(availableDutyDate(range.max, range, [range.min, range.max]), "");
  assert.equal(availableDutyDate("2026-01-31", range, []), range.min);
});

test("past duty addresses expire at Vladivostok midnight and former residents cannot be assigned", async () => {
  const { historicalDuty, activeResidentStudent } = await vite.ssrLoadModule("/src/features/campus/widgets/dormitory/dormitory.utils.ts");
  const now = new Date("2026-12-31T14:00:00Z");
  assert.equal(historicalDuty("2026-12-31", now), true);
  assert.equal(historicalDuty("2027-01-01", now), false);
  assert.equal(historicalDuty("2027-01-02", now), false);
  assert.equal(activeResidentStudent(1), true);
  assert.equal(activeResidentStudent(4), true);
  assert.equal(activeResidentStudent(2), false);
  assert.equal(activeResidentStudent(5), false);
});

test("floor printing works without a popup and removes the iframe after printing", async () => {
  const { printDutyFloor } = await vite.ssrLoadModule("/src/features/campus/widgets/dormitory/dormitory.print.ts");
  let printed = false;
  let removed = false;
  const target = new EventTarget();
  const frame = {
    contentWindow: Object.assign(target, { print: () => { printed = true; } }),
    srcdoc: "",
    onload: () => {},
    remove: () => { removed = true; },
  };
  Object.defineProperty(globalThis, "document", { configurable: true, value: {
    createElement(tag: string) { assert.equal(tag, "iframe"); return frame; },
    body: { append: () => frame.onload() },
  } });
  try {
    printDutyFloor("Этаж 1", [{ userDisplayName: "<Студент>", dormitory: { room: "101" } }]);
    assert.match(frame.srcdoc, /&lt;Студент&gt;/);
    assert.match(frame.srcdoc, /<td>101<\/td>/);
    assert.ok(printed);
    assert.ok(!removed);
    target.dispatchEvent(new Event("afterprint"));
    assert.ok(removed);
  } finally {
    Reflect.deleteProperty(globalThis, "document");
  }
});

test("duty calendar stays inside the allowed months and keeps unrestricted editing", async () => {
  const { CalendarPicker } = await vite.ssrLoadModule("/src/features/campus/shared/components/calendar/calendar-picker.tsx");
  const arrows = (bounds: { min?: string; max?: string }) => {
    const html = renderToStaticMarkup(createElement(CalendarPicker, {
      value: "2027-01-15", onChange() {}, ...bounds,
    }));
    return [...html.matchAll(/<button[^>]*aria-label="(?:Предыдущий|Следующий) месяц"[^>]*>/g)]
      .map(([tag]) => tag.includes("disabled="));
  };
  assert.deepEqual(arrows({ min: "2027-01-01", max: "2027-01-31" }), [true, true]);
  assert.deepEqual(arrows({ min: "2026-12-01", max: "2027-01-31" }), [false, true]);
  assert.deepEqual(arrows({}), [false, false]);
});

test("duty signup explains missing student and room and offers retry on profile failure", async () => {
  const { DormitoryView } = await vite.ssrLoadModule("/src/features/campus/widgets/dormitory/dormitory.ui.tsx");
  const render = (values: object) => renderToStaticMarkup(createElement(DormitoryView, {
    canRegisterDuty: true, calendar: [], registrations: [], managedRegistrations: [], userCandidates: [],
    editModalOpen: false, ...values,
  }));
  assert.match(render({}), /действующий профиль студента/);
  assert.match(render({ student: { status: 1 } }), /Обратитесь к коменданту/);
  assert.match(render({ studentError: true }), /Повторить подключение/);
  assert.doesNotMatch(render({ canRegisterDuty: false }), /Записаться на дежурство/);
});
