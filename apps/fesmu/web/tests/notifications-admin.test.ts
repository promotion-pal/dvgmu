import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { createServer } from "vite";
import { create } from "@bufbuild/protobuf";
import type * as Admin from "../src/widgets/notifications/admin/index.ts";
import type * as Schema from "../src/widgets/notifications/admin/admin.schema.ts";
import type * as Utils from "../src/widgets/notifications/admin/admin.utils.ts";
import type * as Reports from "../src/widgets/notifications/admin/report.ui.tsx";
import type * as Proto from "@fesmu/contract/notification/service/center.service_pb";

const vite = await createServer({
  root: fileURLToPath(new URL("../", import.meta.url)),
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, ws: false, watch: null },
});
after(() => vite.close());

const { AccessSchema, FacetSchema, ReportSchema } = await vite.ssrLoadModule(
  "@fesmu/contract/notification/service/center.service_pb",
) as typeof Proto;
const base = "/src/widgets/notifications/admin/";
const { NotificationAdmin, canSend } = await vite.ssrLoadModule(base + "index.ts") as typeof Admin;
const { announcementSchema, localMinute } = await vite.ssrLoadModule(base + "admin.schema.ts") as typeof Schema;
const { facetKey, studentChoices, seconds } = await vite.ssrLoadModule(base + "admin.utils.ts") as typeof Utils;
const { CampaignReport, DeliveryReport } = await vite.ssrLoadModule(base + "report.ui.tsx") as typeof Reports;

test("права на рассылки открывают редактор, но выдача прав доступна только администратору", () => {
  const author = create(AccessSchema, { facultyCodes: [10] });
  const admin = create(AccessSchema, { admin: true, global: true });
  const user = create(AccessSchema);
  assert.equal(canSend(user), false);
  assert.equal(canSend(author), true);
  assert.equal(canSend(create(AccessSchema, { departmentIds: [1] })), true);
  assert.equal(canSend(create(AccessSchema, { global: true })), true);
  const render = (access: typeof admin, params = "") => renderToStaticMarkup(
    createElement(MemoryRouter, { initialEntries: ["/lk/mailings" + params] }, createElement(NotificationAdmin, { access })),
  );
  const journal = render(admin);
  assert.match(journal, /Права на рассылки/);
  assert.match(journal, /href="\/lk\/mailings\?campaign=new"/);
  assert.match(journal, /href="\/lk\/mailings\?access=1"/);
  assert.doesNotMatch(journal, /Мои рассылки|tab=campaigns/);
  assert.match(render(admin, "?access=1"), /href="\/lk\/mailings"/);
  assert.match(render(admin, "?campaign=new"), /href="\/lk\/mailings"/);
  assert.doesNotMatch(render(author), /Права на рассылки/);
  assert.doesNotMatch(render(user, "?campaign=new"), /Сохранить черновик/);
  assert.doesNotMatch(render(author, "?campaign=new"), /Весь университет|Отправить сейчас/);
  assert.match(render(admin, "?campaign=new"), /Весь университет/);
});

test("отчёт возвращает в журнал и открывает редактор на странице рассылок", () => {
  const render = (status: string) => renderToStaticMarkup(createElement(
    MemoryRouter, { initialEntries: ["/lk/mailings?campaign=37"] },
    createElement(CampaignReport, {
      data: create(ReportSchema, { campaign: { id: 37n, status }, delivery: { published: status === "sent" ? 1 : 0 } }),
      busy: false, refresh() {},
    }),
  ));
  const draft = render("draft");
  assert.match(draft, /href="\/lk\/mailings"/);
  assert.match(draft, /href="\/lk\/mailings\?campaign=37&amp;edit=1"/);
  assert.match(render("sent"), /href="\/lk\/mailings\?campaign=37&amp;edit=correct"/);
});

test("список аудиторий различает одинаковые группы и не дублирует курс и факультет", () => {
  const facet = (facultyCode: number, group: string) => create(FacetSchema, { facultyCode, course: 1, group });
  const choices = studentChoices([facet(10, "101"), facet(10, "101"), facet(10, "102"), facet(20, "101")]);
  assert.deepEqual(choices.map(facetKey).sort(), ["10:0:", "10:1:", "10:1:101", "10:1:102", "20:0:", "20:1:", "20:1:101"]);
});

test("черновик не допускает внешнюю ссылку и пересечение сроков", () => {
  const form = {
    title: "Заголовок", body: "", actionUrl: "", actionLabel: "", important: false, requireAck: false,
    scheduled: "2099-10-01T10:00", due: "2099-10-01T11:00", expires: "2099-10-01T12:00",
  };
  assert.equal(announcementSchema.safeParse(form).success, true);
  assert.equal(localMinute(new Date(Number(seconds(form.scheduled)) * 1000)), form.scheduled);
  for (const change of [
    { title: "   " }, { actionUrl: "/cabinet" }, { actionLabel: "Раздел" },
    { actionUrl: "https://example.test", actionLabel: "Внешний" },
    { actionUrl: "/lk/%2e%2e/example", actionLabel: "Переход" },
    { scheduled: "2020-03-01T00:00" }, { due: form.scheduled }, { expires: form.scheduled },
  ]) assert.equal(announcementSchema.safeParse({ ...form, ...change }).success, false);
  assert.equal(announcementSchema.safeParse({ ...form, actionUrl: "/cabinet", actionLabel: "Кабинет" }).success, true);
});

test("поимённая статистика появляется только для обязательного ознакомления", () => {
  const render = (requireAck: boolean) => renderToStaticMarkup(createElement(DeliveryReport, {
    data: create(ReportSchema, {
      campaign: { status: "sent", recipientCount: 3, content: { important: true, requireAck, expiresAt: 1234n } },
      delivery: { published: 2, emailFailed: 1 }, readCount: 2, skippedCount: 1, acknowledgedCount: 1,
      acknowledgements: [
        { person: { name: "Первый студент", uuid: "1" }, acknowledgedAt: 123n },
        { person: { name: "Второй студент", uuid: "2" } },
      ],
    }),
  }));
  assert.doesNotMatch(render(false), /Первый студент|Второй студент|Нет подтверждения/);
  const html = render(true);
  assert.match(html, /Первый студент/);
  assert.match(html, /Второй студент/);
  assert.match(html, /Нет подтверждения/);
  assert.match(html, /Не подтвердили/);
  assert.doesNotMatch(html, /Ожидают/);
  assert.match(html, /Без подтверждения<\/dt><dd[^>]*>1<\/dd>/);
});
