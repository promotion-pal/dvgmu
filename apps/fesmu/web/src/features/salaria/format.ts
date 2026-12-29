export type Money = number | null; // integer kopecks; null means the amount was not supplied
export const titles = {
  add: "Начислено",
  take: "Удержано",
  payout: "К выплате по листку",
  due: "Осталось выплатить",
  paid: "Выплачено",
} as const;
export const paidInFullLabel = "Выплачено полностью";

const rubles = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const wholeRubles = new Intl.NumberFormat("ru-RU");
export function money(value?: Money | bigint) {
  if (value == null) return "Нет данных";
  if (typeof value === "number") return rubles.format(value / 100) + " ₽";
  const absolute = value < 0n ? -value : value;
  const kopecks = String(absolute % 100n).padStart(2, "0");
  return `${value < 0n ? "-" : ""}${wholeRubles.format(absolute / 100n)},${kopecks} ₽`;
}

export function period(month: number, short = false, year = 2026) {
  const name = new Date(2026, month - 1).toLocaleString("ru-RU", { month: short ? "short" : "long" });
  return (short ? name : name[0].toUpperCase() + name.slice(1)) + " " + year;
}
