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

export function CalendarPicker({
  value,
  onChange,
  min,
  max,
  disabledDates = [],
  label = "Дата",
}: CalendarPickerProps) {
  const [month, setMonth] = useState(() => monthStart(value || min || formatDate(new Date())));
  const days = useMemo(() => {
    const firstDay = new Date(month.getFullYear(), month.getMonth(), 1);
    const offset = (firstDay.getDay() + 6) % 7;
    const count = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
    return Array.from({ length: offset + count }, (_, index) =>
      index < offset ? null : new Date(month.getFullYear(), month.getMonth(), index - offset + 1),
    );
  }, [month]);
  const monthLabel = new Intl.DateTimeFormat("ru-RU", { month: "long", year: "numeric" }).format(
    month,
  );

  return (
    <section
      aria-label={label}
      className="mx-auto w-full max-w-sm rounded-xl border border-border bg-card p-3"
    >
      <header className="mb-2 flex items-center justify-between gap-2">
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="size-8"
          aria-label="Предыдущий месяц"
          disabled={Boolean(min && month <= monthStart(min))}
          onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}
        >
          <ChevronLeft aria-hidden="true" className="size-4" />
        </Button>
        <h3 className="m-0 text-sm font-semibold capitalize text-foreground">{monthLabel}</h3>
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="size-8"
          aria-label="Следующий месяц"
          disabled={Boolean(max && month >= monthStart(max))}
          onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}
        >
          <ChevronRight aria-hidden="true" className="size-4" />
        </Button>
      </header>
      <div className="grid grid-cols-7 gap-1 text-center text-xs text-muted-foreground">
        {weekdays.map((day) => (
          <span className="py-1" key={day}>
            {day}
          </span>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-1">
        {days.map((day, index) => {
          if (!day) return <span aria-hidden="true" key={`blank-${index}`} />;
          const key = formatDate(day);
          const occupied = disabledDates.includes(key);
          const disabled = occupied || Boolean((min && key < min) || (max && key > max));
          const selected = value === key;
          return (
            <button
              type="button"
              key={key}
              disabled={disabled}
              aria-pressed={selected}
              aria-label={`${new Intl.DateTimeFormat("ru-RU", { dateStyle: "long" }).format(day)}${occupied ? ", этаж уже занят" : ""}`}
              title={occupied ? "На этом этаже уже есть дежурный" : undefined}
              onClick={() => onChange(key)}
              className={`grid h-9 place-items-center rounded-lg text-sm transition focus-visible:outline-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed ${selected ? "bg-blue-600 font-semibold text-white" : occupied ? "bg-amber-50 dark:bg-amber-950 font-medium text-amber-700 dark:text-amber-300 line-through" : disabled ? "text-muted-foreground" : "text-foreground hover:bg-blue-50 dark:hover:bg-blue-950"}`}
            >
              {day.getDate()}
            </button>
          );
        })}
      </div>
      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 border-t border-border pt-2 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <i className="size-2.5 rounded-sm bg-blue-600" />
          Выбрано
        </span>
        <span className="inline-flex items-center gap-1.5">
          <i className="size-2.5 rounded-sm bg-amber-100 dark:bg-amber-900" />
          Этаж занят
        </span>
        <span className="inline-flex items-center gap-1.5">
          <i className="size-2.5 rounded-sm border border-border bg-card" />
          Свободно
        </span>
      </div>
    </section>
  );
}
