import { ClipboardCheck, ChevronRight, X } from "lucide-react";
import { sessionCountTitle, inputClass } from "./testing.utils";
import type { DatePreset } from "./testing-filters";
import {
  educationCoursesByFaculty,
  educationFacultyOptions,
  educationCourseTitle,
} from "@/features/campus/widgets/education/education.catalog";
import type { UserStudentFaculty } from "@fesmu/contract/mdm/enum/user.enum_pb";
import type { ReactNode } from "react";

export function ExamSectionCard({
  title,
  description,
  count,
  countLabel = "тестов",
  onClick,
}: {
  title: string;
  description: string;
  count: number;
  countLabel?: "тестов" | "сессий";
  onClick: () => void;
}) {
  return (
    <button
      className="group flex min-h-20 items-center gap-2.5 rounded-xl border border-border bg-card p-3 text-left transition hover:border-violet-300 dark:hover:border-violet-800 hover:bg-violet-50/40 dark:hover:bg-violet-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-600"
      onClick={onClick}
      type="button"
    >
      <ClipboardCheck aria-hidden="true" className="size-4 shrink-0 text-violet-700 dark:text-violet-300" />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold text-foreground">{title}</span>
        <span className="mt-0.5 block text-xs text-muted-foreground">{description}</span>
      </span>
      <span className="shrink-0 text-xs text-muted-foreground">
        {countLabel === "сессий" ? sessionCountTitle(count) : `${count} тестов`}
      </span>
      <ChevronRight
        aria-hidden="true"
        className="size-4 shrink-0 text-muted-foreground transition group-hover:translate-x-0.5 group-hover:text-violet-700 dark:group-hover:text-violet-300"
      />
    </button>
  );
}

export function TestListFilters({
  faculty,
  course,
  sort,
  datePreset,
  dateFrom,
  dateTo,
  onFacultyChange,
  onCourseChange,
  onSortChange,
  onDatePresetChange,
  onDateFromChange,
  onDateToChange,
}: {
  faculty: string;
  course: string;
  sort: "newest" | "oldest";
  datePreset: DatePreset;
  dateFrom: string;
  dateTo: string;
  onFacultyChange: (value: string) => void;
  onCourseChange: (value: string) => void;
  onSortChange: (value: "newest" | "oldest") => void;
  onDatePresetChange: (value: DatePreset) => void;
  onDateFromChange: (value: string) => void;
  onDateToChange: (value: string) => void;
}) {
  return (
    <section aria-label="Фильтры тестов" className="flex flex-wrap items-end gap-2">
      <EducationFilterSelects
        faculty={faculty}
        course={course}
        onFacultyChange={(value) => {
          onFacultyChange(value);
          onCourseChange("all");
        }}
        onCourseChange={onCourseChange}
      />
      <DateRangeControl
        preset={datePreset}
        dateFrom={dateFrom}
        dateTo={dateTo}
        onPresetChange={onDatePresetChange}
        onDateFromChange={onDateFromChange}
        onDateToChange={onDateToChange}
        label="Дата создания"
      />
      <label className="w-36 space-y-1.5 text-xs font-medium text-muted-foreground">
        Порядок
        <select
          aria-label="Сортировка по дате создания"
          className={`${inputClass} h-9 !w-full px-2.5 text-xs`}
          value={sort}
          onChange={(event) => onSortChange(event.target.value as "newest" | "oldest")}
        >
          <option value="newest">Сначала новые</option>
          <option value="oldest">Сначала старые</option>
        </select>
      </label>
    </section>
  );
}

