import test from "node:test";
import assert from "node:assert/strict";
import { allowed, resolve } from "./contract.mjs";

function fixture() {
  return {
    catalog: [{ title: "Об обучении", serviceId: "42", active: true, certificateJournal: true, paper: true, publishedVersionId: "101" }],
    templates: ["101"],
    routes: [{ serviceId: "42", version: 1, rules: [
      { active: true, facultyCode: 1, queue: "dean1" },
      { active: true, facultyCode: 2, queue: "dean2" },
    ] }],
    executors: { dean1: ["staff"] },
  };
}

const order = { serviceId: "42", facultyCode: 1, deliveryMethod: "paper" };

test("услуга + факультет, ручное распределение при отсутствии исполнителя", () => {
  const data = fixture();
  assert.equal(resolve(data, order).manual, false);
  const other = resolve(data, { ...order, facultyCode: 2 });
  assert.equal(other.queue, "dean2");
  assert.equal(other.manual, true);
  assert.throws(() => resolve(data, { ...order, facultyCode: undefined }), /missing_route/);
});

test("общий маршрут без факультета и приоритет точного совпадения", () => {
  const data = fixture();
  data.routes[0].rules.push({ active: true, queue: "central" });
  assert.equal(resolve(data, order).queue, "dean1");
  assert.equal(resolve(data, { ...order, facultyCode: undefined }).queue, "central");
});

test("снимок заявки переживает переименование, смену маршрута и архив", () => {
  const data = fixture();
  const original = resolve(data, order);
  data.catalog[0].title = "Новое название";
  assert.equal(resolve(data, order).queue, "dean1");
  data.routes[0].version++;
  data.routes[0].rules[0].queue = "new";
  assert.equal(resolve(data, order).queue, "new");
  data.catalog[0].active = false;
  assert.throws(() => resolve(data, order), /unavailable/);
  assert.equal(original.queue, "dean1");
  assert.equal(original.routeVersion, 1);
  assert.equal(original.title, "Об обучении");
});

test("нельзя заказать без шаблона и однозначного маршрута", () => {
  const data = fixture();
  assert.throws(() => resolve({ ...data, templates: [] }, order), /missing_template/);
  assert.throws(() => resolve({ ...data, routes: [] }, order), /missing_route/);
  const rules = data.routes[0].rules;
  rules.push({ ...rules[0] });
  assert.throws(() => resolve(data, order), /ambiguous_route/);
});

test("новая услуга использует готовый шаблон со своими способами выдачи и маршрутом", () => {
  const data = fixture();
  data.catalog.push({ ...data.catalog[0], serviceId: "83", paper: false, electronic: true });
  data.routes.push({ serviceId: "83", version: 1, rules: [{ active: true, queue: "other" }] });
  const request = { ...order, serviceId: "83", deliveryMethod: "electronic" };
  const doc = resolve(data, request);
  assert.equal(doc.queue, "other");
  assert.equal(doc.versionId, "101");
  assert.throws(() => resolve(data, { ...order, serviceId: "83" }), /delivery_unavailable/);
  data.catalog[1].certificateJournal = false;
  assert.throws(() => resolve(data, request), /unavailable/);
});

test("независимые права, отзыв группы, срок замещения и личный доступ", () => {
  const actor = { uuid: "staff", groupIds: ["12"] };
  const grants = [
    { groupId: "12", action: "view", scope: "dean1" },
    { userUuid: "staff", action: "assign", scope: "dean1", from: 10, until: 20 },
  ];
  const can = (action, now) => allowed(grants, actor, action, "dean1", now);
  assert.ok(can("view", 9));
  assert.ok(!can("execute", 9));
  assert.ok(!can("assign", 9));
  actor.groupIds = [];
  assert.ok(!can("view", 10));
  assert.ok(can("assign", 10));
  assert.ok(!can("assign", 20));
});
