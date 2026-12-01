import { useEffect, useMemo, useState } from "react";
import { Activity, BookOpenCheck, CalendarDays, RefreshCw, Search, UserRound } from "lucide-react";
import { UserStudentAbsenceReason, UserStudentAttendanceStatus, UserStudentFaculty } from "@fesmu/contract/mdm/enum/user.enum_pb";
import type { UserFull } from "@fesmu/contract/mdm/entity/user.entity_pb";
import { useUserProvider } from "@/features/provider/user.provider";
import { Card } from "@/shared/ui/card";

type Lesson = { subject: string; teacher: string; semester: string; date: Date; grade: number; attendance: UserStudentAttendanceStatus; reason: UserStudentAbsenceReason; note: string };
type StudentRow = { id: string; name: string; group: string; facultyCode: UserStudentFaculty; faculty: string; recordBook: string; records: Lesson[] };

const faculties: Record<number, string> = {
  [UserStudentFaculty.MEDICAL]: "Лечебный факультет",
  [UserStudentFaculty.PEDIATRIC]: "Педиатрический факультет",
  [UserStudentFaculty.DENTISTRY]: "Стоматологический факультет",
  [UserStudentFaculty.PHARMACY]: "Фармацевтический факультет",
  [UserStudentFaculty.MGF]: "Медико-гуманитарный факультет",
};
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
  const selected = filtered.find((student) => student.id === selectedId) ?? filtered[0] ?? null;

  const allRecords = filtered.flatMap((student) => student.records);
  const missed = allRecords.filter((record) => isMissed(record.attendance));
  const gradeValues = allRecords.map((record) => record.grade).filter((grade) => grade >= 2 && grade <= 5);
  const averageGrade = gradeValues.length ? gradeValues.reduce((sum, grade) => sum + grade, 0) / gradeValues.length : 0;
  const attendancePercent = allRecords.length ? Math.round((allRecords.filter((record) => record.attendance === UserStudentAttendanceStatus.PRESENT || record.attendance === UserStudentAttendanceStatus.LATE).length / allRecords.length) * 100) : 0;
  const reasonCounts = Object.entries(reasonLabels).map(([reason, label]) => ({ reason: Number(reason), label, count: missed.filter((record) => record.reason === Number(reason)).length })).filter((item) => item.count > 0).sort((a, b) => b.count - a.count);
  const groups = [...new Set(students.map((student) => student.group))].sort();
  const facultyOptions = [...new Set(students.map((student) => student.facultyCode))].filter(Boolean);

  return (
    <main className="min-h-screen bg-slate-100 px-3 py-5 text-slate-800 sm:px-6 sm:py-9">
      <div className="mx-auto w-full max-w-7xl space-y-5">
        <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div>
            <h1 className="m-0 text-2xl font-semibold tracking-tight text-slate-900 sm:text-3xl">Ведомости</h1>
            <p className="mb-0 mt-2 max-w-3xl text-sm leading-6 text-slate-500">Успеваемость и посещаемость студентов.</p>
          </div>
          <button onClick={() => void load()} disabled={loading} type="button" className="inline-flex h-10 items-center justify-center gap-2 self-start rounded-lg border border-slate-200 bg-white px-3.5 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50 disabled:opacity-60 sm:self-auto"><RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} />Обновить</button>
        </header>

        {isDemo && <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"><strong>Пример ведомости.</strong> Показаны синтетические данные для демонстрации. Они не относятся к реальным студентам и не сохраняются в MDM.{loadError && <span className="mt-1 block text-xs text-amber-800">MDM пока недоступен: {loadError}</span>}</div>}

        <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="Итоги ведомости">
          <Metric icon={UserRound} label="Студентов" value={String(filtered.length)} tone="blue" />
          <Metric icon={BookOpenCheck} label="Средняя оценка" value={gradeValues.length ? averageGrade.toFixed(1) : "—"} suffix="из 5" tone="violet" />
          <Metric icon={CalendarDays} label="Пропущено занятий" value={String(missed.length)} suffix={`из ${allRecords.length}`} tone="rose" />
          <Metric icon={Activity} label="Посещаемость" value={`${attendancePercent}%`} suffix="занятий посещено" tone="emerald" />
        </section>

        <TestingResults />

        <section className="grid gap-4 xl:grid-cols-[minmax(280px,0.8fr)_minmax(0,1.7fr)]">
          <Card className="min-w-0 p-4 sm:p-5">
            <h2 className="m-0 text-base font-semibold text-slate-900">Причины пропусков</h2>
            <p className="mb-0 mt-1 text-xs text-slate-500">Что указано в ведомости</p>
            {reasonCounts.length ? <ul className="m-0 mt-4 list-none space-y-3 p-0">{reasonCounts.map((item) => <li key={item.reason}><div className="mb-1 flex justify-between gap-2 text-xs"><span className="text-slate-600">{item.label}</span><strong className="text-slate-800">{item.count}</strong></div><div className="h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-rose-400" style={{ width: `${Math.max(4, (item.count / missed.length) * 100)}%` }} /></div></li>)}</ul> : <p className="mb-0 mt-4 text-sm text-slate-500">За выбранный период пропусков нет.</p>}
            <div className="mt-5 border-t border-slate-100 pt-4"><h3 className="m-0 text-sm font-semibold text-slate-800">Оценки</h3><div className="mt-2 flex items-center justify-between text-sm"><span className="text-slate-500">Выставлено оценок</span><strong>{gradeValues.length}</strong></div><div className="mt-1 flex items-center justify-between text-sm"><span className="text-slate-500">Средний балл</span><strong className="text-violet-700">{gradeValues.length ? averageGrade.toFixed(2) : "—"}</strong></div></div>
          </Card>

          <Card className="min-w-0 overflow-hidden p-0">
            <div className="border-b border-slate-100 p-4 sm:p-5">
              <div className="mb-3 flex items-center justify-between gap-3"><div><h2 className="m-0 text-base font-semibold text-slate-900">Студенты</h2><p className="mb-0 mt-1 text-xs text-slate-500">Выберите студента, чтобы увидеть оценки и пропуски</p></div><span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-600">{filtered.length}</span></div>
              <div className="grid gap-2 sm:grid-cols-3">
                <label className="flex h-10 items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3"><Search className="size-4 shrink-0 text-slate-400" /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Фамилия студента" aria-label="Поиск по фамилии студента" className="min-w-0 flex-1 bg-transparent text-sm outline-none" /></label>
                <select value={facultyFilter} onChange={(event) => setFacultyFilter(event.target.value)} aria-label="Фильтр по факультету" className="h-10 rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm text-slate-700"><option value="all">Все факультеты</option>{facultyOptions.map((code) => <option key={code} value={code}>{faculties[code] ?? "Факультет"}</option>)}</select>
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
      </div>
    </main>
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
  return <section aria-labelledby="testing-results-title">
    <div className="mb-3"><h2 id="testing-results-title" className="m-0 text-lg font-semibold text-slate-900">Результаты тестирования</h2><p className="mb-0 mt-1 text-sm text-slate-500">5 семестр · Социальная работа, заочная форма · данные ведомостей от 30.11.2026</p></div>
    <div className="grid gap-3 xl:grid-cols-2">{testStatements.map((statement) => <Card key={statement.title} className="min-w-0 overflow-hidden p-0">
      <div className="border-b border-slate-100 p-4 sm:p-5"><div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="m-0 text-base font-semibold text-slate-900">{statement.title}</h3><p className="mb-0 mt-1 text-xs text-slate-500">{statement.source} · группа 57301</p></div><div className="flex gap-2"><span className="rounded-lg bg-blue-50 px-2.5 py-1.5 text-xs font-semibold text-blue-800">Верных: {statement.averageCorrect}</span><span className="rounded-lg bg-violet-50 px-2.5 py-1.5 text-xs font-semibold text-violet-800">Средний балл: {statement.averageGrade}</span></div></div><p className="mb-0 mt-3 text-xs text-slate-600">{statement.distribution}</p></div>
      <div className="space-y-2 p-3 md:hidden">{statement.students.map(([name, correct, grade, rank]) => <div key={name} className="rounded-xl bg-slate-50 p-3"><div className="flex items-start justify-between gap-2"><strong className="text-sm font-medium text-slate-800">{name}</strong><span className={`shrink-0 rounded-full px-2 py-1 text-xs font-medium ${grade === "Отлично" ? "bg-emerald-50 text-emerald-700" : grade === "Удовлетворительно" ? "bg-amber-50 text-amber-800" : "bg-rose-50 text-rose-700"}`}>{grade}</span></div><div className="mt-2 flex gap-4 text-xs text-slate-500"><span>Верных ответов: <strong className="text-slate-700">{correct}</strong></span><span>Место: <strong className="text-slate-700">{rank}</strong></span></div></div>)}</div>
      <div className="hidden overflow-x-auto md:block"><table className="w-full min-w-[560px] text-left text-sm"><thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="px-4 py-2.5 font-medium">Студент</th><th className="px-3 py-2.5 font-medium">Верных</th><th className="px-3 py-2.5 font-medium">Оценка</th><th className="px-3 py-2.5 font-medium">Место</th></tr></thead><tbody>{statement.students.map(([name, correct, grade, rank]) => <tr key={name} className="border-t border-slate-100"><td className="px-4 py-2.5 font-medium text-slate-800">{name}</td><td className="px-3 py-2.5">{correct}</td><td className="px-3 py-2.5"><span className={`rounded-full px-2 py-1 text-xs font-medium ${grade === "Отлично" ? "bg-emerald-50 text-emerald-700" : grade === "Удовлетворительно" ? "bg-amber-50 text-amber-800" : "bg-rose-50 text-rose-700"}`}>{grade}</span></td><td className="px-3 py-2.5 text-slate-600">{rank}</td></tr>)}</tbody></table></div>
    </Card>)}</div>
  </section>;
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
      <h3 className="mb-0 mt-6 text-sm font-semibold text-slate-800">Занятия и причины пропусков</h3><div className="mt-3 max-h-[460px] overflow-auto rounded-xl border border-slate-100"><table className="w-full min-w-[700px] text-left text-sm"><thead className="sticky top-0 bg-slate-50 text-xs text-slate-500"><tr><th className="px-3 py-3 font-medium">Дата</th><th className="px-3 py-3 font-medium">Предмет</th><th className="px-3 py-3 font-medium">Оценка</th><th className="px-3 py-3 font-medium">Посещение</th><th className="px-3 py-3 font-medium">Причина</th></tr></thead><tbody>{entries.map((record, index) => <tr key={`${record.subject}-${record.date.toISOString()}-${index}`} className="border-t border-slate-100"><td className="whitespace-nowrap px-3 py-2.5 text-slate-600">{record.date.getTime() > 0 ? record.date.toLocaleDateString("ru-RU") : "—"}</td><td className="px-3 py-2.5"><div className="font-medium text-slate-800">{record.subject}</div><div className="text-xs text-slate-400">{record.teacher}</div></td><td className="px-3 py-2.5">{record.grade || "—"}</td><td className="px-3 py-2.5"><span className={`rounded-full px-2 py-1 text-xs font-medium ${attendanceTone(record.attendance)}`}>{attendanceLabels[record.attendance] ?? "Статус не указан"}</span></td><td className="px-3 py-2.5 text-slate-600">{isMissed(record.attendance) ? (reasonLabels[record.reason] ?? record.note) || "Причина не указана" : "—"}</td></tr>)}</tbody></table></div>
    </div>
  </Card>;
}

