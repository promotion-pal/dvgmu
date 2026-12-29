import { money, period, type Money } from "../../features/salaria/format.ts";
export { money, period, titles, type Money } from "../../features/salaria/format.ts";

export type Group = "add" | "take" | "paid";
export type Totals = Record<"add" | "take" | "due", Money> & { payout?: Money };

export interface Row {
  id: string;
  label: string;
  amount: Money;
  part?: string;
  period?: string;
  days?: number;
  hours?: number;
  paid?: string;
  note?: string;
  change?: "Добавлено" | "Изменено";
}

interface Identity {
  id: string;
  month: number;
  year?: number;
  revokeStatus?: string;
  job: string;
  department: string;
}

export interface Slip extends Identity, Totals {
  revoked?: false;
  ver: number;
  corrected?: boolean;
  balanceDue?: Money;
  received: string;
  formed?: string;
  updated?: string;
  salary: Money;
  paid: Money;
  before: Money;
  after: Money;
  income?: Money;
  incomePeriod?: string;
  propertyDeduction?: Money;
  employeeNumber?: string;
  organization?: string;
  rows: Record<Group, Row[]>;
}

export type Document = Slip | (Identity & { revoked: true });

export function isPaidInFull({ paid, due, balanceDue }: Pick<Slip, "paid" | "due" | "balanceDue">) {
  return paid !== null && paid > 0 && due === 0 && (balanceDue ?? 0) === 0;
}

export function hasPartialPayment({ paid, due, balanceDue }: Pick<Slip, "paid" | "due" | "balanceDue">) {
  return (paid ?? 0) > 0 && ((due ?? 0) > 0 || (balanceDue ?? 0) > 0);
}

export interface PayslipSource {
  months: readonly number[];
  documents(month: number): Document[];
  pdf(document: Slip): string | undefined;
}

export const description = (d: Slip) => `${period(d.month, false, d.year)} · № ${d.id} · версия ${d.ver}`;
export const revision = (d: Slip) => `${d.id}-v${d.ver}${d.add === null ? "-partial" : ""}`;

// Resolve against the current snapshot, including revocation and partial revisions.
export function currentFile(docs: Document[], requested: Slip) {
  const current = docs.find((d) => d.id === requested.id && d.month === requested.month);
  return current && current.revoked !== true && revision(current) === revision(requested)
    ? revision(current)
    : undefined;
}

export interface Question {
  key: string;
  details: string;
  title: string;
}

export function questionFor(d: Slip, row?: Row): Question {
  return {
    key: JSON.stringify([revision(d), row?.id ?? null]),
    details: d.job + " · " + description(d),
    title: row
      ? [row.part, row.label, row.period, row.note, money(row.amount)].filter(Boolean).join(" · ")
      : "По всему листку",
  };
}

export interface Request extends Question {
  text: string;
}
