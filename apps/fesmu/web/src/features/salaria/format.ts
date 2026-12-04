export type Money = number | null; // integer kopecks; null means the amount was not supplied
export const titles = {
  add: "Начислено",
  take: "Удержано",
  due: "К выплате",
  paid: "Выплачено",
} as const;

const rubles = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const money = (value?: Money) =>
  value == null ? "Нет данных" : rubles.format(value / 100) + " ₽";

export function period(month: number, short = false, year = 2026) {
  const name = new Date(2026, month - 1).toLocaleString("ru-RU", { month: short ? "short" : "long" });
  return (short ? name : name[0].toUpperCase() + name.slice(1)) + " " + year;
}
