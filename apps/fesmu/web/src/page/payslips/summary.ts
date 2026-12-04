import type { Document, Money, Row, Totals } from "./model";

export const summaryKeys = ["add", "take", "due"] as const;

// Each total is authoritative. In particular, "due" already accounts for payments.
export function summarize(documents: Document[]) {
  const sums: Totals = { add: null, take: null, due: null };
  let incomplete = false;
  for (const doc of documents) {
    if (doc.revoked === true) {
      incomplete = true;
      continue;
    }
    for (const key of summaryKeys) {
      const value = doc[key];
      if (value === null) incomplete = true;
      else sums[key] = (sums[key] ?? 0) + value;
    }
  }
  return { sums, incomplete };
}

export function sourceTotals(rows: Row[]) {
  const totals = new Map<string, Money>();
  for (const { part, amount } of rows) {
    if (!part) continue;
    const previous = totals.get(part);
    totals.set(part, previous === null || amount === null ? null : (previous ?? 0) + amount);
  }
  return totals;
}
