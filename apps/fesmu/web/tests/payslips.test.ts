import assert from "node:assert/strict";
import test from "node:test";
import { readdirSync } from "node:fs";
import { documents, months, scenarios, type Scenario } from "../src/page/payslips/demo-data.ts";
import { currentFile, hasPartialPayment, isPaidInFull, money, questionFor, revision } from "../src/page/payslips/model.ts";
import { areAllPayslipsPaid, groupEarnings, summarize, sourceTotals } from "../src/page/payslips/summary.ts";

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

test("partial payment requires a positive payment and a known outstanding amount", () => {
  assert.equal(hasPartialPayment({ paid: 100, due: 50 }), true);
  assert.equal(hasPartialPayment({ paid: 100, due: 0, balanceDue: 50 }), true);
  assert.equal(hasPartialPayment({ paid: 100, due: null }), false);
  assert.equal(hasPartialPayment({ paid: 100, due: 0 }), false);
  assert.equal(hasPartialPayment({ paid: 0, due: 50 }), false);
  assert.equal(hasPartialPayment({ paid: null, due: 50 }), false);
});

test("full payment requires a recorded payment and an explicit zero balance", () => {
  const settled = documents(9, "regular")[0];
  assert(settled.revoked !== true);
  assert.equal(isPaidInFull(settled), true);
  assert.equal(isPaidInFull({ ...settled, balanceDue: 0 }), true);
  assert.equal(isPaidInFull({ ...settled, balanceDue: 100 }), false);
  assert.equal(isPaidInFull(first("regular")), false);
  assert.equal(isPaidInFull({ ...settled, due: null }), false);
  assert.equal(isPaidInFull({ ...settled, paid: null }), false);
  assert.equal(isPaidInFull({ ...settled, paid: 0 }), false);
});

test("the combined view checks payment on every payslip rather than the summed balance", () => {
  const firstPaid = { ...first("regular"), paid: 5220000, due: 0 };
  const second = documents(11, "regular")[1];
  assert(second.revoked !== true);
  const secondPaid = { ...second, paid: 1840055, due: 0 };
  assert.equal(areAllPayslipsPaid([firstPaid, secondPaid], false), true);
  assert.equal(areAllPayslipsPaid([firstPaid, secondPaid], true), false);
  assert.equal(areAllPayslipsPaid([firstPaid, second], false), false);
  assert.equal(areAllPayslipsPaid([firstPaid, { ...secondPaid, due: null }], false), false);
  assert.equal(areAllPayslipsPaid([firstPaid, { ...secondPaid, revoked: true }], false), false);
  assert.equal(areAllPayslipsPaid([{ ...firstPaid, due: -100 }, { ...secondPaid, due: 100 }], false), false);
  assert.equal(areAllPayslipsPaid([], false), false);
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
  assert.deepEqual(files, new Set(readdirSync(new URL("../src/page/payslips/demo-pdf/", import.meta.url))));
});

test("questions distinguish identical labels and preserve their original revision", () => {
  const before = first("regular"),
    after = first("updated");
  const salary = before.rows.add[3];
  assert.equal(salary.label, before.rows.add[0].label);
  const q = questionFor(before, salary);
  assert.notEqual(q.key, questionFor(before, before.rows.add[0]).key);
  assert.notEqual(questionFor(before).key, questionFor(before, { ...salary, id: "document" }).key);
  assert.equal(salary.id, after.rows.add[4].id);
  assert.notEqual(q.key, questionFor(after, after.rows.add[4]).key);
  assert.match(q.details, /версия 1/);
  assert.match(q.title, /совместительству/);
});

test("server periods cross a year boundary and distinguish unknown dates", async () => {
  const { label, expected } = await import("../src/page/payslips/source.ts");
  assert.equal(label("2025-12"), "Декабрь 2025");
  assert.equal(label("2026-01"), "Январь 2026");
  assert.equal(expected(""), "");
  assert.equal(expected("2026-01-25"), "Ожидаемая дата 25.01.2026");
});

test("server totals are authoritative and a tombstone contains no salary data", async () => {
  const { fromServer } = await import("../src/page/payslips/source.ts");
  const raw = {
    $typeName: "contract.fesmu.salaria.v1.Document",
    id: "E",
    version: 2,
    period: "2025-12",
    expected: "",
    job: "Инженер",
    department: "Отдел",
    received: "2026-01-10",
    hasPdf: true,
    corrected: true,
    slip: {
      $typeName: "contract.fesmu.salaria.v1.Payslip",
      employee: "Тест",
      employeeNumber: "",
      add: 5500000n,
      take: 700000n,
      paid: 2000000n,
      due: 2800000n,
      balanceDue: 2800000n,
      before: 0n,
      formed: "",
      updated: "",
      incomePeriod: "",
      earnings: [],
      payments: [],
      deductions: [],
    },
  } satisfies Parameters<typeof fromServer>[0];
  const slip = fromServer(raw);
  assert(!slip.revoked);
  assert.equal(slip.year, 2025);
  assert.equal(slip.before, 0);
  assert.equal(slip.after, null);
  assert.equal(slip.corrected, true);
  assert.equal(slip.balanceDue, 2800000);
  assert.equal(summarize([slip]).sums.due, 2800000);
  const withdrawn = fromServer({ ...raw, hasPdf: false, slip: undefined });
  assert(withdrawn.revoked);
  assert(!("due" in withdrawn));
  assert.equal(withdrawn.revokeStatus, "Расчётный лист на актуализации в бухгалтерии.");
  assert.throws(() => fromServer({ ...raw, slip: { ...raw.slip, due: 2n ** 54n } }), RangeError);
});

test("interleaved sources have exactly one header each and preserve every row", () => {
  const source = first("regular").rows.add;
  const input = [source[0], source[3], source[1], source[4], source[2], source[5]];
  const grouped = groupEarnings(input);
  assert.deepEqual(grouped, source);
  assert.equal(input[1], source[3]);
  assert.deepEqual([...sourceTotals(grouped).values()], [4800000, 1200000]);
  const unlabeled = { id: "misc", label: "Доплата", amount: null };
  assert.deepEqual(groupEarnings([...input, unlabeled]), [unlabeled, ...source]);
});

test("XLSX header totals remain separate from closing debt", () => {
  const d = { ...first("regular"), payout: 5330040, due: 0 };
  const full = summarize([d, { ...d, id: "another", payout: 12000 }]);
  assert.equal(full.sums.payout, 5342040);
  assert.equal(full.sums.due, 0);
  assert.equal(full.incomplete, false);
  assert.equal(summarize([d, first("regular")]).incomplete, true);
});
