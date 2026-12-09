import { useEffect, useMemo, useState } from "react";
import { Activity, BookOpenCheck, CalendarDays, ChevronDown, RefreshCw, Search, UserRound } from "lucide-react";
import { UserStudentAbsenceReason, UserStudentAttendanceStatus, UserStudentFaculty } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { educationFacultyLabels, educationFacultyOptionLabels } from "./education.catalog";
import { educationDisciplineCatalog } from "./education.disciplines";
import type { UserFull } from "@fesmu/contract/mdm/entity/user.entity_pb";
import { useUserProvider } from "@/features/provider/user.provider";
import { Card } from "@/shared/ui/card";
import { CommonWrapper, CommonWrapperTitle } from "@/shared/components/common-wrapper";

type Lesson = { subject: string; teacher: string; semester: string; date: Date; grade: number; attendance: UserStudentAttendanceStatus; reason: UserStudentAbsenceReason; note: string };
type StudentRow = { id: string; name: string; group: string; facultyCode: UserStudentFaculty; faculty: string; recordBook: string; records: Lesson[] };

const faculties = educationFacultyLabels;
const attendanceLabels: Record<number, string> = {
  [UserStudentAttendanceStatus.PRESENT]: "Был на занятии",
  [UserStudentAttendanceStatus.ABSENT]: "Пропуск",
  [UserStudentAttendanceStatus.EXCUSED]: "Пропуск по уважительной причине",
  [UserStudentAttendanceStatus.LATE]: "Опоздание",
};
const reasonLabels: Record<number, string> = {
  [UserStudentAbsenceReason.UNSPECIFIED]: "Причина не указана",
  [UserStudentAbsenceReason.ILLNESS]: "Болезнь",
  [UserStudentAbsenceReason.FAMILY]: "Семейные обстоятельства",
  [UserStudentAbsenceReason.UNIVERSITY_EVENT]: "Мероприятие университета",
  [UserStudentAbsenceReason.TRANSPORT]: "Проблемы с транспортом",
  [UserStudentAbsenceReason.UNEXCUSED]: "Без уважительной причины",
  [UserStudentAbsenceReason.OTHER]: "Другая причина",
};
const subjects = ["Анатомия человека", "Физиология", "Биохимия", "Гистология", "Медицинская информатика"];

