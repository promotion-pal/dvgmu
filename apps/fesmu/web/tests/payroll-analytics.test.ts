import assert from "node:assert/strict";
import { test } from "node:test";
import { sample } from "../src/page/payroll-analytics/sample.ts";
import {
  aggregate,
  active,
  latest,
  parts,
  freshness,
  roster,
  restrict,
} from "../src/widgets/payroll-analytics/aggregate.ts";
import {
  initial,
  canDetail,
  resolve,
  parseView,
  address,
} from "../src/widgets/payroll-analytics/access.ts";
import { units, fields, scenarios, type Scenario } from "../src/widgets/payroll-analytics/model.ts";
import { dataset } from "../src/widgets/payroll-analytics/demo-data.ts";

const get = (scenario: Scenario = "regular", month = 11) => dataset(month, scenario, sample);
const docs = get().docs;
const first = sample(11, "regular").filter(active)[0];
const v = { month: 11, unit: "nursing", person: "anna" };

test("November: count people independently in each scope and use the original remaining balance", () => {
  const s = aggregate(docs);
  assert.deepEqual(
    [docs.length, s.count, s.add, s.take, s.due, s.mean],
    [79, 77, 660427661, 85855800, 316383546, 8576983],
  );
  assert.equal(
    units.reduce((n, u) => n + aggregate(restrict(docs, u.id)).count!, 0),
    78,
  );
  assert.equal(aggregate([{ ...first, add: 5500000, take: 700000, due: 2800000 }]).due, 2800000);
  assert.equal(aggregate([first, { ...first, id: "different", person: "same-name" }]).count, 2);
});
test("corrections and replays apply to just one document, including a revocation", () => {
  const a = { ...first, add: 4000000 };
  const b = { ...a, id: "clinic", unit: "clinic", add: 2000000 };
  const updated = { ...a, ver: 2, add: 4500000 };
  const records = [a, b, updated, a, updated];
  assert.deepEqual(latest(records), [updated, b]);
  assert.equal(aggregate(records).add, 6500000);
  assert.equal(aggregate(records).count, 1);
  const revoked = { ...updated, revoked: true as const };
  assert.deepEqual(latest([...records, revoked, a, updated]), [revoked, b]);
  assert.equal(aggregate(get("updated").docs).due, 316383546 + 261000);
  assert.match(freshness(11, aggregate(get("updated").docs)), /03.12.2026/);
});
test("revoked document is excluded from headcount and search only in its own unit", () => {
  const revoked = get("revoked").docs;
  const nursing = restrict(revoked, "nursing");
  assert.equal(aggregate(revoked).count, 77);
  assert.equal(aggregate(nursing).count, aggregate(restrict(docs, "nursing")).count! - 1);
  assert.equal(aggregate(nursing).mean, null);
  assert.equal(roster(nursing, "Соколова").length, 0);
  assert.ok(resolve({ ...initial, details: "all" }, v, revoked).problem);
  assert.equal(roster(restrict(revoked, "it"), "Соколова").length, 1);
});
test("the roster counts settled payslips from current available versions", () => {
  const september = sample(9, "regular").find(active)!;
  assert.equal(september.paidInFull, true);
  const corrected = { ...september, ver: 2, paidInFull: false };
  const revoked = { ...first, revoked: true as const };
  const count = (versions: Parameters<typeof roster>[0]) => {
    const [{ paidSlips, totalSlips }] = roster(versions, "Соколова");
    return [paidSlips, totalSlips];
  };
  assert.deepEqual(count([first, september]), [1, 2]);
  assert.deepEqual(count([corrected, september, first]), [0, 2]);
  assert.deepEqual(count([first, revoked, september]), [1, 1]);
});
test("missing totals remain independent; waiting is distinct from zero", () => {
  const partial = aggregate(get("missing").docs);
  assert.deepEqual(partial.partial, { add: true, take: false, due: true, payout: false });
  assert.equal(partial.take, aggregate(docs).take);
  assert.equal(partial.mean, null);
  const unknown = sample(11, "missing").filter(active)[0];
  assert.equal(aggregate([unknown]).add, null);
  assert.ok(parts(unknown.items).some((p) => p.total === null));
  assert.equal(aggregate([{ ...first, take: null }]).mean, first.add);
  for (const data of [get("missing", 6), get("waiting"), get("regular", 12)]) {
    const s = aggregate(data.docs, data.waiting);
    assert.deepEqual([s.add, s.count, s.mean], [null, null, null]);
  }
  const empty = get("zero");
  const s = aggregate(empty.docs, empty.waiting);
  assert.deepEqual([s.add, s.count, s.mean], [0, 0, null]);
});
test("all months and scenarios reconcile by unit; employees may have several jobs", () => {
  for (const scenario of Object.keys(scenarios) as Scenario[])
    for (let month = 1; month <= 12; month++) {
      const { docs, waiting } = get(scenario, month);
      if (waiting) continue;
      const all = aggregate(docs);
      const breakdown = units.map((u) => aggregate(restrict(docs, u.id)));
      for (const k of fields)
        assert.equal(
          all[k],
          breakdown.reduce((sum, s) => sum + (s[k] ?? 0), 0),
        );
    }
  const people = roster(restrict(docs, "nursing"), "селезнев ассистент");
  assert.equal(people.length, 1);
  assert.match(people[0].jobs, /Доцент/);
  assert.deepEqual(
    parts(first.items).map((p) => p.total),
    [4800000, 1200000],
  );
  assert.ok(!("paid" in first || "income" in first || "pdf" in first));
});
test("URL never grants access, including after a profile switch, revocation or invalid unit", () => {
  assert.ok(resolve(initial, v, docs).problem);
  const rector = { ...initial, details: "nursing" };
  assert.equal(resolve(rector, v, docs).scoped.length, 1);
  assert.equal(canDetail(rector, "it"), false);
  const head = { ...initial, role: "head" as const, assigned: "it", details: "all" };
  assert.ok(resolve(head, v, docs).problem);
  assert.equal(resolve(head, { ...v, unit: "it" }, docs).person?.job, "Оператор ЭВМ");
  assert.ok(!resolve(head, { ...v, unit: undefined }, docs).person);
  assert.ok(!resolve({ ...head, assigned: "unknown" }, v, docs).scoped.length);
  assert.equal(parseView(new URLSearchParams("month=0&end=55")).month, 11);
  const graph = { month: 3, trend: true, unit: "it", person: undefined };
  assert.deepEqual(parseView(new URLSearchParams(address(graph))), graph);
  assert.deepEqual(parseView(new URLSearchParams(address(graph) + "&end=9")), graph);
});

test("personal statistics preserve header totals and mark mixed exports", () => {
  const d = { ...first, payout: 5330040, due: 0 };
  const full = aggregate([d, { ...d, id: "another", payout: 0 }]);
  assert.equal(full.payout, 5330040);
  assert.equal(full.due, 0);
  assert.equal(full.partial.payout, false);
  assert.equal(aggregate([d, { ...first, id: "legacy" }]).partial.payout, true);
});
