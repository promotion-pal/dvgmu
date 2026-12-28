import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/shared/ui/button";

interface CalendarPickerProps {
  value: string;
  onChange: (value: string) => void;
  min?: string;
  max?: string;
  disabledDates?: string[];
  label?: string;
  wide?: boolean;
}

const weekdays = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];

function parseDate(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function formatDate(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function monthStart(value: string) {
  const date = value ? parseDate(value) : new Date();
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

export function CalendarPicker({ value, onChange, min, max, disabledDates = [], label = "Дата", wide = false }: CalendarPickerProps) {
  const [month, setMonth] = useState(() => monthStart(value || min || formatDate(new Date())));
  const days = useMemo(() => {
    const firstDay = new Date(month.getFullYear(), month.getMonth(), 1);
    const offset = (firstDay.getDay() + 6) % 7;
    const count = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
    return Array.from({ length: offset + count }, (_, index) => index < offset ? null : new Date(month.getFullYear(), month.getMonth(), index - offset + 1));
  }, [month]);
  const monthLabel = new Intl.DateTimeFormat("ru-RU", { month: "long", year: "numeric" }).format(month);

  return (
    <section aria-label={label} className={`w-full ${wide ? "max-w-none p-0" : "mx-auto max-w-sm rounded-xl border border-slate-200 bg-white p-3"}`}>
      <header className="mb-3 flex items-center justify-between gap-3">
        <Button type="button" variant="outline" size="icon" className="size-9 shrink-0 rounded-xl border-slate-200 bg-white text-slate-700 shadow-sm hover:bg-slate-50" aria-label="Предыдущий месяц" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}><ChevronLeft aria-hidden="true" className="size-4" /></Button>
        <h3 className="m-0 text-center text-base font-semibold capitalize text-slate-900 sm:text-lg">{monthLabel}</h3>
        <Button type="button" variant="outline" size="icon" className="size-9 shrink-0 rounded-xl border-slate-200 bg-white text-slate-700 shadow-sm hover:bg-slate-50" aria-label="Следующий месяц" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}><ChevronRight aria-hidden="true" className="size-4" /></Button>
      </header>
      <div className="grid grid-cols-7 gap-1 text-center text-[0.7rem] font-semibold uppercase tracking-wide text-slate-400 sm:text-xs">{weekdays.map((day) => <span className="py-2" key={day}>{day}</span>)}</div>
      <div className="grid grid-cols-7 gap-1.5">
        {days.map((day, index) => {
          if (!day) return <span aria-hidden="true" key={`blank-${index}`} />;
          const key = formatDate(day);
          const occupied = disabledDates.includes(key);
          const disabled = occupied || Boolean((min && key < min) || (max && key > max));
          const selected = value === key;
          return <button type="button" key={key} disabled={disabled} aria-pressed={selected} aria-label={`${new Intl.DateTimeFormat("ru-RU", { dateStyle: "long" }).format(day)}${occupied ? ", этаж уже занят" : ""}`} title={occupied ? "На этом этаже уже есть дежурный" : undefined} onClick={() => onChange(key)} className={`grid ${wide ? "aspect-square h-auto min-h-9" : "h-9"} place-items-center rounded-xl text-sm transition focus-visible:outline-2 focus-visible:outline-blue-700 disabled:cursor-not-allowed ${selected ? "bg-blue-700 font-semibold text-white shadow-sm shadow-blue-900/15" : occupied ? "bg-amber-50 font-medium text-amber-800 line-through" : disabled ? "text-slate-300" : "text-slate-700 hover:bg-slate-100"}`}>{day.getDate()}</button>;
        })}
      </div>
      <div className="mt-4 flex flex-wrap gap-x-4 gap-y-2 border-t border-slate-100 pt-3 text-xs text-slate-600">
        <span className="inline-flex items-center gap-2"><i className="size-2.5 rounded-full bg-blue-700" />Выбрано</span>
        <span className="inline-flex items-center gap-2"><i className="size-2.5 rounded-full bg-amber-300" />Этаж занят</span>
        <span className="inline-flex items-center gap-2"><i className="size-2.5 rounded-full border border-slate-300 bg-white" />Свободно</span>
      </div>
    </section>
  );
}
