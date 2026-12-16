import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, X } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { Pagination } from "@/shared/components/pagination/pagination";
import { testingLocale, useTestingLanguage } from "@/widgets/test/testing-i18n";
import { dateInputValue, formatSessionDate } from "./testing.utils";


export function TestingPagination(props: Omit<ComponentProps<typeof Pagination>, "labels">) {
  const { tr } = useTestingLanguage();
  return <Pagination {...props} labels={{
    navigation: tr("Постраничная навигация"), shown: tr("Показано"), of: tr("из"),
    perPage: tr("На странице"), pageSize: tr("Количество записей на странице"),
    previous: tr("Предыдущая"), next: tr("Следующая"),
  }} />;
}

export function TabButton({ active, children, onClick, disabled = false }: { active: boolean; children: ReactNode; onClick: () => void; disabled?: boolean }) {
  return <button aria-selected={active} className={`rounded-lg px-3 py-2 text-sm font-medium transition ${active ? "bg-blue-50 text-blue-700" : "text-slate-600 hover:bg-slate-50"} ${disabled ? "cursor-not-allowed opacity-50" : ""}`} disabled={disabled} onClick={onClick} role="tab" type="button">{children}</button>;
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  const { tr } = useTestingLanguage();
  return <label className="block min-w-0"><span className="mb-1.5 block text-xs font-medium text-slate-600">{tr(label)}</span>{children}</label>;
}