export function EducationWidget() {
  const searchStudents = useUserProvider((state) => state.searchStudentProfiles);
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
      const directory = await searchStudents("");
      setProfiles(directory.students);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Список студентов пока недоступен");
      setProfiles([]);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { void load(); }, []);

  const liveStudents = useMemo(() => profiles.flatMap((profile) => {
    const student = profile.student;
    if (!student || student.education.length === 0) return [];
    const records: Lesson[] = student.education.map((record) => ({
      subject: record.subject,
      teacher: record.teacher,
      semester: record.semester,
      date: record.lessonDate ? new Date(Number(record.lessonDate.seconds) * 1000) : new Date(0),
      grade: record.grade,
      attendance: record.attendance,
      reason: record.absenceReason,
      note: record.note,
    }));
    return [{
      id: student.id.toString(),
      name: [profile.user?.lastName, profile.user?.firstName, profile.user?.patronymic].filter(Boolean).join(" ") || "ФИО не указано",
      group: student.group,
      facultyCode: student.facultyCode,
      faculty: (faculties[student.facultyCode] ?? student.faculty) || "Факультет не указан",
      recordBook: student.recordBook,
      records,
    }];
  }), [profiles]);
  const students = liveStudents.length > 0 ? liveStudents : demoStudents;
  const isDemo = liveStudents.length === 0;

  const filtered = useMemo(() => students
    .filter((student) => facultyFilter === "all" || String(student.facultyCode) === facultyFilter)
    .filter((student) => groupFilter === "all" || student.group === groupFilter)
    .filter((student) => student.name.toLocaleLowerCase("ru").includes(query.trim().toLocaleLowerCase("ru"))),
  [students, facultyFilter, groupFilter, query]);
  const selected = filtered.find((student) => student.id === selectedId) ?? null;

  const allRecords = filtered.flatMap((student) => student.records);
  const missed = allRecords.filter((record) => isMissed(record.attendance));
  const gradeValues = allRecords.map((record) => record.grade).filter((grade) => grade >= 2 && grade <= 5);
  const averageGrade = gradeValues.length ? gradeValues.reduce((sum, grade) => sum + grade, 0) / gradeValues.length : 0;
  const attendancePercent = allRecords.length ? Math.round((allRecords.filter((record) => record.attendance === UserStudentAttendanceStatus.PRESENT || record.attendance === UserStudentAttendanceStatus.LATE).length / allRecords.length) * 100) : 0;
  const reasonCounts = Object.entries(reasonLabels).map(([reason, label]) => ({ reason: Number(reason), label, count: missed.filter((record) => record.reason === Number(reason)).length })).filter((item) => item.count > 0).sort((a, b) => b.count - a.count);
  const groups = [...new Set(students.map((student) => student.group))].sort();
  const facultyOptions = [...new Set(students.map((student) => student.facultyCode))].filter(Boolean);

  return (
    <CommonWrapper>
        <CommonWrapperTitle
          title="Ведомости"
          description="Успеваемость и посещаемость студентов."
          actions={<button onClick={() => void load()} disabled={loading} type="button" aria-label="Обновить ведомость" className="inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50 disabled:opacity-60"><RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} /><span>Обновить</span></button>}
        />

        <EducationDisciplineCatalog />

        {isDemo && <p className="m-0 text-xs text-amber-800"><span className="mr-1.5 rounded-full bg-amber-100 px-2 py-1 font-semibold">Демо</span>Примерные данные для просмотра.{loadError && <span className="ml-1">MDM: {loadError}</span>}</p>}

        <section className="grid grid-cols-2 gap-2 sm:gap-3 xl:grid-cols-4" aria-label="Итоги ведомости">
          <Metric icon={UserRound} label="Студентов" value={String(filtered.length)} tone="blue" />
          <Metric icon={BookOpenCheck} label="Средняя оценка" value={gradeValues.length ? averageGrade.toFixed(1) : "—"} suffix="из 5" tone="violet" />
          <Metric icon={CalendarDays} label="Пропущено занятий" value={String(missed.length)} suffix={`из ${allRecords.length}`} tone="rose" />
          <Metric icon={Activity} label="Посещаемость" value={`${attendancePercent}%`} suffix="занятий посещено" tone="emerald" />
        </section>

        <TestingResults />

        <section className="grid gap-4 xl:grid-cols-[minmax(280px,0.8fr)_minmax(0,1.7fr)]">
          <Card className="min-w-0 p-0">
            <details>
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-4 text-sm font-semibold text-slate-900 sm:p-5"><span>Причины пропусков и оценки</span><ChevronDown aria-hidden="true" className="size-4 shrink-0 text-slate-400 transition-transform open:rotate-180" /></summary>
              <div className="border-t border-slate-100 p-4 sm:p-5">
                {reasonCounts.length ? <ul className="m-0 list-none space-y-3 p-0">{reasonCounts.map((item) => <li key={item.reason}><div className="mb-1 flex justify-between gap-2 text-xs"><span className="text-slate-600">{item.label}</span><strong className="text-slate-800">{item.count}</strong></div><div className="h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-rose-400" style={{ width: `${Math.max(4, (item.count / missed.length) * 100)}%` }} /></div></li>)}</ul> : <p className="mb-0 text-sm text-slate-500">Пропусков нет.</p>}
                <div className="mt-4 border-t border-slate-100 pt-3"><div className="flex items-center justify-between text-sm"><span className="text-slate-500">Выставлено оценок</span><strong>{gradeValues.length}</strong></div><div className="mt-1 flex items-center justify-between text-sm"><span className="text-slate-500">Средний балл</span><strong className="text-violet-700">{gradeValues.length ? averageGrade.toFixed(2) : "—"}</strong></div></div>
              </div>
            </details>
          </Card>

          <Card className="min-w-0 overflow-hidden p-0">
            <div className="border-b border-slate-100 p-4 sm:p-5">
              <div className="mb-3 flex items-center justify-between gap-3"><div><h2 className="m-0 text-base font-semibold text-slate-900">Студенты</h2><p className="mb-0 mt-1 hidden text-xs text-slate-500 sm:block">Выберите студента, чтобы увидеть оценки и пропуски</p></div><span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-600">{filtered.length}</span></div>
              <div className="grid gap-2 sm:grid-cols-3">
                <label className="flex h-10 items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3"><Search className="size-4 shrink-0 text-slate-400" /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Фамилия студента" aria-label="Поиск по фамилии студента" className="min-w-0 flex-1 bg-transparent text-sm outline-none" /></label>
                <select value={facultyFilter} onChange={(event) => setFacultyFilter(event.target.value)} aria-label="Фильтр по факультету" className="h-10 rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm text-slate-700"><option value="all">Все факультеты</option>{facultyOptions.map((code) => <option key={code} value={code}>{educationFacultyOptionLabels[code] ?? faculties[code] ?? "Факультет"}</option>)}</select>
                <select value={groupFilter} onChange={(event) => setGroupFilter(event.target.value)} aria-label="Фильтр по группе" className="h-10 rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm text-slate-700"><option value="all">Все группы</option>{groups.map((group) => <option key={group}>{group}</option>)}</select>
              </div>
            </div>
            {loading ? <div className="p-6 text-sm text-slate-500">Загружаем студентов…</div> : filtered.length === 0 ? <div className="p-6 text-sm text-slate-500">По этим фильтрам студентов нет.</div> : <>
              <div className="space-y-2 p-3 md:hidden">{filtered.map((student) => {
                const grades = student.records.map((record) => record.grade).filter((grade) => grade >= 2 && grade <= 5);
                const average = grades.length ? (grades.reduce((sum, grade) => sum + grade, 0) / grades.length).toFixed(1) : "—";
                const absences = student.records.filter((record) => isMissed(record.attendance)).length;
                return <button key={student.id} type="button" onClick={() => setSelectedId(student.id)} className={`w-full rounded-xl border p-3 text-left ${selected?.id === student.id ? "border-blue-200 bg-blue-50" : "border-slate-200 bg-white"}`}>
                  <span className="block font-medium text-slate-900">{student.name}</span><span className="mt-0.5 block text-xs text-slate-500">{student.faculty} · группа {student.group}</span>
                  <span className="mt-3 grid grid-cols-2 gap-2"><span className="rounded-lg bg-slate-50 px-2.5 py-2"><span className="block text-[11px] text-slate-500">Средний балл</span><strong className="text-sm text-violet-700">{average}</strong></span><span className="rounded-lg bg-slate-50 px-2.5 py-2"><span className="block text-[11px] text-slate-500">Пропуски</span><strong className={`text-sm ${absences ? "text-rose-700" : "text-emerald-700"}`}>{absences}</strong></span></span>
                </button>;
              })}</div>
              <div className="hidden max-h-[520px] overflow-auto md:block"><table className="w-full min-w-[620px] text-left text-sm"><thead className="sticky top-0 bg-slate-50 text-xs text-slate-500"><tr><th className="px-4 py-3 font-medium">Студент</th><th className="px-3 py-3 font-medium">Группа</th><th className="px-3 py-3 font-medium">Средний балл</th><th className="px-3 py-3 font-medium">Пропуски</th><th className="px-3 py-3 font-medium">Основная причина</th></tr></thead><tbody>{filtered.map((student) => <StudentTableRow key={student.id} student={student} selected={selected?.id === student.id} onSelect={() => setSelectedId(student.id)} />)}</tbody></table></div>
            </>}
          </Card>
        </section>

        {selected && <StudentDetail student={selected} />}
    </CommonWrapper>
  );
}


