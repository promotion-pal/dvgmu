import type { Document, Row, Slip } from "./model";

export const employee = "Соколова Анна";
export const months = [9, 10, 11, 12] as const;
export const scenarios = {
  regular: "Два актуальных листка",
  revoked: "Первый листок отозван",
  updated: "Опубликовано исправление",
  missing: "Сумма не передана",
  delayed: "Задержка обмена с 1С",
  awaiting: "Листок ещё не получен",
  pending: "Листок ещё не сформирован",
};
export type Scenario = keyof typeof scenarios;
const primaryJob = "Основная работа";
const internal = "Работа по совместительству в ДВГМУ";
function salaryRows(amount: number, supplement: number, days: number, hours: number, part = ""): Row[] {
  const prefix = part === internal ? "internal" : "primary";
  const paid = days + " дн.";
  return [
    { id: prefix + "-salary", label: "Должностной оклад", amount, days, hours, paid, part },
    { id: prefix + "-regional", label: "Районный коэффициент", amount: supplement, paid, part },
    { id: prefix + "-allowance", label: "Дальневосточная надбавка", amount: supplement, paid, part },
  ];
}
function assistant(month: 9 | 10 | 11): Slip {
  const days = { 9: 26, 10: 27, 11: 24 }[month];
  const hours = { 9: 156, 10: 162, 11: 143 }[month];
  const received = { 9: "08.10.2026", 10: "09.11.2026", 11: "02.12.2026" }[month];
  const advanceDate = { 9: "25.09.2026", 10: "23.10.2026", 11: "25.11.2026" }[month];
  return {
    id: "А-" + month + "26",
    month,
    ver: 1,
    received,
    formed: received,
    job: "Ассистент",
    department: "Кафедра сестринского дела с курсом социальных дисциплин",
    salary: 3000000,
    income: { 9: 43200000, 10: 49800000, 11: 55800000 }[month],
    incomePeriod: {
      9: "Январь – сентябрь 2026",
      10: "Январь – октябрь 2026",
      11: "Январь – ноябрь 2026",
    }[month],
    before: 0,
    after: 0,
    due: 3220000,
    add: 6000000,
    take: 780000,
    paid: 2000000,
    rows: {
      add: [
        ...salaryRows(3000000, 900000, days, hours, primaryJob),
        ...salaryRows(750000, 225000, days, hours / 4, internal),
      ],
      take: [{ id: "tax", label: "НДФЛ", amount: 780000 }],
      paid: [
        {
          id: "advance",
          label: "За первую половину месяца",
          amount: 2000000,
          note: "Банк, ведомость № 410 от " + advanceDate,
        },
      ],
    },
  };
}
function secondJob(): Slip {
  return {
    id: "Б-1126",
    month: 11,
    ver: 1,
    received: "02.12.2026",
    job: "Оператор ЭВМ",
    department: "Отдел информационно-технического сопровождения",
    salary: 1200000,
    before: 0,
    after: 0,
    due: 1032055,
    add: 2115055,
    take: 275000,
    paid: 808000,
    rows: {
      add: [
        ...salaryRows(1200000, 360000, 20, 80),
        {
          id: "order-91",
          label: "Доплата за расширение зоны обслуживания",
          amount: 195055,
          note: "Приказ № 91 от 02.11.2026",
        },
      ],
      take: [{ id: "tax", label: "НДФЛ", amount: 275000 }],
      paid: [
        {
          id: "advance",
          label: "За первую половину месяца",
          amount: 808000,
          note: "Банк, ведомость № 412 от 25.11.2026",
        },
      ],
    },
  };
}
export function documents(month: number, state: Scenario): Document[] {
  if (month !== 9 && month !== 10 && month !== 11) return [];
  const first = assistant(month);
  if (month === 9) {
    first.rows.paid.push({
      id: "balance",
      label: "Зарплата за месяц",
      amount: 3220000,
      note: "Банк, ведомость № 580 от 08.10.2026",
    });
    first.paid = 5220000;
    first.due = 0;
    return [first];
  }
  if (month === 10) {
    const items = [
      "Подготовка методических материалов для практических занятий",
      "Разработка оценочных заданий по сестринскому делу",
      "Проведение дополнительных консультаций для студентов",
      "Организация практики на клинических базах университета",
      "Руководство студенческим научным кружком",
      "Обновление электронного курса по основам сестринского дела",
    ];
    first.rows.add.splice(
      3,
      0,
      ...items.map((note, i) => ({
        id: "order-" + (81 + i),
        label: "Стимулирующая выплата",
        part: primaryJob,
        amount: 100000,
        note: note + " · приказ № " + (81 + i),
      })),
    );
    first.add = 6600000;
    first.take = first.rows.take[0].amount = 858000;
    first.due = 3742000;
    return [first];
  }
  if (state === "revoked") {
    return [
      { id: first.id, month, revoked: true, job: first.job, department: first.department },
      secondJob(),
    ];
  }
  if (state === "updated") {
    first.ver = 2;
    first.updated = first.received = "03.12.2026";
    first.rows.add.splice(3, 0, {
      id: "order-98",
      label: "Стимулирующая выплата",
      part: primaryJob,
      amount: 300000,
      change: "Добавлено",
      note: "Уточнение по приказу № 98 от 30.11.2026",
    });
    first.add = 6300000;
    first.take = first.rows.take[0].amount = 819000;
    first.rows.take[0].change = "Изменено";
    first.due = 3481000;
    first.income = 56100000;
  }
  if (state === "missing") {
    first.add = first.rows.add[5].amount = first.due = null;
    first.income = undefined;
  }
  return [first, secondJob()];
}
