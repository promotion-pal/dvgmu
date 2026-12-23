import { useState } from "react";
import type { UserRound } from "lucide-react";
import type { StudentRow } from "./education.types";
import { educationFacultyLabels, educationFacultyOptionLabels } from "./education.catalog";
import { educationDisciplineCatalog } from "./education.disciplines.data";
import { attendanceLabels, attendanceTone, isMissed, reasonLabels } from "./education.fn";
import { CommonSearchInput } from "@/shared/components/filter";
import { Card } from "@/shared/ui/card";

export function StudentTableRow({
  student,
  selected,
  onSelect,
}: {
  student: StudentRow;
  selected: boolean;
  onSelect: () => void;
}) {
  const grades = student.records
    .map((record) => record.grade)
    .filter((grade) => grade >= 2 && grade <= 5);
  const average = grades.length
    ? (grades.reduce((sum, grade) => sum + grade, 0) / grades.length).toFixed(1)
    : "—";
  const absences = student.records.filter((record) => isMissed(record.attendance));
  const mainReason = Object.entries(reasonLabels)
    .map(([reason, label]) => ({
      label,
      count: absences.filter((record) => record.reason === Number(reason)).length,
    }))
    .sort((a, b) => b.count - a.count)[0];
  return (
    <tr
      onClick={onSelect}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onSelect();
        }
      }}
      tabIndex={0}
      aria-selected={selected}
      className={`cursor-pointer border-b last:border-0 ${selected ? "bg-blue-50 dark:bg-blue-950" : "portal-action-row"}`}
    >
      <td className="px-4 py-3">
        <div className="font-medium text-foreground">{student.name}</div>
        <div className="mt-0.5 text-xs text-muted-foreground">{student.faculty}</div>
      </td>
      <td className="px-3 py-3">{student.group}</td>
      <td className="px-3 py-3 font-semibold text-violet-700 dark:text-violet-300">{average}</td>
      <td className="px-3 py-3">
        <span
          className={`rounded-full px-2 py-1 text-xs font-semibold ${absences.length ? "bg-rose-50 dark:bg-rose-950 text-rose-700 dark:text-rose-300" : "bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300"}`}
        >
          {absences.length}
        </span>
      </td>
      <td className="px-3 py-3 text-xs text-muted-foreground">
        {!student.records.length ? "Нет записей" : mainReason?.count ? mainReason.label : "Нет пропусков"}
      </td>
    </tr>
  );
}