const testStatements = [
  {
    title: "Социальная педагогика",
    source: "26-27 Социальная педагогика 01",
    averageCorrect: "64,17%",
    averageGrade: "3",
    distribution: "Отлично: 1 · Хорошо: 0 · Удовлетворительно: 1 · Неудовлетворительно: 2",
    students: [
      ["Власова Надежда Алексеевна", "90%", "Отлично", "1"],
      ["Бублик Валерия Сергеевна", "70%", "Удовлетворительно", "2"],
      ["Татарникова Ольга Александровна", "67%", "Неудовлетворительно", "3"],
      ["Позднякова Анна Павловна", "30%", "Неудовлетворительно", "4"],
    ],
  },
  {
    title: "Социальное служение",
    source: "26-27 Социальное служение 01",
    averageCorrect: "58,33%",
    averageGrade: "2,5",
    distribution: "Отлично: 0 · Хорошо: 0 · Удовлетворительно: 2 · Неудовлетворительно: 2",
    students: [
      ["Власова Надежда Алексеевна", "70%", "Удовлетворительно", "1"],
      ["Татарникова Ольга Александровна", "70%", "Удовлетворительно", "2"],
      ["Бублик Валерия Сергеевна", "50%", "Неудовлетворительно", "3"],
      ["Позднякова Анна Павловна", "43%", "Неудовлетворительно", "4"],
    ],
  },
] as const;

