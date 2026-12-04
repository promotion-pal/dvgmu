import {
  units,
  type Entry,
  type Unit,
  type Scenario,
  type Sample,
  type Snapshot,
  type RecordVersion,
} from "./model.ts";
import { latest } from "./aggregate.ts";
const lastNames = [
  "Селезнёв",
  "Ильин",
  "Волков",
  "Макаров",
  "Романов",
  "Захаров",
  "Никитин",
  "Сидоров",
  "Егоров",
  "Савельев",
  "Морозов",
  "Петров",
  "Ларин",
  "Зуев",
  "Смирнов",
  "Мартынов",
  "Белов",
  "Орлов",
  "Фёдоров",
  "Семенов",
  "Васильев",
  "Лукин",
  "Тихонов",
];
const firstNames = [
  "Михаил",
  "Елена",
  "Игорь",
  "Ольга",
  "Денис",
  "Мария",
  "Павел",
  "Юлия",
  "Олег",
  "Ирина",
  "Роман",
  "Алина",
];
function employeeName(index: number) {
  return (
    lastNames[index % lastNames.length] +
    (index % 2 ? "а" : "") +
    " " +
    firstNames[index % firstNames.length]
  );
}

// Вымышленные документы за 2026 год. Все денежные значения заданы в копейках.
function demoDocument(unit: Unit, month: number, index: number, extra = false): Entry {
  const key = units.indexOf(unit) * 23 + index;
  const jobs =
    unit.id === "it"
      ? ["Инженер", "Программист", "Оператор ЭВМ", "Системный администратор"]
      : ["Доцент", "Ассистент", "Старший преподаватель", "Профессор", "Лаборант"];
  const salary = extra
    ? 950000
    : ([47000, 32000, 38000, 57000, 29500][index % jobs.length] + (key % 7) * 830) * 100;
  const season = [3100, 5600, 8100, 6300, 11600, 17800, 3700, 1800, 8900, 10400, 14300];
  const bonus = extra ? 120055 : season[month - 1] * 100 + ((key * 413 + month * 12113) % 420000);
  const add = salary + 2 * Math.round(salary * 0.3) + bonus;
  const take = Math.round((add * 0.13) / 100) * 100;
  const advance = Math.round((add - take) * 0.45);
  return {
    month,
    unit: unit.id,
    person: "e" + key,
    name: employeeName(key),
    job: extra ? "Ассистент" : jobs[index % jobs.length],
    id: month + "-" + (100 + key) + (extra ? "с" : ""),
    ver: 1,
    add,
    take,
    due: add - take - advance,
    items: [
      { label: "Должностной оклад", amount: salary },
      { label: "Районный коэффициент", amount: Math.round(salary * 0.3) },
      { label: "Дальневосточная надбавка", amount: Math.round(salary * 0.3) },
      { label: "Стимулирующая выплата", amount: bonus },
    ],
  };
}
export function dataset(month: number, scenario: Scenario, sample: Sample): Snapshot {
  const waiting =
    month === 12 || (month === 11 && scenario === "waiting") || (month === 6 && scenario === "missing");
  if (waiting) return { docs: [], waiting: true };
  if (month === 11 && scenario === "zero") return { docs: [], waiting: false };
  const docs: RecordVersion[] = [];
  for (const unit of units) {
    const count = unit.count - (month < 4 ? 2 : month < 9 ? 1 : 0);
    for (let i = 0; i < count; i++) docs.push(demoDocument(unit, month, i));
    if (unit.id === "nursing") docs.push(demoDocument(unit, month, 0, true));
  }
  docs.push(...sample(month, scenario));
  return { docs: latest(docs).filter((d) => d.month === month), waiting: false };
}
