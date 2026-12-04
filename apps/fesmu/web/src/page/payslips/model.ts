export type Money = number | null; // integer kopecks; null means the amount was not supplied
export type Group = "add" | "take" | "paid";
export type Totals = Record<"add" | "take" | "due", Money>;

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
  job: string;
  department: string;
}

export interface Slip extends Identity, Totals {
  revoked?: false;
  ver: number;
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
  rows: Record<Group, Row[]>;
}

export type Document = Slip | (Identity & { revoked: true });

export interface PayslipSource {
  months: readonly number[];
  documents(month: number): Document[];
  pdf(document: Slip): string | undefined;
}

export const titles = {
  add: "Начислено",
  take: "Удержано",
  due: "К выплате",
  paid: "Выплачено",
} as const;

const rubles = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const money = (value?: Money) =>
  value == null ? "Нет данных" : rubles.format(value / 100) + " ₽";

export function period(month: number, short = false) {
  const name = new Date(2026, month - 1).toLocaleString("ru-RU", { month: short ? "short" : "long" });
  return (short ? name : name[0].toUpperCase() + name.slice(1)) + " 2026";
}

export const description = (d: Slip) => `${period(d.month)} · № ${d.id} · версия ${d.ver}`;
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
    key: revision(d) + "/" + (row?.id ?? "document"),
    details: d.job + " · " + description(d),
    title: row
      ? [row.part, row.label, row.period, row.note, money(row.amount)].filter(Boolean).join(" · ")
      : "По всему листку",
  };
}

export interface Request extends Question {
  text: string;
}
