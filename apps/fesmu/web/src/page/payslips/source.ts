import type { Document as Received, Row as Line } from "@fesmu/contract/fesmu/salaria/v1/salaria_pb";
import { period, type Document, type Row } from "./model.ts";

export function label(p: string) {
  const [year, month] = p.split("-").map(Number);
  return period(month, false, year);
}
export function date(d: string) {
  return d ? d.split("-").reverse().join(".") : "Дата неизвестна";
}
export const expected = (d: string) => (d ? "Ожидаемая дата " + date(d) : "");

function amount(n?: bigint) {
  if (n === undefined) return null;
  if (!Number.isSafeInteger(Number(n))) throw new RangeError("Unsupported monetary value");
  return Number(n);
}

function row(r: Line): Row {
  return {
    id: r.id,
    label: r.label,
    part: r.part,
    period: r.period || undefined,
    paid: r.paid,
    days: r.days,
    hours: r.hours,
    note: r.note,
    amount: amount(r.amount),
    change: r.change === "Добавлено" || r.change === "Изменено" ? r.change : undefined,
  };
}

export function fromServer(d: Received): Document {
  const [year, month] = d.period.split("-").map(Number);
  const base = { year, month, id: d.id, job: d.job, department: d.department };
  const s = d.slip;
  if (!s)
    return {
      ...base,
      revoked: true,
      revokeStatus: ["Расчётный лист на актуализации в бухгалтерии.", expected(d.expected)].filter(Boolean).join(" "),
    };
  return {
    ...base,
    ver: d.version,
    corrected: d.corrected,
    received: date(d.received),
    formed: s.formed ? date(s.formed) : undefined,
    updated: s.updated ? date(s.updated) : undefined,
    employeeNumber: s.employeeNumber,
    organization: s.organization,
    payout: amount(s.payout),
    salary: amount(s.salary),
    add: amount(s.add),
    take: amount(s.take),
    paid: amount(s.paid),
    due: amount(s.due),
    balanceDue: amount(s.balanceDue),
    before: amount(s.before),
    after: amount(s.after),
    income: amount(s.income),
    propertyDeduction: amount(s.propertyDeduction),
    incomePeriod: s.incomePeriod || undefined,
    rows: { add: s.earnings.map(row), take: s.deductions.map(row), paid: s.payments.map(row) },
  };
}
