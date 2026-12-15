import { useState } from "react";
import { UserRound } from "lucide-react";
import type { StudentRow } from "./education.types";
import { educationFacultyLabels, educationFacultyOptionLabels } from "./education.catalog";
import { educationDisciplineCatalog } from "./education.disciplines.data";
import { attendanceLabels, attendanceTone, isMissed, reasonLabels } from "./education.fn";
import { Card } from "@/features/campus/shared/ui/card";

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
        if (event.key === "Enter" || event.key === " ") onSelect();
      }}
      tabIndex={0}
      aria-selected={selected}
      className={`cursor-pointer border-b border-slate-100 last:border-0 hover:bg-blue-50/60 ${selected ? "bg-blue-50" : ""}`}
    >
      <td className="px-4 py-3">
        <div className="font-medium text-slate-900">{student.name}</div>
        <div className="mt-0.5 text-xs text-slate-400">{student.faculty}</div>
      </td>
      <td className="px-3 py-3">{student.group}</td>
      <td className="px-3 py-3 font-semibold text-violet-700">{average}</td>
      <td className="px-3 py-3">
        <span
          className={`rounded-full px-2 py-1 text-xs font-semibold ${absences.length ? "bg-rose-50 text-rose-700" : "bg-emerald-50 text-emerald-700"}`}
        >
          {absences.length}
        </span>
      </td>
      <td className="px-3 py-3 text-xs text-slate-600">
        {mainReason?.count ? mainReason.label : "Нет пропусков"}
      </td>
    </tr>
  );
}