function TestingResults() {
  return <details className="overflow-hidden rounded-xl border border-slate-200 bg-white">
    <summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-4 sm:p-5">
      <span><strong className="block text-base font-semibold text-slate-900">Результаты тестирования</strong><span className="mt-1 block text-xs text-slate-500">5 семестр · Социальная работа</span></span>
      <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-slate-400 transition-transform open:rotate-180" />
    </summary>
    <div className="grid gap-3 border-t border-slate-100 p-3 xl:grid-cols-2 sm:p-4">
      {testStatements.map((statement) => <Card key={statement.title} className="min-w-0 overflow-hidden p-0">
        <div className="border-b border-slate-100 p-4"><h3 className="m-0 text-sm font-semibold text-slate-900">{statement.title}</h3><p className="mb-0 mt-1 text-xs text-slate-500">{statement.source} · группа 57301</p><div className="mt-3 flex flex-wrap gap-2"><span className="rounded-lg bg-blue-50 px-2.5 py-1.5 text-xs font-semibold text-blue-800">Верных: {statement.averageCorrect}</span><span className="rounded-lg bg-violet-50 px-2.5 py-1.5 text-xs font-semibold text-violet-800">Средний балл: {statement.averageGrade}</span></div><p className="mb-0 mt-2 text-xs leading-5 text-slate-600">{statement.distribution}</p></div>
        <div className="space-y-2 p-3 md:hidden">{statement.students.map(([name, correct, grade, rank]) => <div key={name} className="rounded-xl bg-slate-50 p-3"><div className="flex items-start justify-between gap-2"><strong className="text-sm font-medium text-slate-800">{name}</strong><span className={`shrink-0 rounded-full px-2 py-1 text-xs font-medium ${grade === "Отлично" ? "bg-emerald-50 text-emerald-700" : grade === "Удовлетворительно" ? "bg-amber-50 text-amber-800" : "bg-rose-50 text-rose-700"}`}>{grade}</span></div><div className="mt-2 flex gap-4 text-xs text-slate-500"><span>Верных: <strong className="text-slate-700">{correct}</strong></span><span>Место: <strong className="text-slate-700">{rank}</strong></span></div></div>)}</div>
        <div className="hidden overflow-x-auto md:block"><table className="w-full min-w-[560px] text-left text-sm"><thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="px-4 py-2.5 font-medium">Студент</th><th className="px-3 py-2.5 font-medium">Верных</th><th className="px-3 py-2.5 font-medium">Оценка</th><th className="px-3 py-2.5 font-medium">Место</th></tr></thead><tbody>{statement.students.map(([name, correct, grade, rank]) => <tr key={name} className="border-t border-slate-100"><td className="px-4 py-2.5 font-medium text-slate-800">{name}</td><td className="px-3 py-2.5">{correct}</td><td className="px-3 py-2.5"><span className={`rounded-full px-2 py-1 text-xs font-medium ${grade === "Отлично" ? "bg-emerald-50 text-emerald-700" : grade === "Удовлетворительно" ? "bg-amber-50 text-amber-800" : "bg-rose-50 text-rose-700"}`}>{grade}</span></td><td className="px-3 py-2.5 text-slate-600">{rank}</td></tr>)}</tbody></table></div>
      </Card>)}
    </div>
  </details>;
}

