import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  BookOpenCheck,
  CalendarDays,
  ChevronDown,
  RefreshCw,
  Search,
  UserRound,
} from "lucide-react";
import {
  educationFacultyLabels,
  educationFacultyOptionLabels,
  mapStudentProfiles,
  filterEducationStudents,
  summarizeEducation,
  isMissed,
  EducationDisciplineCatalog,
  Metric,
  StudentDetail,
  StudentTableRow,
} from "@/features/campus/widgets/education";
import { LessonForm } from "../../LessonForm";
import type { UserFull } from "@fesmu/contract/mdm/entity/user.entity_pb";
import { portal } from "@/features/campus/widgets/session";
import { Card } from "@/features/campus/shared/ui/card";
import {
  CommonWrapper,
  CommonWrapperTitle,
} from "@/features/campus/shared/components/common-wrapper";

export function DeanEducationPage() {
  const [profiles, setProfiles] = useState<UserFull[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [facultyFilter, setFacultyFilter] = useState("all");
  const [groupFilter, setGroupFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState("");

  async function load() {
    setLoading(true);
    setLoadError("");
    try {
      const directory = await portal.grades({});
      setProfiles(directory.students);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Список студентов пока недоступен");
      setProfiles([]);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void load();
  }, []);

  const liveStudents = useMemo(() => mapStudentProfiles(profiles), [profiles]);
  const students = liveStudents;

  const filtered = useMemo(
    () => filterEducationStudents(students, facultyFilter, groupFilter, query),
    [students, facultyFilter, groupFilter, query],
  );
  const selected = filtered.find((student) => student.id === selectedId) ?? null;

  const { allRecords, missed, gradeValues, averageGrade, attendancePercent, reasonCounts } =
    useMemo(() => summarizeEducation(filtered), [filtered]);
  const groups = [...new Set(students.map((student) => student.group))].sort();
  const facultyOptions = [...new Set(students.map((student) => student.facultyCode))].filter(
    Boolean,
  );

  return (
    <CommonWrapper>
      <CommonWrapperTitle
        title="Ведомости"
        description="Успеваемость и посещаемость студентов."
        actions={
          <button
            onClick={() => void load()}
            disabled={loading}
            type="button"
            aria-label="Обновить ведомость"
            className="inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50 disabled:opacity-60"
          >
            <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} />
            <span>Обновить</span>
          </button>
        }
      />

      <EducationDisciplineCatalog />

      {loadError && <p role="alert">{loadError}</p>}

      <section
        className="grid grid-cols-2 gap-2 sm:gap-3 xl:grid-cols-4"
        aria-label="Итоги ведомости"
      >
        <Metric icon={UserRound} label="Студентов" value={String(filtered.length)} tone="blue" />
        <Metric
          icon={BookOpenCheck}
          label="Средняя оценка"
          value={gradeValues.length ? averageGrade.toFixed(1) : "—"}
          suffix="из 5"
          tone="violet"
        />
        <Metric
          icon={CalendarDays}
          label="Пропущено занятий"
          value={String(missed.length)}
          suffix={`из ${allRecords.length}`}
          tone="rose"
        />
        <Metric
          icon={Activity}
          label="Посещаемость"
          value={`${attendancePercent}%`}
          suffix="занятий посещено"
          tone="emerald"
        />
      </section>

      <LessonForm profiles={profiles} reload={load} />

      <section className="grid gap-4 xl:grid-cols-[minmax(280px,0.8fr)_minmax(0,1.7fr)]">
        <Card className="min-w-0 p-0">
          <details>
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-4 text-sm font-semibold text-slate-900 sm:p-5">
              <span>Причины пропусков и оценки</span>
              <ChevronDown
                aria-hidden="true"
                className="size-4 shrink-0 text-slate-400 transition-transform open:rotate-180"
              />
            </summary>
            <div className="border-t border-slate-100 p-4 sm:p-5">
              {reasonCounts.length ? (
                <ul className="m-0 list-none space-y-3 p-0">
                  {reasonCounts.map((item) => (
                    <li key={item.reason}>
                      <div className="mb-1 flex justify-between gap-2 text-xs">
                        <span className="text-slate-600">{item.label}</span>
                        <strong className="text-slate-800">{item.count}</strong>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-slate-100">
                        <div
                          className="h-full rounded-full bg-rose-400"
                          style={{ width: `${Math.max(4, (item.count / missed.length) * 100)}%` }}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mb-0 text-sm text-slate-500">Пропусков нет.</p>
              )}
              <div className="mt-4 border-t border-slate-100 pt-3">
                <div className="flex items-center justify-between text-sm">
                  <span className="text-slate-500">Выставлено оценок</span>
                  <strong>{gradeValues.length}</strong>
                </div>
                <div className="mt-1 flex items-center justify-between text-sm">
                  <span className="text-slate-500">Средний балл</span>
                  <strong className="text-violet-700">
                    {gradeValues.length ? averageGrade.toFixed(2) : "—"}
                  </strong>
                </div>
              </div>
            </div>
          </details>
        </Card>

        <Card className="min-w-0 overflow-hidden p-0">
          <div className="border-b border-slate-100 p-4 sm:p-5">
            <div className="mb-3 flex items-center justify-between gap-3">
              <div>
                <h2 className="m-0 text-base font-semibold text-slate-900">Студенты</h2>
                <p className="mb-0 mt-1 hidden text-xs text-slate-500 sm:block">
                  Выберите студента, чтобы увидеть оценки и пропуски
                </p>
              </div>
              <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-600">
                {filtered.length}
              </span>
            </div>
            <div className="grid gap-2 sm:grid-cols-3">
              <label className="flex h-10 items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3">
                <Search className="size-4 shrink-0 text-slate-400" />
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Фамилия студента"
                  aria-label="Поиск по фамилии студента"
                  className="min-w-0 flex-1 bg-transparent text-sm outline-none"
                />
              </label>
              <select
                value={facultyFilter}
                onChange={(event) => setFacultyFilter(event.target.value)}
                aria-label="Фильтр по факультету"
                className="h-10 rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm text-slate-700"
              >
                <option value="all">Все факультеты</option>
                {facultyOptions.map((code) => (
                  <option key={code} value={code}>
                    {educationFacultyOptionLabels[code] ??
                      educationFacultyLabels[code] ??
                      "Факультет"}
                  </option>
                ))}
              </select>
              <select
                value={groupFilter}
                onChange={(event) => setGroupFilter(event.target.value)}
                aria-label="Фильтр по группе"
                className="h-10 rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm text-slate-700"
              >
                <option value="all">Все группы</option>
                {groups.map((group) => (
                  <option key={group}>{group}</option>
                ))}
              </select>
            </div>
          </div>
          {loading ? (
            <div className="p-6 text-sm text-slate-500">Загружаем студентов…</div>
          ) : filtered.length === 0 ? (
            <div className="p-6 text-sm text-slate-500">По этим фильтрам студентов нет.</div>
          ) : (
            <>
              <div className="space-y-2 p-3 md:hidden">
                {filtered.map((student) => {
                  const grades = student.records
                    .map((record) => record.grade)
                    .filter((grade) => grade >= 2 && grade <= 5);
                  const average = grades.length
                    ? (grades.reduce((sum, grade) => sum + grade, 0) / grades.length).toFixed(1)
                    : "—";
                  const absences = student.records.filter((record) =>
                    isMissed(record.attendance),
                  ).length;
                  return (
                    <button
                      key={student.id}
                      type="button"
                      onClick={() => setSelectedId(student.id)}
                      className={`w-full rounded-xl border p-3 text-left ${selected?.id === student.id ? "border-blue-200 bg-blue-50" : "border-slate-200 bg-white"}`}
                    >
                      <span className="block font-medium text-slate-900">{student.name}</span>
                      <span className="mt-0.5 block text-xs text-slate-500">
                        {student.faculty} · группа {student.group}
                      </span>
                      <span className="mt-3 grid grid-cols-2 gap-2">
                        <span className="rounded-lg bg-slate-50 px-2.5 py-2">
                          <span className="block text-[11px] text-slate-500">Средний балл</span>
                          <strong className="text-sm text-violet-700">{average}</strong>
                        </span>
                        <span className="rounded-lg bg-slate-50 px-2.5 py-2">
                          <span className="block text-[11px] text-slate-500">Пропуски</span>
                          <strong
                            className={`text-sm ${absences ? "text-rose-700" : "text-emerald-700"}`}
                          >
                            {absences}
                          </strong>
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
              <div className="hidden max-h-[520px] overflow-auto md:block">
                <table className="w-full min-w-[620px] text-left text-sm">
                  <thead className="sticky top-0 bg-slate-50 text-xs text-slate-500">
                    <tr>
                      <th className="px-4 py-3 font-medium">Студент</th>
                      <th className="px-3 py-3 font-medium">Группа</th>
                      <th className="px-3 py-3 font-medium">Средний балл</th>
                      <th className="px-3 py-3 font-medium">Пропуски</th>
                      <th className="px-3 py-3 font-medium">Основная причина</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((student) => (
                      <StudentTableRow
                        key={student.id}
                        student={student}
                        selected={selected?.id === student.id}
                        onSelect={() => setSelectedId(student.id)}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </Card>
      </section>

      {selected && <StudentDetail student={selected} />}
    </CommonWrapper>
  );
}