export function StudentDetail({ student }: { student: StudentRow }) {
  const grades = student.records
    .map((record) => record.grade)
    .filter((grade) => grade >= 2 && grade <= 5);
  const subjectsSummary = [...new Set(student.records.map((record) => record.subject))].map(
    (subject) => {
      const records = student.records.filter((record) => record.subject === subject);
      const marks = records
        .map((record) => record.grade)
        .filter((grade) => grade >= 2 && grade <= 5);
      const absences = records.filter((record) => isMissed(record.attendance)).length;
      return {
        subject,
        teacher: records[0]?.teacher ?? "",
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
      <div className="border-b border-slate-100 p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="m-0 text-lg font-semibold text-slate-900">{student.name}</h2>
            <p className="mb-0 mt-1 text-sm text-slate-500">
              {student.faculty} · группа {student.group} · зачётная книжка {student.recordBook}
            </p>
          </div>
          <span className="rounded-xl bg-violet-50 px-3 py-2 text-sm font-semibold text-violet-800">
            Средний балл:{" "}
            {grades.length
              ? (grades.reduce((sum, grade) => sum + grade, 0) / grades.length).toFixed(2)
              : "—"}
          </span>
        </div>
      </div>
      <div className="p-4 sm:p-5">
        <h3 className="m-0 text-sm font-semibold text-slate-800">Оценки по предметам</h3>
        <div className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {subjectsSummary.map((item) => (
            <div key={item.subject} className="rounded-xl border border-slate-100 bg-slate-50 p-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="m-0 text-sm font-semibold text-slate-800">{item.subject}</p>
                  <p className="mb-0 mt-1 text-xs text-slate-500">{item.teacher}</p>
                </div>
                <span className="rounded-full bg-white px-2 py-1 text-sm font-semibold text-violet-700 ring-1 ring-slate-200">
                  {item.average}
                </span>
              </div>
              <p className="mb-0 mt-2 text-xs text-slate-500">
                Оценок: {item.marks.length} · пропусков: {item.absences}
              </p>
              <div className="mt-2 flex flex-wrap gap-1">
                {item.marks.map((mark, index) => (
                  <span
                    key={`${mark}-${index}`}
                    className={`grid size-6 place-items-center rounded-full text-xs font-semibold ${mark <= 2 ? "bg-red-100 text-red-700" : mark === 3 ? "bg-amber-100 text-amber-800" : "bg-emerald-100 text-emerald-700"}`}
                  >
                    {mark}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
        <h3 className="mb-0 mt-6 text-sm font-semibold text-slate-800">Занятия и пропуски</h3>
        <div className="mt-3 space-y-2 md:hidden">
          {entries.map((record, index) => (
            <article
              key={`${record.subject}-${record.date.toISOString()}-${index}`}
              className="rounded-xl border border-slate-100 bg-slate-50 p-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h4 className="m-0 break-words text-sm font-medium text-slate-800">
                    {record.subject}
                  </h4>
                  <p className="mb-0 mt-0.5 text-xs text-slate-500">{record.teacher}</p>
                </div>
                <span className="shrink-0 rounded-lg bg-white px-2 py-1 text-sm font-semibold text-violet-700">
                  {record.grade || "—"}
                </span>
              </div>
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-slate-500">
                  {record.date.getTime() > 0
                    ? record.date.toLocaleDateString("ru-RU")
                    : "Дата не указана"}
                </span>
                <span
                  className={`rounded-full px-2 py-1 text-[11px] font-medium ${attendanceTone(record.attendance)}`}
                >
                  {attendanceLabels[record.attendance] ?? "Статус не указан"}
                </span>
              </div>
              {isMissed(record.attendance) && (
                <p className="mb-0 mt-2 border-t border-slate-200 pt-2 text-xs text-slate-600">
                  {(reasonLabels[record.reason] ?? record.note) || "Причина не указана"}
                </p>
              )}
            </article>
          ))}
        </div>
        <div className="mt-3 hidden max-h-[460px] overflow-auto rounded-xl border border-slate-100 md:block">
          <table className="w-full min-w-[700px] text-left text-sm">
            <thead className="sticky top-0 bg-slate-50 text-xs text-slate-500">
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
                  className="border-t border-slate-100"
                >
                  <td className="whitespace-nowrap px-3 py-2.5 text-slate-600">
                    {record.date.getTime() > 0 ? record.date.toLocaleDateString("ru-RU") : "—"}
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="font-medium text-slate-800">{record.subject}</div>
                    <div className="text-xs text-slate-400">{record.teacher}</div>
                  </td>
                  <td className="px-3 py-2.5">{record.grade || "—"}</td>
                  <td className="px-3 py-2.5">
                    <span
                      className={`rounded-full px-2 py-1 text-xs font-medium ${attendanceTone(record.attendance)}`}
                    >
                      {attendanceLabels[record.attendance] ?? "Статус не указан"}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-slate-600">
                    {isMissed(record.attendance)
                      ? (reasonLabels[record.reason] ?? record.note) || "Причина не указана"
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
    blue: "bg-blue-50 text-blue-700",
    violet: "bg-violet-50 text-violet-700",
    rose: "bg-rose-50 text-rose-700",
    emerald: "bg-emerald-50 text-emerald-700",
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
        <span className="block text-[11px] leading-4 text-slate-500 sm:text-xs">{label}</span>
        <span className="mt-0.5 block text-lg font-semibold text-slate-900 sm:text-xl">
          {value}{" "}
          {suffix && (
            <small className="text-[10px] font-normal text-slate-500 sm:text-xs">{suffix}</small>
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
      <div className="border-b border-slate-100 p-4 sm:p-5">
        <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="m-0 text-base font-semibold text-slate-900">
              Дисциплины учебных планов
            </h2>
            <p className="mb-0 mt-1 text-xs text-slate-500">
              Список связан с факультетом и курсом по зимнему перечню.
            </p>
          </div>
          <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-600">
            {visible.length} {disciplineCountTitle(visible.length)}
          </span>
        </div>
        <div className="grid gap-2 sm:grid-cols-[minmax(220px,1.3fr)_minmax(130px,0.6fr)_minmax(180px,1fr)]">
          <select
            value={faculty}
            onChange={(event) => {
              setFaculty(event.target.value);
              setCourse("all");
            }}
            aria-label="Фильтр дисциплин по факультету"
            className="h-10 min-w-0 rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm text-slate-700"
          >
            <option value="all">Все факультеты</option>
            {facultyCodes.map((code) => (
              <option key={code} value={code}>
                {educationFacultyOptionLabels[code] ?? educationFacultyLabels[code] ?? "Факультет"}
              </option>
            ))}
          </select>
          <select
            value={course}
            onChange={(event) => setCourse(event.target.value)}
            aria-label="Фильтр дисциплин по курсу"
            className="h-10 rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm text-slate-700"
          >
            <option value="all">Все курсы</option>
            {courses.map((value) => (
              <option key={value} value={value}>
                {value} курс
              </option>
            ))}
          </select>
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Поиск дисциплины"
            aria-label="Поиск дисциплины"
            className="h-10 min-w-0 rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm text-slate-700 outline-none focus:border-blue-300 focus:ring-2 focus:ring-blue-100"
          />
        </div>
      </div>
      {visible.length ? (
        <div className="max-h-[420px] overflow-auto">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="sticky top-0 bg-slate-50 text-xs text-slate-500">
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
                  className="border-t border-slate-100"
                >
                  <td className="px-4 py-2.5 text-slate-600">
                    {educationFacultyOptionLabels[entry.facultyCode] ??
                      educationFacultyLabels[entry.facultyCode] ??
                      "Факультет"}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-slate-600">
                    {entry.course} курс · {entry.semester} семестр
                  </td>
                  <td className="px-3 py-2.5 font-medium text-slate-800">{entry.subject}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="m-0 p-5 text-sm text-slate-500">По выбранным фильтрам дисциплин нет.</p>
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