function StudentTableRow({ student, selected, onSelect }: { student: StudentRow; selected: boolean; onSelect: () => void }) {
  const grades = student.records.map((record) => record.grade).filter((grade) => grade >= 2 && grade <= 5);
  const average = grades.length ? (grades.reduce((sum, grade) => sum + grade, 0) / grades.length).toFixed(1) : "—";
  const absences = student.records.filter((record) => isMissed(record.attendance));
  const mainReason = Object.entries(reasonLabels).map(([reason, label]) => ({ label, count: absences.filter((record) => record.reason === Number(reason)).length })).sort((a, b) => b.count - a.count)[0];
  return <tr onClick={onSelect} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") onSelect(); }} tabIndex={0} aria-selected={selected} className={`cursor-pointer border-b border-slate-100 last:border-0 hover:bg-blue-50/60 ${selected ? "bg-blue-50" : ""}`}><td className="px-4 py-3"><div className="font-medium text-slate-900">{student.name}</div><div className="mt-0.5 text-xs text-slate-400">{student.faculty}</div></td><td className="px-3 py-3">{student.group}</td><td className="px-3 py-3 font-semibold text-violet-700">{average}</td><td className="px-3 py-3"><span className={`rounded-full px-2 py-1 text-xs font-semibold ${absences.length ? "bg-rose-50 text-rose-700" : "bg-emerald-50 text-emerald-700"}`}>{absences.length}</span></td><td className="px-3 py-3 text-xs text-slate-600">{mainReason?.count ? mainReason.label : "Нет пропусков"}</td></tr>;
}