function Metric({ icon: Icon, label, value, suffix, tone }: { icon: typeof UserRound; label: string; value: string; suffix?: string; tone: "blue" | "violet" | "rose" | "emerald" }) {
  const colors = { blue: "bg-blue-50 text-blue-700", violet: "bg-violet-50 text-violet-700", rose: "bg-rose-50 text-rose-700", emerald: "bg-emerald-50 text-emerald-700" }[tone];
  return <Card style={{ flexDirection: "row", alignItems: "center" }} className="gap-3 p-4"><span className={`grid size-10 shrink-0 place-items-center rounded-xl ${colors}`}><Icon className="size-5" /></span><span className="min-w-0"><span className="block text-xs text-slate-500">{label}</span><span className="mt-0.5 block text-xl font-semibold text-slate-900">{value} {suffix && <small className="text-xs font-normal text-slate-500">{suffix}</small>}</span></span></Card>;
}

function isMissed(attendance: UserStudentAttendanceStatus) { return attendance === UserStudentAttendanceStatus.ABSENT || attendance === UserStudentAttendanceStatus.EXCUSED; }
function attendanceTone(attendance: UserStudentAttendanceStatus) { return attendance === UserStudentAttendanceStatus.PRESENT ? "bg-emerald-50 text-emerald-700" : attendance === UserStudentAttendanceStatus.LATE ? "bg-amber-50 text-amber-800" : "bg-rose-50 text-rose-700"; }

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
    return { id: `demo-${studentIndex}`, name, facultyCode, faculty: faculties[facultyCode], group: `${facultyCodePrefix}-06${studentIndex % 3 + 1}`, recordBook: `${facultyCodePrefix}24${String(studentIndex + 1).padStart(3, "0")}`, records };
  });
})();
