import { isPaidInFull, type Document, type Money, type Row, type Totals } from "./model.ts";

const baseKeys = ["add", "take", "due"] as const;
export const summaryKeys = (hasPayout: boolean) => hasPayout ? ["add", "take", "payout", "due"] as const : baseKeys;

export function areAllPayslipsPaid(documents: Document[], pending: boolean) {
  return !pending && documents.length > 0 &&
    documents.every((doc) => doc.revoked !== true && isPaidInFull(doc));
}

// Each total is authoritative. In particular, "due" already accounts for payments.
export function summarize(documents: Document[]) {
  const sums: Totals = { add: null, take: null, due: null };
  const keys = summaryKeys(documents.some((d) => !d.revoked && d.payout != null));
  let incomplete = false;
  for (const doc of documents) {
    if (doc.revoked === true) {
      incomplete = true;
      continue;
    }
    for (const key of keys) {
      const value = doc[key];
      if (value == null) incomplete = true;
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

// Keep the original order inside each source and never mutate the input.
// Unassigned rows come first so they cannot appear under a named heading.
export function groupEarnings(rows: Row[]) {
  const groups = new Map<string, Row[]>([["", []]]);
  for (const row of rows) {
    const key = row.part ?? "";
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return [...groups.values()].flat();
}