export function StudentDetail({ student }: { student: StudentRow }) {
  const grades = student.records
    .map((record) => record.grade)
    .filter((grade) => grade >= 2 && grade <= 5);
  if (!student.records.length) {
    return (
      <Card className="p-4">
        <h2 className="font-semibold">{student.name} · группа {student.group}</h2>
        <p className="text-sm text-muted-foreground">В ведомости пока нет записей.</p>
      </Card>
    );
  }
  const subjectsSummary = [...new Set(student.records.map((record) => record.subject))].map(
    (subject) => {
      const records = student.records.filter((record) => record.subject === subject);
      const marks = records
        .map((record) => record.grade)
        .filter((grade) => grade >= 2 && grade <= 5);
      const absences = records.filter((record) => isMissed(record.attendance)).length;
      return {
        subject,
        teacher: [...new Set(records.map((record) => record.teacher).filter(Boolean))].join(", "),
        marks,
        average: marks.length
          ? (marks.reduce((sum, mark) => sum + mark, 0) / marks.length).toFixed(1)
          : "—",
        absences,
      };
    },
  );
  const entries = [...student.records].sort((a, b) => b.date.getTime() - a.date.getTime());
  return (
    <Card className="min-w-0 overflow-hidden p-0">
      <div className="border-b p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="m-0 text-lg font-semibold text-foreground">{student.name}</h2>
            <p className="mb-0 mt-1 text-sm text-muted-foreground">
              {student.faculty} · группа {student.group} · зачётная книжка {student.recordBook}
            </p>
          </div>
          <span className="rounded-xl bg-violet-50 dark:bg-violet-950 px-3 py-2 text-sm font-semibold text-violet-800 dark:text-violet-200">
            Средний балл:{" "}
            {grades.length
              ? (grades.reduce((sum, grade) => sum + grade, 0) / grades.length).toFixed(2)
              : "—"}
          </span>
        </div>
      </div>
      <div className="p-4 sm:p-5">
        <h3 className="m-0 text-sm font-semibold text-foreground">Оценки по предметам</h3>
        <div className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {subjectsSummary.map((item) => (
            <div key={item.subject} className="rounded-xl border border-border bg-muted p-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="m-0 text-sm font-semibold text-foreground">{item.subject}</p>
                  <p className="mb-0 mt-1 text-xs text-muted-foreground">{item.teacher}</p>
                </div>
                <span className="rounded-full bg-card px-2 py-1 text-sm font-semibold text-violet-700 dark:text-violet-300 ring-1 ring-border">
                  {item.average}
                </span>
              </div>
              <p className="mb-0 mt-2 text-xs text-muted-foreground">
                Оценок: {item.marks.length} · пропусков: {item.absences}
              </p>
              <div className="mt-2 flex flex-wrap gap-1">
                {item.marks.map((mark, index) => (
                  <span
                    key={`${mark}-${index}`}
                    className={`grid size-6 place-items-center rounded-full text-xs font-semibold ${mark <= 2 ? "bg-red-100 dark:bg-red-900 text-red-700 dark:text-red-300" : mark === 3 ? "bg-amber-100 dark:bg-amber-900 text-amber-800 dark:text-amber-200" : "bg-emerald-100 dark:bg-emerald-900 text-emerald-700 dark:text-emerald-300"}`}
                  >
                    {mark}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
        <h3 className="mb-0 mt-6 text-sm font-semibold text-foreground">Занятия и пропуски</h3>
        <div className="mt-3 space-y-2 md:hidden">
          {entries.map((record, index) => (
            <article
              key={`${record.subject}-${record.date.toISOString()}-${index}`}
              className="rounded-xl border border-border bg-muted p-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h4 className="m-0 break-words text-sm font-medium text-foreground">
                    {record.subject}
                  </h4>
                  <p className="mb-0 mt-0.5 text-xs text-muted-foreground">{record.teacher}</p>
                  {record.semester && <p className="text-xs">Семестр — {record.semester}</p>}
                </div>
                <span className="shrink-0 rounded-lg bg-card px-2 py-1 text-sm font-semibold text-violet-700 dark:text-violet-300">
                  {record.grade || "—"}
                </span>
              </div>
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-muted-foreground">
                  {record.date.getTime() > 0
                    ? record.date.toLocaleDateString("ru-RU", { timeZone: "UTC" })
                    : "Дата не указана"}
                </span>
                <span
                  className={`rounded-full px-2 py-1 text-[11px] font-medium ${attendanceTone(record.attendance)}`}
                >
                  {attendanceLabels[record.attendance] ?? "Статус не указан"}
                </span>
              </div>
              {isMissed(record.attendance) && (
                <p className="mb-0 mt-2 border-t pt-2 text-xs text-muted-foreground">
                  {reasonLabels[record.reason] ?? "Причина не указана"}
                </p>
              )}
              {record.note && <p className="mt-2 wrap-anywhere text-xs">{record.note}</p>}
            </article>
          ))}
        </div>
        <div className="mt-3 hidden max-h-[460px] overflow-auto rounded-xl border border-border md:block">
          <table className="w-full min-w-[700px] text-left text-sm">
            <thead className="sticky top-0 bg-muted text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-3 font-medium">Дата</th>
                <th className="px-3 py-3 font-medium">Предмет</th>
                <th className="px-3 py-3 font-medium">Оценка</th>
                <th className="px-3 py-3 font-medium">Посещение</th>
                <th className="px-3 py-3 font-medium">Причина</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((record, index) => (
                <tr
                  key={`${record.subject}-${record.date.toISOString()}-${index}`}
                  className="border-t"
                >
                  <td className="whitespace-nowrap px-3 py-2.5 text-muted-foreground">
                    {record.date.getTime() > 0 ? record.date.toLocaleDateString("ru-RU", { timeZone: "UTC" }) : "—"}
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="font-medium text-foreground">{record.subject}</div>
                    <div className="text-xs text-muted-foreground">{record.teacher}</div>
                    {record.semester && <div className="text-xs">Семестр — {record.semester}</div>}
                    {record.note && <div className="wrap-anywhere text-xs">{record.note}</div>}
                  </td>
                  <td className="px-3 py-2.5">{record.grade || "—"}</td>
                  <td className="px-3 py-2.5">
                    <span
                      className={`rounded-full px-2 py-1 text-xs font-medium ${attendanceTone(record.attendance)}`}
                    >
                      {attendanceLabels[record.attendance] ?? "Статус не указан"}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-muted-foreground">
                    {isMissed(record.attendance)
                      ? reasonLabels[record.reason] ?? "Причина не указана"
                      : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </Card>
  );
}

export function Metric({
  icon: Icon,
  label,
  value,
  suffix,
  tone,
}: {
  icon: typeof UserRound;
  label: string;
  value: string;
  suffix?: string;
  tone: "blue" | "violet" | "rose" | "emerald";
}) {
  const colors = {
    blue: "bg-blue-50 dark:bg-blue-950 text-blue-700 dark:text-blue-300",
    violet: "bg-violet-50 dark:bg-violet-950 text-violet-700 dark:text-violet-300",
    rose: "bg-rose-50 dark:bg-rose-950 text-rose-700 dark:text-rose-300",
    emerald: "bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300",
  }[tone];
  return (
    <Card
      style={{ flexDirection: "row", alignItems: "center" }}
      className="gap-2 p-3 sm:gap-3 sm:p-4"
    >
      <span className={`grid size-8 shrink-0 sm:size-10 place-items-center rounded-xl ${colors}`}>
        <Icon className="size-4 sm:size-5" />
      </span>
      <span className="min-w-0">
        <span className="block text-[11px] leading-4 text-muted-foreground sm:text-xs">{label}</span>
        <span className="mt-0.5 block text-lg font-semibold text-foreground sm:text-xl">
          {value}{" "}
          {suffix && (
            <small className="text-[10px] font-normal text-muted-foreground sm:text-xs">{suffix}</small>
          )}
        </span>
      </span>
    </Card>
  );
}

export function EducationDisciplineCatalog() {
  const [faculty, setFaculty] = useState("all");
  const [course, setCourse] = useState("all");
  const [query, setQuery] = useState("");
  const facultyCodes = [...new Set(educationDisciplineCatalog.map((entry) => entry.facultyCode))];
  const courses = [
    ...new Set(
      educationDisciplineCatalog
        .filter((entry) => faculty === "all" || String(entry.facultyCode) === faculty)
        .map((entry) => entry.course),
    ),
  ].sort((a, b) => a - b);
  const normalizedQuery = query.trim().toLocaleLowerCase("ru");
  const visible = educationDisciplineCatalog.filter(
    (entry) =>
      (faculty === "all" || String(entry.facultyCode) === faculty) &&
      (course === "all" || String(entry.course) === course) &&
      (!normalizedQuery || entry.subject.toLocaleLowerCase("ru").includes(normalizedQuery)),
  );

  return (
    <Card className="min-w-0 overflow-hidden p-0">
      <div className="border-b p-4 sm:p-5">
        <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="m-0 text-base font-semibold text-foreground">
              Дисциплины учебных планов
            </h2>
            <p className="mb-0 mt-1 text-xs text-muted-foreground">
              Список связан с факультетом и курсом по зимнему перечню.
            </p>
          </div>
          <span className="rounded-full bg-muted px-2.5 py-1 text-xs text-muted-foreground">
            {visible.length} {disciplineCountTitle(visible.length)}
          </span>
        </div>
        <div className="portal-filters grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-3">
          <label className="flex min-w-0 flex-col gap-1">
            <span className="text-xs font-medium text-muted-foreground">Факультет</span>
            <select
              value={faculty}
              onChange={(event) => {
                setFaculty(event.target.value);
                setCourse("all");
              }}
              aria-label="Фильтр дисциплин по факультету"
              className="min-w-0 w-full border border-input"
            >
              <option value="all">Все факультеты</option>
              {facultyCodes.map((code) => (
                <option key={code} value={code}>
                  {educationFacultyOptionLabels[code] ?? educationFacultyLabels[code] ?? "Факультет"}
                </option>
              ))}
            </select>
          </label>
          <label className="flex min-w-0 flex-col gap-1">
            <span className="text-xs font-medium text-muted-foreground">Курс</span>
            <select
              value={course}
              onChange={(event) => setCourse(event.target.value)}
              aria-label="Фильтр дисциплин по курсу"
              className="min-w-0 w-full border border-input"
            >
              <option value="all">Все курсы</option>
              {courses.map((value) => (
                <option key={value} value={value}>
                  {value} курс
                </option>
              ))}
            </select>
          </label>
          <CommonSearchInput
            value={query}
            onChange={setQuery}
            placeholder="Поиск дисциплины"
            className="w-full"
          />
        </div>
      </div>
      {visible.length ? (
        <div role="region" aria-label="Дисциплины учебных планов" tabIndex={0} className="max-h-[420px] overflow-auto @container">
          <table className="w-full text-left text-sm">
            <thead className="sticky top-0 bg-muted text-xs text-muted-foreground @max-[45rem]:sr-only">
              <tr>
                <th className="px-4 py-3 font-medium">Факультет и программа</th>
                <th className="px-3 py-3 font-medium">Курс · семестр</th>
                <th className="px-3 py-3 font-medium">Дисциплина</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((entry, index) => (
                <tr
                  key={`${entry.facultyCode}-${entry.course}-${entry.subject}-${index}`}
                  className="border-t @max-[45rem]:flex @max-[45rem]:flex-col @max-[45rem]:gap-1 @max-[45rem]:px-4 @max-[45rem]:py-3 @max-[45rem]:[&_td]:p-0"
                >
                  <td className="px-4 py-2.5 text-muted-foreground">
                    {educationFacultyOptionLabels[entry.facultyCode] ??
                      educationFacultyLabels[entry.facultyCode] ??
                      "Факультет"}
                  </td>
                  <td className="px-3 py-2.5 text-muted-foreground @min-[45rem]:whitespace-nowrap">
                    {entry.course} курс · {entry.semester} семестр
                  </td>
                  <td className="px-3 py-2.5 font-medium text-foreground @max-[45rem]:order-first">{entry.subject}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="m-0 p-5 text-sm text-muted-foreground">По выбранным фильтрам дисциплин нет.</p>
      )}
    </Card>
  );
}

function disciplineCountTitle(count: number) {
  const lastTwo = count % 100;
  const last = count % 10;
  return lastTwo >= 11 && lastTwo <= 14
    ? "дисциплин"
    : last === 1
      ? "дисциплина"
      : last >= 2 && last <= 4
        ? "дисциплины"
        : "дисциплин";
}