function StudentDetail({ student }: { student: StudentRow }) {
  const grades = student.records.map((record) => record.grade).filter((grade) => grade >= 2 && grade <= 5);
  const subjectsSummary = [...new Set(student.records.map((record) => record.subject))].map((subject) => {
    const records = student.records.filter((record) => record.subject === subject);
    const marks = records.map((record) => record.grade).filter((grade) => grade >= 2 && grade <= 5);
    const absences = records.filter((record) => isMissed(record.attendance)).length;
    return { subject, teacher: records[0]?.teacher ?? "", marks, average: marks.length ? (marks.reduce((sum, mark) => sum + mark, 0) / marks.length).toFixed(1) : "—", absences };
  });
  const entries = [...student.records].sort((a, b) => b.date.getTime() - a.date.getTime());
  return <Card className="min-w-0 overflow-hidden p-0">
    <div className="border-b border-slate-100 p-4 sm:p-5"><div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="m-0 text-lg font-semibold text-slate-900">{student.name}</h2><p className="mb-0 mt-1 text-sm text-slate-500">{student.faculty} · группа {student.group} · зачётная книжка {student.recordBook}</p></div><span className="rounded-xl bg-violet-50 px-3 py-2 text-sm font-semibold text-violet-800">Средний балл: {grades.length ? (grades.reduce((sum, grade) => sum + grade, 0) / grades.length).toFixed(2) : "—"}</span></div></div>
    <div className="p-4 sm:p-5"><h3 className="m-0 text-sm font-semibold text-slate-800">Оценки по предметам</h3><div className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">{subjectsSummary.map((item) => <div key={item.subject} className="rounded-xl border border-slate-100 bg-slate-50 p-3"><div className="flex items-start justify-between gap-2"><div><p className="m-0 text-sm font-semibold text-slate-800">{item.subject}</p><p className="mb-0 mt-1 text-xs text-slate-500">{item.teacher}</p></div><span className="rounded-full bg-white px-2 py-1 text-sm font-semibold text-violet-700 ring-1 ring-slate-200">{item.average}</span></div><p className="mb-0 mt-2 text-xs text-slate-500">Оценок: {item.marks.length} · пропусков: {item.absences}</p><div className="mt-2 flex flex-wrap gap-1">{item.marks.map((mark, index) => <span key={`${mark}-${index}`} className={`grid size-6 place-items-center rounded-full text-xs font-semibold ${mark <= 2 ? "bg-red-100 text-red-700" : mark === 3 ? "bg-amber-100 text-amber-800" : "bg-emerald-100 text-emerald-700"}`}>{mark}</span>)}</div></div>)}</div>
      <h3 className="mb-0 mt-6 text-sm font-semibold text-slate-800">Занятия и пропуски</h3>
      <div className="mt-3 space-y-2 md:hidden">{entries.map((record, index) => <article key={`${record.subject}-${record.date.toISOString()}-${index}`} className="rounded-xl border border-slate-100 bg-slate-50 p-3"><div className="flex items-start justify-between gap-2"><div className="min-w-0"><h4 className="m-0 break-words text-sm font-medium text-slate-800">{record.subject}</h4><p className="mb-0 mt-0.5 text-xs text-slate-500">{record.teacher}</p></div><span className="shrink-0 rounded-lg bg-white px-2 py-1 text-sm font-semibold text-violet-700">{record.grade || "—"}</span></div><div className="mt-2 flex flex-wrap items-center justify-between gap-2"><span className="text-xs text-slate-500">{record.date.getTime() > 0 ? record.date.toLocaleDateString("ru-RU") : "Дата не указана"}</span><span className={`rounded-full px-2 py-1 text-[11px] font-medium ${attendanceTone(record.attendance)}`}>{attendanceLabels[record.attendance] ?? "Статус не указан"}</span></div>{isMissed(record.attendance) && <p className="mb-0 mt-2 border-t border-slate-200 pt-2 text-xs text-slate-600">{(reasonLabels[record.reason] ?? record.note) || "Причина не указана"}</p>}</article>)}</div>
      <div className="mt-3 hidden max-h-[460px] overflow-auto rounded-xl border border-slate-100 md:block"><table className="w-full min-w-[700px] text-left text-sm"><thead className="sticky top-0 bg-slate-50 text-xs text-slate-500"><tr><th className="px-3 py-3 font-medium">Дата</th><th className="px-3 py-3 font-medium">Предмет</th><th className="px-3 py-3 font-medium">Оценка</th><th className="px-3 py-3 font-medium">Посещение</th><th className="px-3 py-3 font-medium">Причина</th></tr></thead><tbody>{entries.map((record, index) => <tr key={`${record.subject}-${record.date.toISOString()}-${index}`} className="border-t border-slate-100"><td className="whitespace-nowrap px-3 py-2.5 text-slate-600">{record.date.getTime() > 0 ? record.date.toLocaleDateString("ru-RU") : "—"}</td><td className="px-3 py-2.5"><div className="font-medium text-slate-800">{record.subject}</div><div className="text-xs text-slate-400">{record.teacher}</div></td><td className="px-3 py-2.5">{record.grade || "—"}</td><td className="px-3 py-2.5"><span className={`rounded-full px-2 py-1 text-xs font-medium ${attendanceTone(record.attendance)}`}>{attendanceLabels[record.attendance] ?? "Статус не указан"}</span></td><td className="px-3 py-2.5 text-slate-600">{isMissed(record.attendance) ? (reasonLabels[record.reason] ?? record.note) || "Причина не указана" : "—"}</td></tr>)}</tbody></table></div>
    </div>
  </Card>;
}

function Metric({ icon: Icon, label, value, suffix, tone }: { icon: typeof UserRound; label: string; value: string; suffix?: string; tone: "blue" | "violet" | "rose" | "emerald" }) {
  const colors = { blue: "bg-blue-50 text-blue-700", violet: "bg-violet-50 text-violet-700", rose: "bg-rose-50 text-rose-700", emerald: "bg-emerald-50 text-emerald-700" }[tone];
  return <Card style={{ flexDirection: "row", alignItems: "center" }} className="gap-2 p-3 sm:gap-3 sm:p-4"><span className={`grid size-8 shrink-0 sm:size-10 place-items-center rounded-xl ${colors}`}><Icon className="size-4 sm:size-5" /></span><span className="min-w-0"><span className="block text-[11px] leading-4 text-slate-500 sm:text-xs">{label}</span><span className="mt-0.5 block text-lg font-semibold text-slate-900 sm:text-xl">{value} {suffix && <small className="text-[10px] font-normal text-slate-500 sm:text-xs">{suffix}</small>}</span></span></Card>;
}

