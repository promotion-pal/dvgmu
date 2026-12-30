import type { Money } from "../../features/salaria/format.ts";

export const fields = ["add", "take", "due"] as const;
export const shownFields = (hasPayout: boolean) => hasPayout ? ["add", "take", "payout", "due"] as const : fields;
type Totals = Record<(typeof fields)[number], Money>;
export type Item = { label: string; amount: Money; part?: string; note?: string; change?: string };
type Identity = {
  month: number;
  id: string;
  ver: number;
  unit: string;
  person: string;
  job: string;
  name: string;
};
export type Entry = Identity & Totals & { revoked?: false; payout?: Money; updated?: boolean; paidInFull?: boolean; items: Item[] };
export type RecordVersion = Entry | (Identity & { revoked: true });
export type Snapshot = { docs: RecordVersion[]; waiting: boolean };
export type Scenario = keyof typeof scenarios;
export type Sample = (month: number, scenario: Scenario) => RecordVersion[];

export const scenarios = {
  regular: "Актуальные листки",
  updated: "Исправлен листок на кафедре сестринского дела",
  revoked: "Отозван листок на кафедре сестринского дела",
  missing: "Неполные суммы и пропуск за июнь",
  zero: "Нулевая численность и начисления",
  waiting: "Листки ещё не получены",
};
export const units = [
  {
    id: "nursing",
    name: "Кафедра сестринского дела с курсом социальных дисциплин",
    label: "Кафедра сестринского дела",
    count: 21,
  },
  { id: "therapy", name: "Кафедра госпитальной терапии", label: "Кафедра госпитальной терапии", count: 18 },
  { id: "anatomy", name: "Кафедра анатомии человека", label: "Кафедра анатомии человека", count: 16 },
  { id: "biology", name: "Кафедра микробиологии", label: "Кафедра микробиологии", count: 12 },
  {
    id: "it",
    name: "Отдел информационно-технического сопровождения",
    label: "Отдел ИТ-сопровождения",
    count: 9,
  },
];
export type Unit = (typeof units)[number];