export function EducationFilterSelects({
  faculty,
  course,
  onFacultyChange,
  onCourseChange,
}: {
  faculty: string;
  course: string;
  onFacultyChange: (value: string) => void;
  onCourseChange: (value: string) => void;
}) {
  const availableCourses =
    faculty === "all"
      ? [...new Set(Object.values(educationCoursesByFaculty).flatMap((values) => values ?? []))]
      : (educationCoursesByFaculty[Number(faculty) as UserStudentFaculty] ?? []);
  return (
    <>
      <label className="w-56 space-y-1.5 text-xs font-medium text-muted-foreground">
        Факультет
        <select
          aria-label="Фильтр по факультету"
          className={`${inputClass} h-9 !w-full px-2.5 text-xs`}
          value={faculty}
          onChange={(event) => onFacultyChange(event.target.value)}
        >
          <option value="all">Все факультеты</option>
          {educationFacultyOptions.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
      <label className="w-32 space-y-1.5 text-xs font-medium text-muted-foreground">
        Курс
        <select
          aria-label="Фильтр по курсу"
          className={`${inputClass} h-9 !w-full px-2.5 text-xs`}
          value={course}
          onChange={(event) => onCourseChange(event.target.value)}
        >
          <option value="all">Все курсы</option>
          {availableCourses.map((value) => (
            <option key={value} value={value}>
              {educationCourseTitle(value)}
            </option>
          ))}
        </select>
      </label>
    </>
  );
}

function DateRangeControl({
  preset,
  dateFrom,
  dateTo,
  onPresetChange,
  onDateFromChange,
  onDateToChange,
  label,
}: {
  preset: DatePreset;
  dateFrom: string;
  dateTo: string;
  onPresetChange: (value: DatePreset) => void;
  onDateFromChange: (value: string) => void;
  onDateToChange: (value: string) => void;
  label: string;
}) {
  return (
    <fieldset className="m-0 min-w-0 border-0 p-0">
      <legend className="mb-1.5 text-xs font-medium text-muted-foreground">{label}</legend>
      <div className="flex flex-wrap items-end gap-1.5">
        <select
          aria-label={label}
          className={`${inputClass} h-9 !w-40 px-2.5 text-xs`}
          value={preset}
          onChange={(event) => onPresetChange(event.target.value as DatePreset)}
        >
          <option value="all">Весь период</option>
          <option value="today">Сегодня</option>
          <option value="tomorrow">Завтра</option>
          <option value="week">7 дней</option>
          <option value="custom">Свои даты</option>
        </select>
        {preset === "custom" && (
          <>
            <label className="flex h-9 items-center gap-1 text-xs text-muted-foreground">
              С{" "}
              <input
                aria-label="Дата начала периода"
                className="h-9 w-32 rounded-lg border border-border bg-card px-2 text-xs text-foreground"
                max={dateTo || undefined}
                type="date"
                value={dateFrom}
                onChange={(event) => onDateFromChange(event.target.value)}
              />
            </label>
            <label className="flex h-9 items-center gap-1 text-xs text-muted-foreground">
              По{" "}
              <input
                aria-label="Дата окончания периода"
                className="h-9 w-32 rounded-lg border border-border bg-card px-2 text-xs text-foreground"
                min={dateFrom || undefined}
                type="date"
                value={dateTo}
                onChange={(event) => onDateToChange(event.target.value)}
              />
            </label>
          </>
        )}
      </div>
    </fieldset>
  );
}

export function SessionTimeBlock({
  label,
  value,
  compact = false,
}: {
  label: string;
  value: string;
  compact?: boolean;
}) {
  return (
    <div
      className={`flex min-w-0 items-baseline justify-between gap-2 border-b border-border py-1 last:border-0 ${compact ? "text-xs" : "text-sm"}`}
    >
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <strong className="min-w-0 break-words text-right font-medium text-foreground">{value}</strong>
    </div>
  );
}

export function TabButton({
  active,
  children,
  onClick,
  disabled = false,
}: {
  active: boolean;
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      aria-selected={active}
      className={`rounded-lg px-3 py-2 text-sm font-medium transition ${active ? "bg-blue-50 dark:bg-blue-950 text-blue-700 dark:text-blue-300" : "text-muted-foreground hover:bg-muted"} ${disabled ? "cursor-not-allowed opacity-50" : ""}`}
      disabled={disabled}
      onClick={onClick}
      role="tab"
      type="button"
    >
      {children}
    </button>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1.5 block text-xs font-medium text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

export function KPI({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-card px-3 py-2">
      <span className="block text-xs text-muted-foreground">{label}</span>
      <strong className="mt-1 block text-base text-foreground">{value}</strong>
    </div>
  );
}

export function EmptyPanel({ title, description }: { title: string; description: string }) {
  return (
    <div className="rounded-xl bg-card px-4 py-6 text-center">
      <h2 className="m-0 text-sm font-semibold text-foreground">{title}</h2>
      <p className="mb-0 mt-1 text-xs text-muted-foreground">{description}</p>
    </div>
  );
}

export function Notice({
  tone,
  children,
  onClose,
}: {
  tone: "success" | "error";
  children: string;
  onClose: () => void;
}) {
  return (
    <div
      className={`flex items-start justify-between gap-3 rounded-xl border px-4 py-3 text-sm ${tone === "success" ? "border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-200" : "border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950 text-red-800 dark:text-red-200"}`}
      role="status"
    >
      <span>{children}</span>
      <button
        aria-label="Закрыть сообщение"
        className="opacity-70 hover:opacity-100"
        onClick={onClose}
        type="button"
      >
        <X className="size-4" />
      </button>
    </div>
  );
}
