import { useMemo, useState } from "react";
import { ArrowLeft, ChevronRight, ClipboardCheck } from "lucide-react";
import { UserStudentCourse, UserStudentFaculty } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { educationCourseTitle, educationCoursesByFaculty, educationFacultyOptionLabels, educationFacultyOptions, educationSpecialtyOptions } from "@/widgets/education/education.catalog";
import { educationDisciplineCatalog } from "@/widgets/education/education.disciplines.data";
import { Button } from "@/shared/ui/button";
import { Card } from "@/shared/ui/card";
import { useTestingLanguage } from "./testing-i18n";
import { TestType, type TestSummary } from "./test.api";
import { disciplineTitle } from "./testing.utils";
import { TestingPagination } from "./test-common.ui";

export type TestSelection = { faculty: UserStudentFaculty; course: UserStudentCourse; subject: string };

export function TestSelectionPanel({ type, tests, onCancel, onCreate, onIssue }: {
  type: TestType;
  tests?: TestSummary[];
  onCancel: () => void;
  onCreate?: (selection: TestSelection) => void;
  onIssue?: (tests: TestSummary[]) => void;
}) {
  const { tr } = useTestingLanguage();
  const [faculty, setFaculty] = useState<UserStudentFaculty | null>(null);
  const [course, setCourse] = useState<UserStudentCourse | null>(null);
  const [subject, setSubject] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(25);
  const issuing = Boolean(onIssue);
  const eligible = useMemo(() => (tests ?? []).filter((test) => !test.archived && test.variantSourceTestId === 0n && test.type === type &&
    (test.sectionQuotas.length > 0 || (test.type === TestType.PRE_EXAM && test.questionCount > 0))), [tests, type]);
  const faculties = issuing
    ? [...new Set(eligible.map((test) => test.faculty))].map((value) => ({ value, label: educationFacultyOptionLabels[value] ?? String(value) }))
    : educationFacultyOptions;
  const courses = faculty === null ? [] : issuing
    ? [...new Set(eligible.filter((test) => test.faculty === faculty).map((test) => test.course))].sort((a, b) => a - b)
    : educationCoursesByFaculty[faculty] ?? [];
  const subjects = faculty === null || course === null ? [] : issuing
    ? [...new Set(eligible.filter((test) => test.faculty === faculty && test.course === course).map((test) => disciplineTitle(test.discipline, test.subject)))]
    : type === TestType.GIA ? [educationSpecialtyOptions.find((item) => item.facultyCode === faculty)?.label ?? ""].filter(Boolean)
    : [...new Set([...educationDisciplineCatalog.filter((item) => item.facultyCode === faculty && item.course === course).map((item) => item.subject),
        ...(type === TestType.CURRENT && course === UserStudentCourse.FIRST ? ["Анатомия"] : [])])].sort((a, b) => a.localeCompare(b, "ru"));
  const matches = eligible.filter((test) => test.faculty === faculty && test.course === course &&
    disciplineTitle(test.discipline, test.subject) === subject && test.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const pageCount = Math.max(1, Math.ceil(matches.length / size));
  const visible = matches.slice((page - 1) * size, page * size);
  const chooseSubject = (value: string) => {
    if (!issuing && faculty !== null && course !== null) { onCreate?.({ faculty, course, subject: value }); return; }
    setSubject(value); setPage(1); setQuery(""); setSelected([]);
  };
  const back = () => {
    if (subject !== null) { setSubject(null); setSelected([]); }
    else if (course !== null) setCourse(null);
    else if (faculty !== null) setFaculty(null);
    else onCancel();
  };
  const title = subject !== null ? "Выберите тесты" : course !== null ? "Выберите дисциплину" : faculty !== null ? "Выберите курс" : "Выберите факультет";
  return <Card className="testing-panel space-y-4">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 className="m-0 text-xl font-semibold">{tr(title)}</h2>
      <p className="mb-0 mt-1 testing-help">{[faculty !== null ? educationFacultyOptionLabels[faculty] : null, course !== null ? educationCourseTitle(course) : null, subject].filter(Boolean).map((value) => tr(value!)).join(" · ")}</p></div>
      <Button type="button" variant="outline" onClick={back}><ArrowLeft className="size-4" />{tr("Назад")}</Button>
    </header>
    {subject === null ? <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
      {(faculty === null ? faculties.map((item) => ({ key: String(item.value), label: item.label, select: () => setFaculty(item.value) }))
        : course === null ? courses.map((value) => ({ key: String(value), label: educationCourseTitle(value), select: () => setCourse(value) }))
        : subjects.map((value) => ({ key: value, label: value, select: () => chooseSubject(value) }))).map((item) =>
        <button key={item.key} type="button" onClick={item.select} className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3 text-left text-base font-medium hover:border-violet-300 hover:bg-violet-50"><span>{tr(item.label)}</span><ChevronRight className="size-4 shrink-0 text-slate-400" /></button>)}
      {(faculty === null ? faculties.length : course === null ? courses.length : subjects.length) === 0 && <p className="text-sm text-slate-500">{tr("Нет доступных записей.")}</p>}
    </div> : <>
      <label className="block space-y-1.5 font-medium">{tr("Поиск по названию")}
        <input className="block w-full rounded-lg border border-slate-200 px-3 py-2" type="search" value={query} onChange={(event) => { setQuery(event.target.value); setPage(1); }} placeholder={tr("Введите название теста")} />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <span className="testing-help" role="status">{tr("Выбрано:")} {selected.length}</span>
        <Button type="button" variant="outline" disabled={!matches.length} onClick={() => setSelected((current) => [...new Set([...current, ...matches.map((test) => test.id.toString())])])}>{tr("Выбрать все найденные")}</Button>
        <Button type="button" variant="outline" disabled={!selected.length} onClick={() => setSelected([])}>{tr("Снять выбор")}</Button>
      </div>
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">{visible.map((test) => <label key={test.id.toString()} className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 bg-white p-3">
        <input type="checkbox" className="mt-1 accent-violet-700" checked={selected.includes(test.id.toString())} onChange={(event) => setSelected((current) => event.target.checked ? [...current, test.id.toString()] : current.filter((id) => id !== test.id.toString()))} />
        <ClipboardCheck className="size-4 shrink-0 text-violet-700" /><span><strong className="block text-sm">{test.title}</strong><span className="text-xs text-slate-500">{tr("Вопросов")}: {test.sectionQuotas.length ? test.sectionQuotas.reduce((n, q) => n + q.questionCount, 0) : test.questionCount}</span></span>
      </label>)}</div>
      {!matches.length && <p className="m-0 testing-help">{tr("По заданным условиям тестов нет.")}</p>}
      {matches.length > 10 && <TestingPagination page={page} pageCount={pageCount} pageSize={size} totalItems={matches.length} onPageChange={setPage} onPageSizeChange={(n) => { setSize(n); setPage(1); }} />}
      <div className="flex justify-end"><Button type="button" disabled={!selected.length} onClick={() => onIssue?.(eligible.filter((test) => selected.includes(test.id.toString())))}>{tr("Выдать выбранные")} · {selected.length}</Button></div>
    </>}
  </Card>;
}