function isMissed(attendance: UserStudentAttendanceStatus) { return attendance === UserStudentAttendanceStatus.ABSENT || attendance === UserStudentAttendanceStatus.EXCUSED; }
function attendanceTone(attendance: UserStudentAttendanceStatus) { return attendance === UserStudentAttendanceStatus.PRESENT ? "bg-emerald-50 text-emerald-700" : attendance === UserStudentAttendanceStatus.LATE ? "bg-amber-50 text-amber-800" : "bg-rose-50 text-rose-700"; }

function EducationDisciplineCatalog() {
  const [faculty, setFaculty] = useState("all");
  const [course, setCourse] = useState("all");
  const [query, setQuery] = useState("");
  const facultyCodes = [...new Set(educationDisciplineCatalog.map((entry) => entry.facultyCode))];
  const courses = [...new Set(educationDisciplineCatalog.filter((entry) => faculty === "all" || String(entry.facultyCode) === faculty).map((entry) => entry.course))].sort((a, b) => a - b);
  const normalizedQuery = query.trim().toLocaleLowerCase("ru");
  const visible = educationDisciplineCatalog.filter((entry) =>
    (faculty === "all" || String(entry.facultyCode) === faculty) &&
    (course === "all" || String(entry.course) === course) &&
    (!normalizedQuery || entry.subject.toLocaleLowerCase("ru").includes(normalizedQuery)),
  );

  return <Card className="min-w-0 overflow-hidden p-0">
    <div className="border-b border-slate-100 p-4 sm:p-5">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div><h2 className="m-0 text-base font-semibold text-slate-900">Дисциплины учебных планов</h2><p className="mb-0 mt-1 text-xs text-slate-500">Список связан с факультетом и курсом по зимнему перечню.</p></div>
        <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-600">{visible.length} {disciplineCountTitle(visible.length)}</span>
      </div>
      <div className="grid gap-2 sm:grid-cols-[minmax(220px,1.3fr)_minmax(130px,0.6fr)_minmax(180px,1fr)]">
        <select value={faculty} onChange={(event) => { setFaculty(event.target.value); setCourse("all"); }} aria-label="Фильтр дисциплин по факультету" className="h-10 min-w-0 rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm text-slate-700"><option value="all">Все факультеты</option>{facultyCodes.map((code) => <option key={code} value={code}>{educationFacultyOptionLabels[code] ?? educationFacultyLabels[code] ?? "Факультет"}</option>)}</select>
        <select value={course} onChange={(event) => setCourse(event.target.value)} aria-label="Фильтр дисциплин по курсу" className="h-10 rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm text-slate-700"><option value="all">Все курсы</option>{courses.map((value) => <option key={value} value={value}>{value} курс</option>)}</select>
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Поиск дисциплины" aria-label="Поиск дисциплины" className="h-10 min-w-0 rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm text-slate-700 outline-none focus:border-blue-300 focus:ring-2 focus:ring-blue-100" />
      </div>
    </div>
    {visible.length ? <div className="max-h-[420px] overflow-auto"><table className="w-full min-w-[720px] text-left text-sm"><thead className="sticky top-0 bg-slate-50 text-xs text-slate-500"><tr><th className="px-4 py-3 font-medium">Факультет и программа</th><th className="px-3 py-3 font-medium">Курс · семестр</th><th className="px-3 py-3 font-medium">Дисциплина</th></tr></thead><tbody>{visible.map((entry, index) => <tr key={`${entry.facultyCode}-${entry.course}-${entry.subject}-${index}`} className="border-t border-slate-100"><td className="px-4 py-2.5 text-slate-600">{educationFacultyOptionLabels[entry.facultyCode] ?? educationFacultyLabels[entry.facultyCode] ?? "Факультет"}</td><td className="whitespace-nowrap px-3 py-2.5 text-slate-600">{entry.course} курс · {entry.semester} семестр</td><td className="px-3 py-2.5 font-medium text-slate-800">{entry.subject}</td></tr>)}</tbody></table></div> : <p className="m-0 p-5 text-sm text-slate-500">По выбранным фильтрам дисциплин нет.</p>}
  </Card>;
}

