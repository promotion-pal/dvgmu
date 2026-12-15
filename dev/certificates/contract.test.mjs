import test from "node:test";
import assert from "node:assert/strict";
import { allowed, resolve } from "./contract.mjs";

function fixture() {
  return {
    catalog: [{ typeId: 6, title: "Об обучении", serviceId: "42", state: "active" }],
    templates: [6],
    routes: [{ serviceId: "42", version: 1, rules: [
      { active: true, typeId: 6, facultyCode: 1, queue: "dean1" },
      { active: true, typeId: 6, facultyCode: 2, queue: "dean2" },
    ] }],
    executors: { dean1: ["staff"] },
  };
}

const order = { typeId: 6, facultyCode: 1 };

test("вид + факультет, ручное распределение при отсутствии исполнителя", () => {
  const data = fixture();
  assert.equal(resolve(data, order).manual, false);
  const other = resolve(data, { ...order, facultyCode: 2 });
  assert.equal(other.queue, "dean2");
  assert.equal(other.manual, true);
  assert.throws(() => resolve(data, { typeId: 6 }), /missing_route/);
});

test("общий маршрут без факультета и приоритет точного совпадения", () => {
  const data = fixture();
  data.routes[0].rules.push({ active: true, typeId: 6, queue: "central" });
  assert.equal(resolve(data, order).queue, "dean1");
  assert.equal(resolve(data, { typeId: 6 }).queue, "central");
});

test("снимок заявки переживает переименование, смену маршрута и архив", () => {
  const data = fixture();
  const original = resolve(data, order);
  data.catalog[0].title = "Новое название";
  assert.equal(resolve(data, order).queue, "dean1");
  data.routes[0].version++;
  data.routes[0].rules[0].queue = "new";
  assert.equal(resolve(data, order).queue, "new");
  data.catalog[0].state = "archived";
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
