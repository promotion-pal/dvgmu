import assert from "node:assert/strict";
import test from "node:test";
import { readdirSync } from "node:fs";
import { documents, months, scenarios, type Scenario } from "../src/page/payslips/demo-data.ts";
import { currentFile, money, questionFor, revision } from "../src/page/payslips/model.ts";
import { summarize, sourceTotals } from "../src/page/payslips/summary.ts";

function first(scenario: Scenario) {
  const d = documents(11, scenario)[0];
  assert(d.revoked !== true);
  return d;
}

test("November totals include both documents, keeping paid and due separate", () => {
  assert.deepEqual(summarize(documents(11, "regular")), {
    incomplete: false,
    sums: { add: 8115055, take: 1055000, due: 4252055 },
  });
  assert.deepEqual([...sourceTotals(first("regular").rows.add).values()], [4800000, 1200000]);
  assert.equal(summarize(documents(11, "updated")).sums.due, 4513055);
});

test("an unknown field does not invalidate other fields or become a zero", () => {
  assert.deepEqual(summarize(documents(11, "missing")), {
    incomplete: true,
    sums: { add: 2115055, take: 1055000, due: 1032055 },
  });
  const partial = first("missing");
  assert.deepEqual([...sourceTotals(partial.rows.add).values()], [4800000, null]);
  assert.equal(summarize([partial]).sums.add, null);
  assert.equal(money(null), "Нет данных");
  assert.equal(money(summarize(documents(9, "regular")).sums.due), "0,00 ₽");
  assert.deepEqual(documents(12, "pending"), []);
  assert.equal(summarize([]).sums.due, null);
});

test("withdrawal excludes only the withdrawn document and invalidates its PDF", () => {
  const docs = documents(11, "revoked");
  assert.deepEqual(summarize(docs), {
    incomplete: true,
    sums: { add: 2115055, take: 275000, due: 1032055 },
  });
  assert.equal(currentFile(docs, first("regular")), undefined);
  const other = docs[1];
  assert(other.revoked !== true);
  assert.equal(currentFile(docs, other), "Б-1126-v1");
});

test("a PDF must match the latest version, including partial and corrected documents", () => {
  for (const scenario of ["missing", "updated"] as const) {
    const docs = documents(11, scenario);
    assert.equal(currentFile(docs, first("regular")), undefined);
    assert.equal(
      currentFile(docs, first(scenario)),
      scenario === "updated" ? "А-1126-v2" : "А-1126-v1-partial",
    );
  }
  const files = new Set<string>();
  for (const m of months)
    for (const state of Object.keys(scenarios) as Scenario[]) {
      for (const doc of documents(m, state)) {
        if (doc.revoked === true) continue;
        files.add(revision(doc) + ".pdf");
        const ids = Object.values(doc.rows)
          .flat()
          .map((row) => row.id);
        assert.equal(new Set(ids).size, ids.length);
      }
    }
  assert.deepEqual(
    files,
    new Set(readdirSync(new URL("../src/page/payslips/demo-pdf/", import.meta.url))),
  );
});

test("questions distinguish identical labels and preserve their original revision", () => {
  const before = first("regular"),
    after = first("updated");
  const salary = before.rows.add[3];
  assert.equal(salary.label, before.rows.add[0].label);
  const q = questionFor(before, salary);
  assert.notEqual(q.key, questionFor(before, before.rows.add[0]).key);
  assert.equal(salary.id, after.rows.add[4].id);
  assert.notEqual(q.key, questionFor(after, after.rows.add[4]).key);
  assert.match(q.details, /версия 1/);
  assert.match(q.title, /совместительству/);
});