function disciplineCountTitle(count: number) {
  const lastTwo = count % 100;
  const last = count % 10;
  return lastTwo >= 11 && lastTwo <= 14 ? "дисциплин" : last === 1 ? "дисциплина" : last >= 2 && last <= 4 ? "дисциплины" : "дисциплин";
}

const demoStudents: StudentRow[] = (() => {
  const names = ["Александрова Мария", "Белов Иван", "Васильева Анна", "Громов Михаил", "Демидова Елена", "Егоров Артём", "Жукова София", "Захаров Павел", "Ильина Дарья", "Козлов Никита", "Лебедева Полина", "Морозов Андрей"];
  const codes = [UserStudentFaculty.MEDICAL, UserStudentFaculty.MEDICAL, UserStudentFaculty.PEDIATRIC, UserStudentFaculty.MEDICAL, UserStudentFaculty.DENTISTRY, UserStudentFaculty.PEDIATRIC, UserStudentFaculty.PHARMACY, UserStudentFaculty.MEDICAL, UserStudentFaculty.MGF, UserStudentFaculty.DENTISTRY, UserStudentFaculty.PHARMACY, UserStudentFaculty.MEDICAL];
  const today = new Date();
  const schoolYearStart = today.getMonth() < 7 ? today.getFullYear() - 1 : today.getFullYear();
  const semesterStart = new Date(schoolYearStart, 8, 1);
  const subjectsForDemo = subjects;
  return names.map((name, studentIndex) => {
    const facultyCode = codes[studentIndex];
    const records: Lesson[] = [];
    subjectsForDemo.forEach((subject, subjectIndex) => {
      for (let week = 0; week < 13; week++) {
        const date = new Date(semesterStart.getTime() + (week * 7 + subjectIndex) * 86400000);
        if (date > today) continue;
        const hash = (studentIndex * 13 + subjectIndex * 7 + week * 5) % 23;
        const attendance = hash < 2 ? UserStudentAttendanceStatus.ABSENT : hash < 4 ? UserStudentAttendanceStatus.EXCUSED : hash < 6 ? UserStudentAttendanceStatus.LATE : UserStudentAttendanceStatus.PRESENT;
        const reasonCycle = [UserStudentAbsenceReason.ILLNESS, UserStudentAbsenceReason.FAMILY, UserStudentAbsenceReason.UNIVERSITY_EVENT, UserStudentAbsenceReason.TRANSPORT, UserStudentAbsenceReason.UNEXCUSED, UserStudentAbsenceReason.OTHER];
        const grade = attendance === UserStudentAttendanceStatus.PRESENT && hash % 3 !== 0 ? 2 + ((studentIndex + subjectIndex + week) % 4) : 0;
        records.push({ subject, teacher: ["доц. Соколова Н. А.", "проф. Иванов П. В.", "доц. Ким Е. С."][subjectIndex % 3], semester: `${schoolYearStart}/${schoolYearStart + 1}, осень`, date, grade, attendance, reason: isMissed(attendance) ? reasonCycle[(studentIndex + subjectIndex + week) % reasonCycle.length] : UserStudentAbsenceReason.UNSPECIFIED, note: "" });
      }
    });
    const facultyCodePrefix = String(facultyCode).padStart(2, "0");
    return { id: `demo-${studentIndex}`, name, facultyCode, faculty: faculties[facultyCode] ?? "Факультет не указан", group: `${facultyCodePrefix}-06${studentIndex % 3 + 1}`, recordBook: `${facultyCodePrefix}24${String(studentIndex + 1).padStart(3, "0")}`, records };
  });
})();