export function TimePicker({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  const { tr } = useTestingLanguage();
  const rootRef = useRef<HTMLDivElement>(null);
  const hourListRef = useRef<HTMLDivElement>(null);
  const minuteListRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const selectedHour = value ? Number(value.slice(0, 2)) : null;
  const selectedMinute = value ? Number(value.slice(3, 5)) : null;
  const initialHour = selectedHour ?? new Date().getHours();
  const initialMinute = selectedMinute ?? 0;
  const hours = Array.from({ length: 24 }, (_, index) => index);
  const minutes = Array.from({ length: 60 }, (_, index) => index);

  useEffect(() => {
    if (!open) return;
    const closeOnOutsideClick = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    const frame = requestAnimationFrame(() => {
      const center = (list: HTMLDivElement | null, index: number) => {
        if (!list) return;
        const rowHeight = 36;
        list.scrollTop = Math.max(0, index * rowHeight - (list.clientHeight - rowHeight) / 2);
      };
      center(hourListRef.current, initialHour);
      center(minuteListRef.current, initialMinute);
    });
    document.addEventListener("mousedown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("mousedown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open, initialHour, initialMinute]);

  const selectHour = (hour: number) => onChange(`${String(hour).padStart(2, "0")}:${String(selectedMinute ?? 0).padStart(2, "0")}`);
  const selectMinute = (minute: number) => onChange(`${String(selectedHour ?? initialHour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`);
  const optionClass = (selected: boolean) => `flex h-9 w-full shrink-0 items-center justify-center rounded-md text-sm tabular-nums transition ${selected ? "bg-blue-700 font-semibold text-white" : "text-slate-700 hover:bg-blue-50"}`;

  return <div className="relative min-w-0" ref={rootRef}>
    <span className="mb-1.5 block text-xs font-medium text-slate-600">{label}</span>
    <button aria-expanded={open} aria-haspopup="dialog" aria-label={label + (value ? ": " + value : ": " + tr("Выберите время"))} className={`${inputClass} flex items-center justify-between text-left`} type="button" onClick={() => setOpen((current) => !current)}>
      <span className={value ? "text-slate-800 tabular-nums" : "text-slate-500"}>{value || tr("Выберите время")}</span>
      <span aria-hidden="true" className="ml-3 text-slate-400">▾</span>
    </button>
    {open && <div aria-label={tr`${label}: выбор времени`} className="absolute left-0 top-[calc(100%+0.5rem)] z-50 w-[min(18rem,calc(100vw-2rem))] rounded-xl border border-slate-200 bg-white p-3 shadow-lg" role="dialog">
      <div className="mb-2 grid grid-cols-2 gap-2 text-center text-xs font-medium text-slate-500"><span>{tr("Часы")}</span><span>{tr("Минуты")}</span></div>
      <div className="grid grid-cols-2 gap-2">
        <div aria-label={tr("Часы")} className="h-40 snap-y overflow-y-auto rounded-lg bg-slate-50 p-1" ref={hourListRef} role="listbox">
          {hours.map((hour) => <button aria-label={tr`${String(hour).padStart(2, "0")} часов`} aria-selected={selectedHour === hour} className={optionClass((selectedHour ?? initialHour) === hour)} key={hour} role="option" type="button" onClick={() => selectHour(hour)}>{String(hour).padStart(2, "0")}</button>)}
        </div>
        <div aria-label={tr("Минуты")} className="h-40 snap-y overflow-y-auto rounded-lg bg-slate-50 p-1" ref={minuteListRef} role="listbox">
          {minutes.map((minute) => <button aria-label={tr`${String(minute).padStart(2, "0")} минут`} aria-selected={selectedMinute === minute} className={optionClass((selectedMinute ?? initialMinute) === minute)} key={minute} role="option" type="button" onClick={() => selectMinute(minute)}>{String(minute).padStart(2, "0")}</button>)}
        </div>
      </div>
    </div>}
  </div>;
}
export function SessionDatePicker({ label, value, min, onChange }: { label: string; value: string; min?: string; onChange: (value: string) => void }) {
  const { tr } = useTestingLanguage();
  const rootRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(() => startOfCalendarMonth(parseCalendarDate(value) ?? parseCalendarDate(min) ?? new Date()));
  const today = dateInputValue(new Date());
  const tomorrowDate = new Date();
  tomorrowDate.setDate(tomorrowDate.getDate() + 1);
  const tomorrow = dateInputValue(tomorrowDate);
  const firstDay = new Date(month.getFullYear(), month.getMonth(), 1);
  const leadingDays = (firstDay.getDay() + 6) % 7;
  const daysInMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const calendarDays = Array.from({ length: leadingDays + daysInMonth }, (_, index) => index < leadingDays ? null : new Date(month.getFullYear(), month.getMonth(), index - leadingDays + 1));
  const monthLabel = new Intl.DateTimeFormat(testingLocale(), { month: "long", year: "numeric" }).format(month);
  const currentMonthKey = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, "0")}`;
  const minMonthKey = min?.slice(0, 7);

  useEffect(() => {
    if (!open) return;
    const closeOnOutsideClick = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("mousedown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  const selectDate = (date: Date) => {
    onChange(dateInputValue(date));
    setMonth(startOfCalendarMonth(date));
    setOpen(false);
  };

  return <Field label={label}>
    <div className="relative" ref={rootRef}>
      <Button aria-expanded={open} aria-haspopup="dialog" className={`${inputClass} justify-start gap-2 text-left font-normal`} type="button" variant="outline" onClick={() => setOpen((current) => !current)}>
        <CalendarDays aria-hidden="true" className="size-4 shrink-0 text-slate-500" />
        <span className={value ? "truncate text-slate-800" : "truncate text-slate-500"}>{value ? formatSessionDate(parseCalendarDate(value) ?? new Date()) : tr("Выберите дату")}</span>
      </Button>
      {open && <div aria-label={tr("Выбор даты сессии")} className="absolute left-0 top-[calc(100%+0.5rem)] z-40 w-[min(20rem,calc(100vw-2.5rem))] rounded-xl border border-slate-200 bg-white p-3 shadow-lg" role="dialog">
        <div className="mb-3 flex gap-2">
          <Button className={`h-8 flex-1 ${value === today ? "border-blue-200 bg-blue-50 text-blue-700" : "text-slate-700"}`} size="sm" type="button" variant="outline" onClick={() => selectDate(parseCalendarDate(today) ?? new Date())}>{tr("Сегодня")}</Button>
          <Button className={`h-8 flex-1 ${value === tomorrow ? "border-blue-200 bg-blue-50 text-blue-700" : "text-slate-700"}`} size="sm" type="button" variant="outline" onClick={() => selectDate(parseCalendarDate(tomorrow) ?? tomorrowDate)}>{tr("Завтра")}</Button>
        </div>
        <div className="mb-2 flex items-center justify-between gap-2">
          <Button aria-label={tr("Предыдущий месяц")} className="size-8" disabled={Boolean(minMonthKey && currentMonthKey <= minMonthKey)} size="icon-sm" type="button" variant="ghost" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}><ChevronLeft aria-hidden="true" className="size-4" /></Button>
          <h4 className="m-0 text-sm font-semibold capitalize text-slate-800">{monthLabel}</h4>
          <Button aria-label={tr("Следующий месяц")} className="size-8" size="icon-sm" type="button" variant="ghost" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}><ChevronRight aria-hidden="true" className="size-4" /></Button>
        </div>
        <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-medium text-slate-500">{Array.from({ length: 7 }, (_, index) => new Intl.DateTimeFormat(testingLocale(), { weekday: "short" }).format(new Date(2024, 0, index + 1))).map((weekday, index) => <span className="py-1" key={index}>{weekday}</span>)}</div>
        <div className="grid grid-cols-7 gap-1">
          {calendarDays.map((date, index) => {
            if (!date) return <span aria-hidden="true" className="h-9" key={`blank-${index}`} />;
            const key = dateInputValue(date);
            const selected = key === value;
            return <button aria-pressed={selected} className={`grid h-9 place-items-center rounded-lg text-sm transition focus-visible:outline-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:text-slate-300 ${selected ? "bg-blue-700 font-semibold text-white" : "text-slate-700 hover:bg-blue-50"}`} disabled={Boolean(min && key < min)} key={key} onClick={() => selectDate(date)} type="button">{date.getDate()}</button>;
          })}
        </div>
      </div>}
    </div>
  </Field>;
}

function parseCalendarDate(value?: string) {
  if (!value) return null;
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day);
}
function startOfCalendarMonth(date: Date) { return new Date(date.getFullYear(), date.getMonth(), 1); }
export function KPI({ label, value }: { label: string; value: string }) {
  const { tr } = useTestingLanguage();
  return <div className="rounded-lg bg-white px-3 py-2"><span className="block text-xs text-slate-500">{tr(label)}</span><strong className="mt-1 block text-base text-slate-900">{value}</strong></div>;
}

export function EmptyPanel({ title, description }: { title: string; description: string }) {
  const { tr } = useTestingLanguage();
  return <div className="rounded-xl bg-white px-4 py-6 text-center"><h2 className="m-0 text-sm font-semibold text-slate-900">{tr(title)}</h2><p className="mb-0 mt-1 text-xs text-slate-500">{tr(description)}</p></div>;
}

export function questionNumber(index: number, padded: boolean) {
  const value = String(index + 1);
  return padded ? value.padStart(3, "0") : value;
}

export function Notice({ tone, children, onClose }: { tone: "success" | "error"; children: string; onClose: () => void }) {
  const { tr } = useTestingLanguage();
  return <div className={`flex items-start justify-between gap-3 rounded-xl border px-4 py-3 text-sm ${tone === "success" ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-red-200 bg-red-50 text-red-800"}`} role="status"><span>{tr(children)}</span><button aria-label={tr("Закрыть сообщение")} className="opacity-70 hover:opacity-100" onClick={onClose} type="button"><X className="size-4" /></button></div>;
}

export const inputClass = "h-10 w-full min-w-0 rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-800 outline-none transition focus:border-blue-600 focus:ring-2 focus:ring-blue-100 disabled:opacity-50";
