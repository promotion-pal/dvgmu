import assert from "node:assert/strict";
import { test } from "node:test";
import {
  benefits, changeKind, personalRights, summaryGrantKey, type Assignment,
} from "../src/widgets/payroll-analytics/protected-access.ts";

const summary = { permission: "unit_summary", unitId: "it" };
const detail = { permission: "unit_detail", unitId: "it" };
const group: Assignment = {
  id: "1", name: "Сводки ИТ", members: ["head", "rector"], rights: [summary], individual: false,
  expiresAt: "2026-11-30T12:00:00Z",
};

test("смена сотрудников или одновременная выдача и отзыв требуют отдельных действий", () => {
  assert.equal(changeKind(group, { ...group, members: ["rector", "head"] }), "same");
  assert.equal(changeKind(group, { ...group, members: ["rector", "accounting"] }), "mixed");
  assert.equal(changeKind(group, { ...group, members: ["head"], rights: [summary, detail] }), "mixed");
  assert.equal(changeKind(group, { ...group, members: ["head"] }), "reduce");
  assert.equal(changeKind(group, { ...group, rights: [summary, detail] }), "extend");
  assert.equal(changeKind(group, { ...group, expiresAt: "" }), "extend");
  assert.equal(changeKind(group, { ...group, expiresAt: "2026-11-30T11:00:00Z" }), "reduce");
});

test("итоговые права показывают все источники и не расширяют область доступа", () => {
  const personal = { ...group, id: "2", individual: true, expiresAt: "", members: ["head"] };
  const now = Date.parse(group.expiresAt);
  assert.deepEqual(personalRights([group, personal], "head", now - 1), [{ right: summary, needsSummary: false, sources: [group, personal] }]);
  assert.deepEqual(personalRights([group, personal], "head", now), [{ right: summary, needsSummary: false, sources: [personal] }]);
  assert.deepEqual(personalRights([group, personal], "rector", now), []);
  assert.deepEqual(personalRights([group, personal], "accounting", now - 1), []);
});

test("управляющий может добавлять коллег в свою группу без расширения собственных полномочий", () => {
  const withPeer = { ...group, members: [...group.members, "new"] };
  assert.equal(benefits("head", group, withPeer), false);
  assert.equal(benefits("new", group, withPeer), true);
  assert.equal(benefits("head", undefined, withPeer), true);
  assert.equal(benefits("head", group, { ...withPeer, rights: [summary, detail] }), true);
  assert.equal(benefits("head", group, { ...group, expiresAt: "" }), true);
  assert.equal(benefits("outsider", group, withPeer), false);
});

test("для детализации нужна действующая сводка того же подразделения из любого источника", () => {
  const grant = { ...group, id: "2", rights: [detail], expiresAt: "" };
  const university = { ...group, id: "3", rights: [{ permission: "university_summary", unitId: "" }] };
  const other = { ...group, id: "4", rights: [{ ...summary, unitId: "nursing" }] };
  const end = Date.parse(group.expiresAt);
  assert.equal(personalRights([grant, university, other], "head", end - 1)[0].needsSummary, true);
  assert.equal(personalRights([grant, group], "head", end - 1)[0].needsSummary, false);
  assert.equal(personalRights([grant, group], "head", end)[0].needsSummary, true);
});

test("ключ сводки меняется при отзыве доступа к подразделению даже при сохранении общей сводки", () => {
  const university = { permission: 1, unitId: "" };
  const unit = { permission: 2, unitId: "it" };
  const original = summaryGrantKey([university, unit]);
  assert.equal(original, summaryGrantKey([{ ...university }, { ...unit }]));
  assert.notEqual(original, summaryGrantKey([university]));
  assert.notEqual(original, summaryGrantKey([university, { ...unit, unitId: "nursing" }]));
  assert.notEqual(original, summaryGrantKey([university, { ...unit, permission: 3 }]));
});
