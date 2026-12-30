import { shownFields, type Entry, type Item, type RecordVersion } from "./model.ts";

// Resolve a document before filtering by unit. Revocation wins over a replay of the same version.
export function latest(docs: RecordVersion[]) {
  const versions = new Map<string, RecordVersion>();
  for (const d of docs) {
    const key = d.month + "/" + d.id;
    const old = versions.get(key);
    if (!old || old.ver < d.ver || (old.ver === d.ver && d.revoked)) versions.set(key, d);
  }
  return Array.from(versions.values());
}
export const active = (d: RecordVersion): d is Entry => !d.revoked;
export function aggregate(docs: RecordVersion[], waiting = false) {
  const current = latest(docs);
  const entries = current.filter(active);
  const revoked = current.length > entries.length;
  const count = waiting ? null : new Set(entries.map((d) => d.person)).size;
  const fields = shownFields(entries.some((entry) => entry.payout != null));
  const partial = { add: false, take: false, due: false, payout: false };
  const totals: Pick<Entry, "add" | "take" | "due"> & { payout: Entry["add"] } = { add: null, take: null, due: null, payout: null };
  for (const key of fields) {
    const known = entries.flatMap((d) => (d[key] == null ? [] : [d[key]]));
    partial[key] = revoked || known.length < entries.length;
    if (!waiting && (!current.length || known.length)) totals[key] = known.reduce((sum, n) => sum + n, 0);
  }
  return {
    ...totals,
    partial,
    revoked,
    count,
    waiting,
    updated: entries.some((d) => d.updated),
    incomplete: fields.some((k) => partial[k]),
    mean: count && !partial.add && totals.add !== null ? Math.round(totals.add / count) : null,
  };
}
export type Stats = ReturnType<typeof aggregate>;
export const restrict = (docs: RecordVersion[], unit?: string) =>
  unit ? docs.filter((d) => d.unit === unit) : docs;

export function freshness(month: number, s: Stats) {
  if (s.waiting) return "Дата обновления неизвестна";
  if (month === 11 && (s.updated || s.revoked)) return "Обновлено 03.12.2026 в 14:20";
  const date = month === 11 ? "02.12" : month === 10 ? "09.11" : "08." + String(month + 1).padStart(2, "0");
  return "Обновлено " + date + ".2026 в 10:15";
}
const normalize = (s: string) => s.toLocaleLowerCase("ru").replaceAll("ё", "е");
export function roster(docs: RecordVersion[], query: string) {
  const people = new Map<string, RecordVersion[]>();
  for (const d of latest(docs)) {
    if (!people.has(d.person)) people.set(d.person, []);
    people.get(d.person)!.push(d);
  }
  const tokens = normalize(query).trim().split(/\s+/);
  return [...people.values()]
    .flatMap((group) => {
      const entries = group.filter(active);
      if (!entries.length) return [];
      const { name, person } = entries[0];
      const jobs = [...new Set(entries.map((d) => d.job))].join(" · ");
      const source = normalize(name + " " + jobs);
      return tokens.every((token) => source.includes(token))
        ? [{
            person, name, jobs, stats: aggregate(group),
            paidSlips: entries.filter((entry) => entry.paidInFull).length,
            totalSlips: entries.length,
          }]
        : [];
    })
    .sort((a, b) => a.name.localeCompare(b.name, "ru"));
}
export function parts(items: Item[]) {
  const labels = [...new Set(items.map((i) => i.part || ""))];
  return labels.map((label) => {
    const rows = items.filter((i) => (i.part || "") === label);
    return {
      label,
      rows,
      total: rows.some((i) => i.amount === null) ? null : rows.reduce((n, i) => n + i.amount!, 0),
    };
  });
}
