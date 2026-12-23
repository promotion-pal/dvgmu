import { sectionQuestionPools, initialSectionQuotaValues, saveStoredFile } from "./testing.utils";
import { memo, useEffect, useRef, useState, type FormEvent } from "react";
import { AlertCircle, Archive as ArchiveIcon, ArchiveRestore, ArrowLeft, Building2, CalendarCheck, CheckCircle2, Download, ChevronDown, ChevronRight, ClipboardCheck, Copy, Eye, GraduationCap, ListChecks, Pencil, RotateCcw, Shuffle, SlidersHorizontal, UsersRound, X } from "lucide-react";
import { SessionMode, SessionStatus, TestType, fetchTest, generateTestQuestionDocument } from "./test.api";
import { UserPermission } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { useCommonAccess } from "@/shared/components/wrapper";
import type { Test, TestSession, TestSummary } from "./test.api";
import { useUserProvider } from "@/widgets/session";
import { UserStudentCourse, UserStudentFaculty } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { educationCourseTitle, educationCoursesByFaculty, educationFacultyLabels, educationFacultyOptionLabels, educationFacultyOptions } from "@/widgets/education/education.catalog";
import { Button } from "@/shared/ui/button";
import { CommonPopover } from "@/shared/components/menu";
import { Card } from "@/shared/ui/card";
import { useTestingLanguage } from "@/widgets/test/testing-i18n";
import type { CatalogCategory, DatePreset } from "./testing.types";
import { EmptyPanel, TabButton, TestingPagination, inputClass, questionNumber } from "./test-common.ui";
import { dateMatchesRange, disciplineTitle, errorMessage, formatSessionDateTime, questionCountTitle, sessionCountTitle, testCategoryTitle, timestampDate } from "./testing.utils";


function CatalogNavigationCard({ title, description, count, icon: Icon, onClick }: { title: string; description: string; count: number; icon: typeof Building2; onClick: () => void }) {
  const { tr } = useTestingLanguage();
  return <button type="button" onClick={onClick} className="group flex min-h-36 items-center gap-5 rounded-2xl border border-slate-200 bg-white p-6 text-left transition hover:border-blue-300 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700">
    <span className="testing-card-icon"><Icon aria-hidden="true" /></span>
    <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-slate-900">{tr(title)}</span><span className="mt-1 block text-xs text-slate-500">{tr(description)}</span></span>
    <span className="shrink-0 text-xs text-slate-500">{tr(count + (count === 1 ? " тест" : " тестов"))}</span>
    <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-violet-700" />
  </button>;
}

export function TestCatalog({ tests, assignedTestIds, category, onIssue, onView, onEdit, onArchive, onConfigureStructure, onClone }: {
  tests: TestSummary[];
  assignedTestIds?: ReadonlySet<bigint>;
  category: CatalogCategory;
  onClone: (test: TestSummary) => void;
  onConfigureStructure: (test: TestSummary) => void;
  onIssue: (test: TestSummary) => void;
  onView: (test: TestSummary) => void;
  onEdit: (test: TestSummary) => void;
  onArchive: (test: TestSummary) => void;
}) {
  const { tr } = useTestingLanguage();
  const access = useCommonAccess();
  const canManageCurrent = access.hasPermission(UserPermission.TEST_MANAGE) || access.hasPermission(UserPermission.TEST_CURRENT_MANAGE);
  const canManageExam = access.hasPermission(UserPermission.TEST_MANAGE) || access.hasPermission(UserPermission.TEST_EXAM_MANAGE);
  const showGiaBanks = canManageExam && (category === "all" || category === "gia");
  const showCurrent = canManageCurrent && (category === "all" || category === "current");
  const showExam = canManageExam && (category === "all" || category === "exam");
  const availableTests = tests.filter((test) =>
    (showGiaBanks && test.type === TestType.GIA && test.variantSourceTestId === 0n) ||
    (showCurrent && test.type === TestType.CURRENT) ||
    (showExam && (test.type === TestType.PRE_EXAM || test.type === TestType.EXAM))
  );
  const [selection, setSelection] = useState<{ category: CatalogCategory; faculty: UserStudentFaculty | null; course: UserStudentCourse | null }>({ category, faculty: null, course: null });
  const faculty = selection.category === category ? selection.faculty : null;
  const course = selection.category === category ? selection.course : null;
  const facultyOptions = [...new Set(availableTests.map((test) => test.faculty))].sort((a, b) => a - b).map((value) => ({
    value,
    label: educationFacultyOptionLabels[value] ?? educationFacultyLabels[value] ?? "Факультет не указан",
  }));
  const courseOptions = faculty === null ? [] : [...new Set(availableTests.filter((test) => test.faculty === faculty).map((test) => test.course))].sort((a, b) => a - b);
  const facultyTests = faculty === null ? [] : availableTests.filter((test) => test.faculty === faculty);
  const courseTests = faculty === null || course === null ? [] : facultyTests.filter((test) => test.course === course);
  const currentTests = courseTests.filter((test) => test.type === TestType.CURRENT);
  const preExamTests = courseTests.filter((test) => test.type === TestType.PRE_EXAM);
  const legacyExamTests = courseTests.filter((test) => test.type === TestType.EXAM);
  const giaBanks = courseTests.filter((test) => test.type === TestType.GIA && test.variantSourceTestId === 0n);
  const selectFaculty = (value: UserStudentFaculty) => setSelection({ category, faculty: value, course: null });
  const selectCourse = (value: UserStudentCourse) => setSelection({ category, faculty, course: value });
  const goBack = () => setSelection((current) => current.category !== category ? { category, faculty: null, course: null }
    : current.course !== null ? { ...current, course: null }
      : current.faculty !== null ? { ...current, faculty: null }
        : current);
  const testsForFaculty = (value: UserStudentFaculty) => availableTests.filter((test) => test.faculty === value);
  const testsForCourse = (value: UserStudentCourse) => facultyTests.filter((test) => test.course === value);

  if (!showCurrent && !showExam && !showGiaBanks) return <EmptyPanel title={tr("Нет доступа к разделу")} description={tr("Для этого раздела тестирования не назначено право доступа.")} />;
  return <div aria-label={tr("Банк тестов")} className="space-y-6">
    {faculty === null ? <section className="space-y-5">
      <h2 className="m-0 text-lg font-semibold text-slate-900">{tr("Выберите факультет")}</h2>
      {facultyOptions.length ? <div className="!mt-6 grid gap-5 sm:grid-cols-2 xl:grid-cols-3">{facultyOptions.map((item) => <CatalogNavigationCard key={item.value} title={item.label} description="Перейти к курсам факультета" count={testsForFaculty(item.value).length} icon={Building2} onClick={() => selectFaculty(item.value)} />)}</div>
        : <EmptyPanel title={tr("Банк тестов пуст")} description={tr("Добавьте тесты, чтобы они появились в банке.")} />}
    </section> : course === null ? <section className="space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="m-0 text-lg font-semibold text-slate-900">{tr("Выберите курс")}</h2><p className="m-0 mt-2 text-sm text-slate-500">{tr(educationFacultyOptionLabels[faculty] ?? String(faculty))}</p></div><Button type="button" variant="outline" onClick={goBack}><ArrowLeft aria-hidden="true" className="size-4" />{tr("К факультетам")}</Button></header>
      {courseOptions.length ? <div className="!mt-6 grid gap-5 sm:grid-cols-2 xl:grid-cols-3">{courseOptions.map((value) => <CatalogNavigationCard key={value} title={educationCourseTitle(value)} description="Показать тесты курса" count={testsForCourse(value).length} icon={GraduationCap} onClick={() => selectCourse(value)} />)}</div>
        : <EmptyPanel title={tr("Для факультета нет тестов")} description={tr("Выберите другой факультет или создайте тест для этого факультета.")} />}
    </section> : <section className="space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="m-0 text-lg font-semibold text-slate-900">{tr("Тесты курса")} · {tr(educationCourseTitle(course))}</h2><p className="m-0 mt-1 text-sm text-slate-500">{tr(educationFacultyOptionLabels[faculty] ?? String(faculty))} · {tr(courseTests.length + (courseTests.length === 1 ? " тест" : " тестов"))}</p></div><Button type="button" variant="outline" onClick={goBack}><ArrowLeft aria-hidden="true" className="size-4" />{tr("К курсам")}</Button></header>
      {giaBanks.length > 0 && <TestGroup showHeader={false} title={tr("Банк вопросов ГИА")} tests={giaBanks} onIssue={onIssue} onView={onView} onEdit={onEdit} onArchive={onArchive} assignedTestIds={assignedTestIds} onConfigureStructure={onConfigureStructure} onClone={onClone} />}
      {currentTests.length > 0 && <TestGroup showHeader={false} title={tr("Текущий контроль")} description={tr("Самостоятельное тестирование или прохождение под контролем преподавателя.")} tests={currentTests} onConfigureStructure={onConfigureStructure} onClone={onClone} onIssue={onIssue} onView={onView} onEdit={onEdit} onArchive={onArchive} assignedTestIds={assignedTestIds} />}
      {preExamTests.length > 0 && <TestGroup showHeader={false} title={tr("Предэкзаменационное тестирование")} tests={preExamTests} onConfigureStructure={onConfigureStructure} onClone={onClone} onIssue={onIssue} onView={onView} onEdit={onEdit} onArchive={onArchive} assignedTestIds={assignedTestIds} />}
      {legacyExamTests.length > 0 && <TestGroup showHeader={false} title={tr("Экзаменационные тесты")} tests={legacyExamTests} onConfigureStructure={onConfigureStructure} onClone={onClone} onIssue={onIssue} onView={onView} onEdit={onEdit} onArchive={onArchive} assignedTestIds={assignedTestIds} />}
      {courseTests.length === 0 && <EmptyPanel title={tr("В этом курсе тестов пока нет")} description={tr("Выберите другой курс или создайте тест для этого курса.")} />}
    </section>}
  </div>;
}

export function TestStructureDialog({ source, busy, error, onClose, onSave, onAssignSections }: { source: TestSummary; busy: boolean; error: string; onClose: () => void; onSave: (testId: bigint, quotas: { section: string; questionCount: number }[]) => Promise<void>; onAssignSections: (test: Test, section: string) => Promise<Test | null> }) {
  const { tr } = useTestingLanguage();
  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialogRef.current?.showModal(); }, []);
  return <dialog ref={dialogRef} aria-labelledby="gia-structure-title" className="m-auto max-h-[90dvh] w-[min(72rem,calc(100%-2rem))] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 text-slate-900 shadow-xl backdrop:bg-slate-950/50 sm:p-6" onCancel={(event) => { if (busy) event.preventDefault(); else onClose(); }}>
    <header className="mb-4 flex items-start justify-between gap-3"><div><h2 className="m-0 text-lg font-semibold" id="gia-structure-title">{tr("Структура теста")}</h2><p className="mb-0 mt-1 text-sm text-slate-500">{source.title}</p></div><Button aria-label={tr("Закрыть")} disabled={busy} onClick={onClose} size="icon" type="button" variant="outline"><X aria-hidden="true" className="size-4" /></Button></header>
    {error && <p className="mb-3 text-sm text-red-700" role="alert">{tr(error)}</p>}
    <TestStructureEditor source={source} busy={busy} onSave={onSave} onAssignSections={onAssignSections} />
  </dialog>;
}
export const MemoTestCatalog = memo(TestCatalog);

export function ArchiveManager({ tests, sessions, busy, onRestoreTest, onRestoreSession }: { tests: TestSummary[]; sessions: TestSession[]; busy: boolean; onRestoreTest: (test: TestSummary) => void; onRestoreSession: (session: TestSession) => void }) {
  const { tr } = useTestingLanguage();
  const [section, setSection] = useState<"tests" | "sessions">("tests");
  const [query, setQuery] = useState("");
  const [faculty, setFaculty] = useState("all");
  const [course, setCourse] = useState("all");
  const [discipline, setDiscipline] = useState("all");
  const [type, setType] = useState("all");
  const [sessionStatus, setSessionStatus] = useState("all");
  const [sessionMode, setSessionMode] = useState("all");
  const [datePreset, setDatePreset] = useState<DatePreset>("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [sort, setSort] = useState<"newest" | "oldest">("newest");
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [pageSize, setPageSize] = useState(25);
  const [page, setPage] = useState(1);
  const isTests = section === "tests";
  const search = query.trim().toLocaleLowerCase();
  const activeFilterCount = Number(faculty !== "all") + Number(course !== "all") + Number(discipline !== "all") + Number(type !== "all") +
    Number(sessionStatus !== "all") + Number(sessionMode !== "all") + Number(datePreset !== "all" || Boolean(dateFrom || dateTo)) + Number(sort !== "newest");
  const hasAnyFilters = activeFilterCount > 0 || Boolean(search);
  const resetFilters = () => {
    setQuery(""); setFaculty("all"); setCourse("all"); setDiscipline("all"); setType("all");
    setSessionStatus("all"); setSessionMode("all"); setDatePreset("all"); setDateFrom(""); setDateTo(""); setSort("newest"); setPage(1);
  };
  const matchesDate = (createdAt?: TestSummary["createdAt"]) => dateMatchesRange(timestampDate(createdAt), datePreset, dateFrom, dateTo);
  const matchesDimensions = (item: Pick<TestSummary, "faculty" | "course" | "discipline" | "type">) =>
    (faculty === "all" || String(item.faculty) === faculty) &&
    (course === "all" || String(item.course) === course) &&
    (discipline === "all" || disciplineTitle(item.discipline) === discipline) &&
    (type === "all" || String(item.type) === type);
  const filteredTests = tests.filter((test) =>
    (!search || `${test.title} ${test.subject}`.toLocaleLowerCase().includes(search)) &&
    matchesDimensions(test) && matchesDate(test.createdAt)
  ).sort((a, b) => {
    const difference = (timestampDate(a.createdAt)?.getTime() ?? 0) - (timestampDate(b.createdAt)?.getTime() ?? 0);
    return sort === "newest" ? -difference : difference;
  });
  const filteredSessions = sessions.filter((session) => {
    const audience = [...session.students, ...(session.student ? [session.student] : [])]
      .map((student) => `${student.fullName} ${student.recordBook} ${student.groupCode}`).join(" ");
    return (!search || `${session.testTitle} ${session.subject} ${audience}`.toLocaleLowerCase().includes(search)) &&
      matchesDimensions(session) && matchesDate(session.createdAt) &&
      (sessionStatus === "all" || String(session.status) === sessionStatus) &&
      (sessionMode === "all" || String(session.mode) === sessionMode);
  }).sort((a, b) => {
    const difference = (timestampDate(a.createdAt)?.getTime() ?? 0) - (timestampDate(b.createdAt)?.getTime() ?? 0);
    return sort === "newest" ? -difference : difference;
  });
  const total = isTests ? filteredTests.length : filteredSessions.length;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const currentPage = Math.min(page, pageCount);
  const resetPage = (update: () => void) => { update(); setPage(1); };
  const changeSection = (next: "tests" | "sessions") => { setSection(next); resetFilters(); setAdvancedOpen(false); };
  return <section aria-label={tr("Архив тестов и сессий")} className="space-y-4">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div><h2 className="m-0 text-lg font-semibold text-slate-900">{tr("Архив")}</h2></div>
      <div aria-label={tr("Содержимое архива")} className="flex w-fit gap-1 rounded-xl border border-slate-200 bg-white p-1" role="tablist">
        <TabButton active={isTests} onClick={() => changeSection("tests")}>{tr("Тесты ·")} {tests.length}</TabButton>
        <TabButton active={!isTests} onClick={() => changeSection("sessions")}>{tr("Сессии ·")} {sessions.length}</TabButton>
      </div>
    </header>
    <section aria-label={tr("Фильтры архива")} className="testing-panel space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-0 flex-1 basis-52 space-y-1.5 text-sm font-medium text-slate-600">{tr(isTests ? "Поиск по названию" : "Поиск по названию, студенту или группе")}
          <input className={inputClass} type="search" value={query} onChange={(event) => resetPage(() => setQuery(event.target.value))} placeholder={tr(isTests ? "Введите название теста" : "Введите название теста, студента или группы")} />
        </label>
        <button type="button" aria-expanded={advancedOpen} aria-controls="archive-advanced-filters" onClick={() => setAdvancedOpen((open) => !open)}
          className="inline-flex h-10 shrink-0 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500">
          <SlidersHorizontal aria-hidden="true" className="size-4" />
          {tr(advancedOpen ? "Скрыть фильтры" : "Показать фильтры")}
          {activeFilterCount > 0 && <span className="rounded-full bg-sky-100 px-2 py-0.5 text-xs font-semibold text-sky-800">{activeFilterCount}</span>}
          <ChevronDown aria-hidden="true" className={`size-4 transition-transform ${advancedOpen ? "rotate-180" : ""}`} />
        </button>
        {hasAnyFilters && <Button type="button" variant="outline" onClick={resetFilters}><RotateCcw aria-hidden="true" className="size-4" />{tr("Сбросить фильтры")}</Button>}
      </div>
      {advancedOpen && <div id="archive-advanced-filters" className="flex flex-wrap items-end gap-3 border-t border-slate-200 pt-3">
        <EducationFilterSelects faculty={faculty} course={course} onFacultyChange={(value) => resetPage(() => { setFaculty(value); setCourse("all"); })} onCourseChange={(value) => resetPage(() => setCourse(value))} />
        <label className="min-w-0 space-y-1.5 text-sm font-medium text-slate-600">{tr("Дисциплина")}
          <select className={inputClass} value={discipline} onChange={(event) => resetPage(() => setDiscipline(event.target.value))}>
            <option value="all">{tr("Все дисциплины")}</option>
            {[...new Set((isTests ? tests : sessions).map((item) => disciplineTitle(item.discipline, item.subject)).filter(Boolean))].sort((a, b) => a.localeCompare(b, "ru")).map((value) => <option key={value} value={value}>{tr(value)}</option>)}
          </select>
        </label>
        <label className="min-w-0 space-y-1.5 text-xs font-medium text-slate-600">{tr("Тип теста")}
          <select className={`${inputClass} h-9 !w-56 px-2.5 text-xs`} value={type} onChange={(event) => resetPage(() => setType(event.target.value))}>
            <option value="all">{tr("Все типы")}</option>
            {[TestType.CURRENT, TestType.EXAM, TestType.PRE_EXAM, TestType.GIA].map((value) => <option key={value} value={value}>{tr(testCategoryTitle(value))}</option>)}
          </select>
        </label>
        {!isTests && <>
          <label className="min-w-0 space-y-1.5 text-xs font-medium text-slate-600">{tr("Статус сессии")}
            <select className={`${inputClass} h-9 !w-36 px-2.5 text-xs`} value={sessionStatus} onChange={(event) => resetPage(() => setSessionStatus(event.target.value))}>
              <option value="all">{tr("Все статусы")}</option><option value={SessionStatus.OPEN}>{tr("Открыта")}</option><option value={SessionStatus.CLOSED}>{tr("Закрыта")}</option>
            </select>
          </label>
          <label className="min-w-0 space-y-1.5 text-xs font-medium text-slate-600">{tr("Формат")}
            <select className={`${inputClass} h-9 !w-40 px-2.5 text-xs`} value={sessionMode} onChange={(event) => resetPage(() => setSessionMode(event.target.value))}>
              <option value="all">{tr("Любой формат")}</option><option value={SessionMode.SELF}>{tr("Самостоятельно")}</option><option value={SessionMode.SUPERVISED}>{tr("Под контролем")}</option>
            </select>
          </label>
        </>}
        <DateRangeControl preset={datePreset} dateFrom={dateFrom} dateTo={dateTo} onPresetChange={(value) => resetPage(() => setDatePreset(value))}
          onDateFromChange={(value) => resetPage(() => setDateFrom(value))} onDateToChange={(value) => resetPage(() => setDateTo(value))} label={tr("Дата создания")} />
        <label className="w-36 space-y-1.5 text-xs font-medium text-slate-600">{tr("Порядок")}
          <select aria-label={tr("Сортировка по дате создания")} className={`${inputClass} h-9 !w-full px-2.5 text-xs`} value={sort} onChange={(event) => resetPage(() => setSort(event.target.value as "newest" | "oldest"))}><option value="newest">{tr("Сначала новые")}</option><option value="oldest">{tr("Сначала старые")}</option></select>
        </label>
      </div>}
    </section>
    {total === 0 ? isTests && tests.length === 0
      ? <EmptyPanel title={tr("Архивных тестов нет")} description={tr("Архивированные тесты появятся здесь.")} />
      : !isTests && sessions.length === 0
        ? <EmptyPanel title={tr("Архивных сессий нет")} description={tr("Архивированные сессии появятся здесь.")} />
        : <p className="m-0 testing-help">{tr("По заданным условиям записей нет.")}</p>
      : isTests
        ? <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{filteredTests.slice((currentPage - 1) * pageSize, currentPage * pageSize).map((test) => <Card className="gap-3 p-4" key={test.id.toString()}>
          <div className="flex items-start gap-3"><span className="testing-card-icon"><ArchiveRestore aria-hidden="true" /></span><div className="min-w-0 flex-1"><h3 className="m-0 break-words text-sm font-semibold text-slate-900">{test.title}</h3><p className="mb-0 mt-1 text-xs text-slate-500">{tr(testCategoryTitle(test.type))} · {tr(questionCountTitle(test.questionCount))}</p></div></div>
          <Button className="w-full" type="button" variant="outline" disabled={busy} onClick={() => onRestoreTest(test)}><RotateCcw aria-hidden="true" className="size-4" />{tr("Восстановить тест")}</Button>
        </Card>)}</div>
        : <div className="space-y-2">{filteredSessions.slice((currentPage - 1) * pageSize, currentPage * pageSize).map((session) => <Card className="flex flex-wrap items-center justify-between gap-3 p-3.5 sm:px-4" key={session.id.toString()}>
          <div className="flex min-w-0 items-start gap-3"><span className="testing-card-icon"><ArchiveRestore aria-hidden="true" /></span><div className="min-w-0"><h3 className="m-0 break-words text-sm font-semibold text-slate-900">{session.testTitle}</h3><p className="mb-0 mt-1 text-xs text-slate-500">{tr(testCategoryTitle(session.type))} · {formatSessionDateTime(session.createdAt)}</p></div></div>
          <Button className="shrink-0" type="button" variant="outline" disabled={busy} onClick={() => onRestoreSession(session)}><RotateCcw aria-hidden="true" className="size-4" />{tr("Восстановить сессию")}</Button>
        </Card>)}</div>}
    {total > 10 && <TestingPagination page={currentPage} pageCount={pageCount} pageSize={pageSize} totalItems={total}
      onPageChange={setPage} onPageSizeChange={(size) => { setPageSize(size); setPage(1); }} />}
  </section>;
}

export function ExamSectionCard({ title, description, count, countLabel = "тестов", onClick }: { title: string; description: string; count: number; countLabel?: "тестов" | "сессий"; onClick: () => void }) {
  const { tr } = useTestingLanguage();
  return <button className="group flex min-h-20 items-center gap-2.5 rounded-xl border border-slate-200 bg-white p-3 text-left transition hover:border-violet-300 hover:bg-violet-50/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-600" onClick={onClick} type="button">
    <span className="testing-card-icon"><ClipboardCheck aria-hidden="true" /></span>
    <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-slate-900">{tr(title)}</span><span className="mt-0.5 block text-xs text-slate-500">{tr(description)}</span></span>
    <span className="shrink-0 text-xs text-slate-500">{countLabel === "сессий" ? tr(sessionCountTitle(count)) : tr(count + (count === 1 ? " тест" : " тестов"))}</span>
    <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-violet-700" />
  </button>;
}

function TestGroup({ title, description, tests, assignedTestIds, onIssue, onView, onEdit, onArchive, emptyMessage, hasFilters = false, filterKey = "", canIssueTests = true, onConfigureStructure, onClone, showHeader = true }: {
  title: string;
  showHeader?: boolean;
  description?: string;
  tests: TestSummary[];
  assignedTestIds?: ReadonlySet<bigint>;
  onIssue: (test: TestSummary) => void;
  onView: (test: TestSummary) => void;
  onEdit: (test: TestSummary) => void;
  onArchive: (test: TestSummary) => void;
  emptyMessage?: string;
  hasFilters?: boolean;
  filterKey?: string;
  canIssueTests?: boolean;
  onClone: (test: TestSummary) => void;
  onConfigureStructure?: (test: TestSummary) => void;
}) {
  const { tr } = useTestingLanguage();
  const [pageState, setPageState] = useState({ key: filterKey, page: 1 });
  const [pageSize, setPageSize] = useState(25);
  const pageCount = Math.max(1, Math.ceil(tests.length / pageSize));
  const page = Math.min(pageState.key === filterKey ? pageState.page : 1, pageCount);
  const visibleTests = tests.slice((page - 1) * pageSize, page * pageSize);
  const header = <header className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0"><h3 className="m-0 flex items-center gap-2 text-base font-semibold text-slate-900"><span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-violet-500" />{tr(title)}</h3>{description && <p className="mb-0 mt-1 text-sm text-slate-500">{tr(description)}</p>}</div>
    </div>
    {tests.length === 0 && (hasFilters || emptyMessage) && <p className="m-0 border-t border-slate-100 pt-3 text-sm text-slate-500">{tr(hasFilters ? "По заданным условиям тестов нет." : emptyMessage!)}</p>}
  </header>;
  const testCards = tests.length === 0
    ? (hasFilters || emptyMessage) ? null : <p className="m-0 px-1 py-2 text-sm text-slate-500">{tr("В этом блоке пока нет тестов.")}</p>
    : <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{visibleTests.map((test) => <MemoTestCard key={test.id.toString()} test={test} assigned={assignedTestIds?.has(test.id) ?? false} onIssue={onIssue} onView={onView} onEdit={onEdit} onArchive={onArchive} canIssueTest={canIssueTests} onConfigureStructure={onConfigureStructure} onClone={onClone} />)}</div>;
  return <section aria-label={tr(title)} className="space-y-3">
    {showHeader && <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4">{header}</div>}
    {testCards}
    {!showHeader && tests.length === 0 && (hasFilters || emptyMessage) && <p className="m-0 border-t border-slate-100 pt-3 text-sm text-slate-500">{tr(hasFilters ? "По заданным условиям тестов нет." : emptyMessage!)}</p>}
    {tests.length > 10 && <TestingPagination page={page} pageCount={pageCount} pageSize={pageSize} totalItems={tests.length}
      onPageChange={(next) => setPageState({ key: filterKey, page: next })}
      onPageSizeChange={(size) => { setPageSize(size); setPageState({ key: filterKey, page: 1 }); }} />}
  </section>;
}
function TestStructureEditor({ source, busy, onSave, onAssignSections }: { source: TestSummary; busy: boolean; onSave: (testId: bigint, quotas: { section: string; questionCount: number }[]) => Promise<void>; onAssignSections: (test: Test, section: string) => Promise<Test | null> }) {
  const { tr } = useTestingLanguage();
  const [sourceTest, setSourceTest] = useState<Test | null>(null);
  const [loadError, setLoadError] = useState("");
  const [sectionName, setSectionName] = useState("Раздел 1");
  const [quotas, setQuotas] = useState<{ section: string; questionCount: number }[]>([]);
  const sectionPools = sourceTest ? sectionQuestionPools(sourceTest) : [];
  const poolKey = sectionPools.map((pool) => `${pool.section}:${pool.available}`).join("\u0000");
  const totalQuestions = quotas.reduce((total, quota) => total + quota.questionCount, 0);
  const totalAvailable = sectionPools.reduce((total, pool) => total + pool.available, 0);
  const hasCompleteSections = sectionPools.length > 0 && sectionPools.every((pool) => pool.section.trim() !== "");
  const unassignedQuestions = sourceTest?.questions.filter((question) => !question.section.trim()).length ?? 0;

  const assignUnassignedQuestions = async () => {
    if (!sourceTest || !sectionName.trim() || busy) return;
    const updated = await onAssignSections(sourceTest, sectionName.trim());
    if (updated) setSourceTest(updated);
  };

  useEffect(() => {
    let cancelled = false;
    setSourceTest(null);
    setLoadError("");
    void fetchTest(source.id).then((test) => { if (!cancelled) setSourceTest(test); }).catch((cause) => { if (!cancelled) setLoadError(errorMessage(cause)); });
    return () => { cancelled = true; };
  }, [source.id]);

  useEffect(() => {
    if (!sourceTest) { setQuotas([]); return; }
    const saved = sourceTest.sectionQuotas;
    const target = saved.length ? saved.reduce((sum, quota) => sum + quota.questionCount, 0) : totalAvailable;
    setQuotas(initialSectionQuotaValues(sectionPools, saved.length ? saved : undefined, target));
  }, [sourceTest?.id, poolKey]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!sourceTest || !hasCompleteSections || totalQuestions < 1 || busy) return;
    void onSave(sourceTest.id, quotas.filter((quota) => quota.questionCount > 0));
  };

  return <form className="space-y-3" onSubmit={submit}>
      {loadError && <p className="m-0 text-sm text-red-700" role="alert">{tr(loadError)}</p>}
      {!loadError && !sourceTest && <p className="m-0 text-sm text-slate-500">{tr("Загружаю банк вопросов…")}</p>}
      {sourceTest && !hasCompleteSections && <div className="space-y-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
        <p className="m-0">{tr("Для настройки структуры сначала назначьте разделы вопросам без раздела.")} {tr("Вопросов без раздела:")} {unassignedQuestions}</p>
        <div className="flex flex-wrap items-end gap-2">
          <label className="min-w-56 flex-1 space-y-1">{tr("Название раздела")}
            <input className={inputClass} maxLength={120} value={sectionName} onChange={(event) => setSectionName(event.target.value)} placeholder={tr("Например, Раздел 1")} />
          </label>
          <Button type="button" disabled={busy || !unassignedQuestions || !sectionName.trim()} onClick={() => void assignUnassignedQuestions()}>{tr("Назначить раздел")}</Button>
        </div>
      </div>}
      {sourceTest && hasCompleteSections && <div className="space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2"><h4 className="m-0 text-sm font-semibold text-slate-800">{tr("Количество вопросов по разделам")}</h4><span className="text-xs font-medium text-slate-600">{totalQuestions} {tr("из")} {totalAvailable} {tr("вопросов")}</span></div>
        <div className="space-y-2">{sectionPools.map((pool, index) => <div className="grid items-center gap-2 rounded-lg border border-slate-200 p-3 sm:grid-cols-[minmax(0,1fr)_auto]" key={pool.section}>
          <div><strong>{pool.label}</strong><p className="m-0 testing-help">{tr("В банке:")} {pool.available}</p></div>
          <label className="flex items-center gap-3">{tr("В набор")}<input aria-label={tr`Количество вопросов из раздела ${pool.label}`} className={`${inputClass} !w-24`} type="number" min={0} max={pool.available} step={1} value={quotas[index]?.questionCount ?? 0} onChange={(event) => { const count = Math.max(0, Math.min(pool.available, Math.trunc(Number(event.target.value) || 0))); setQuotas((current) => current.map((quota, quotaIndex) => quotaIndex === index ? { ...quota, questionCount: count } : quota)); }} /></label>
        </div>)}</div>
      </div>}
      <div className="flex justify-end border-t border-slate-100 pt-3"><Button className="gap-2 bg-violet-700 text-white hover:bg-violet-800" disabled={busy || !sourceTest || !hasCompleteSections || totalQuestions < 1} type="submit"><Shuffle aria-hidden="true" className="size-4" />{busy ? tr("Сохраняю…") : tr("Сохранить структуру")}</Button></div>
    </form>;
}

function TestCard({ test, assigned = false, onIssue, onView, onEdit, onArchive, canIssueTest = true, onConfigureStructure, onClone }: { test: TestSummary; assigned?: boolean; onIssue: (test: TestSummary) => void; onView: (test: TestSummary) => void; onEdit: (test: TestSummary) => void; onArchive: (test: TestSummary) => void; canIssueTest?: boolean; onConfigureStructure?: (test: TestSummary) => void; onClone: (test: TestSummary) => void }) {
  const { tr } = useTestingLanguage();
  const access = useCommonAccess();
  const canManage = test.type === TestType.CURRENT
    ? access.hasPermission(UserPermission.TEST_MANAGE) || access.hasPermission(UserPermission.TEST_CURRENT_MANAGE)
    : access.hasPermission(UserPermission.TEST_MANAGE) || access.hasPermission(UserPermission.TEST_EXAM_MANAGE);
  const canIssue = canIssueTest && canManage;
  const ready = test.questionCount > 0 && (test.variantSourceTestId > 0n || test.sectionQuotas.length > 0 || test.type === TestType.PRE_EXAM);
  const canConfigure = canManage && onConfigureStructure && test.variantSourceTestId === 0n;
  const metadataChipClass = "inline-flex min-w-0 max-w-full items-baseline rounded-full border px-2.5 py-1 text-xs font-medium";
  return <Card className="testing-panel testing-test-card relative h-full gap-2.5 shadow-none">
    <div className="absolute right-3 top-3 flex items-center gap-1.5">
      <span aria-label={tr(questionCountTitle(test.questionCount))} className="grid size-7 place-items-center rounded-full bg-slate-100 text-slate-600" role="img" title={tr(questionCountTitle(test.questionCount))}><ListChecks aria-hidden="true" className="size-4" /></span>
      <span aria-label={tr(ready ? "Готов к выдаче" : "Требует настройки")} className={`grid size-7 place-items-center rounded-full ${ready ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`} role="img" title={tr(ready ? "Готов к выдаче" : "Требует настройки")}>{ready ? <CheckCircle2 aria-hidden="true" className="size-4" /> : <AlertCircle aria-hidden="true" className="size-4" />}</span>
      {assigned && <span aria-label={tr("Активная сессия")} className="grid size-7 place-items-center rounded-full bg-violet-50 text-violet-700" role="img" title={tr("Активная сессия")}><CalendarCheck aria-hidden="true" className="size-4" /></span>}
      <CommonPopover triggerLabel={tr("Действия")} items={[
        ...(canManage && test.variantSourceTestId === 0n ? [{ label: tr("Копировать банк"), icon: <Copy aria-hidden="true" className="size-4" />, onClick: () => onClone(test) }] : []),
        ...(canManage ? [{ label: tr("В архив"), icon: <ArchiveIcon aria-hidden="true" className="size-4" />, onClick: () => {
          if (window.confirm(tr("Переместить тест и его сессии в архив?"))) onArchive(test);
        } }] : []),
      ]} />
    </div>
    <header className={`flex min-w-0 items-center gap-2.5 ${assigned ? "pr-36" : "pr-28"}`}>
      <span className="testing-card-icon"><ClipboardCheck aria-hidden="true" /></span>
      <h4 className="m-0 min-w-0 flex-1 break-words text-base font-semibold text-slate-900">{test.title}</h4>
    </header>
    <div aria-label={test.type === TestType.GIA ? tr("Специальность и курс") : tr("Дисциплина, курс и факультет")} className="flex flex-wrap gap-1">
      <span className={`${metadataChipClass} border-violet-200 bg-violet-50/80 text-violet-900`}><span className="min-w-0 break-words">{tr(disciplineTitle(test.discipline, test.subject))}</span></span>
      <span className={`${metadataChipClass} border-blue-200 bg-blue-50/80 text-blue-900`}>{tr(educationCourseTitle(test.course))}</span>
      {test.type !== TestType.GIA && <span className={`${metadataChipClass} border-emerald-200 bg-emerald-50/80 text-emerald-950`}><span className="min-w-0 break-words">{tr(educationFacultyLabels[test.faculty] ?? "Факультет не указан")}</span></span>}
    </div>
    {test.sectionQuotas.length > 0 && <div className="space-y-1.5 border-t border-slate-100 pt-2" aria-label={tr("Распределение вопросов")}>
      <div className="flex flex-wrap gap-1.5">{test.sectionQuotas.slice(0, 3).map((quota, index) => <span key={quota.section} className={`rounded-md px-2 py-1 text-xs font-medium ${["bg-fuchsia-50 text-fuchsia-800 ring-1 ring-fuchsia-200", "bg-violet-50 text-violet-800 ring-1 ring-violet-200", "bg-blue-50 text-blue-800 ring-1 ring-blue-200"][index % 3]}`}>{quota.section} · {tr(questionCountTitle(quota.questionCount))}</span>)}</div>
      {test.sectionQuotas.length > 3 && <details className="text-xs text-slate-600"><summary className="cursor-pointer text-violet-700">{tr("Все разделы")}</summary><div className="mt-1.5 flex flex-wrap gap-1.5">{test.sectionQuotas.slice(3).map((quota, index) => <span key={quota.section} className={`rounded-md px-2 py-1 font-medium ${["bg-fuchsia-50 text-fuchsia-800 ring-1 ring-fuchsia-200", "bg-violet-50 text-violet-800 ring-1 ring-violet-200", "bg-blue-50 text-blue-800 ring-1 ring-blue-200"][index % 3]}`}>{quota.section} · {tr(questionCountTitle(quota.questionCount))}</span>)}</div></details>}
    </div>}
    <div className="mt-auto flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-2.5">
      <Button type="button" size="sm" variant="outline" onClick={() => onView(test)}><Eye aria-hidden="true" className="size-4" />{tr("Открыть")}</Button>
      {canManage && <Button type="button" size="sm" variant="outline" onClick={() => onEdit(test)}><Pencil aria-hidden="true" className="size-4" />{tr("Редактировать")}</Button>}
      {canConfigure && <Button type="button" size="sm" variant="outline" className={!ready && test.sectionQuotas.length === 0 ? "border-amber-400 bg-amber-50 text-amber-900 ring-2 ring-amber-300 hover:bg-amber-100" : undefined} onClick={() => onConfigureStructure?.(test)}><Shuffle aria-hidden="true" className="size-4" />{tr(!ready && test.sectionQuotas.length === 0 ? "Сформировать раздел" : "Настроить структуру")}</Button>}
      {canIssue && ready && <Button type="button" size="sm" className="testing-primary ml-auto" onClick={() => onIssue(test)}><UsersRound aria-hidden="true" className="size-4" />{tr("Выдать")}</Button>}
    </div>
  </Card>;
}
const MemoTestCard = memo(TestCard);
function TestDetails({ test, onBack, onEdit }: { test: Test; onBack: () => void; onEdit: () => void }) {
  const { tr } = useTestingLanguage();
  const downloadUserDocument = useUserProvider((state) => state.downloadUserDocument);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const exportTest = async () => {
    setExporting(true);
    setExportError("");
    try {
      const file = await generateTestQuestionDocument(test.id);
      saveStoredFile(file, await downloadUserDocument(file.id));
    } catch (cause) {
      setExportError(errorMessage(cause));
    } finally {
      setExporting(false);
    }
  };
  return <Card className="mx-auto w-full max-w-7xl gap-3 p-3 sm:p-4">
    <header className="flex flex-wrap items-start justify-between gap-2">
      <div className="flex min-w-0 items-start gap-2.5">
        <span className="testing-card-icon"><ClipboardCheck aria-hidden="true" /></span>
        <div className="min-w-0">
          <span className="text-[10px] font-semibold uppercase tracking-wide text-violet-700">{tr(testCategoryTitle(test.type))}</span>
          <h2 className="m-0 mt-0.5 break-words text-lg font-semibold leading-5 text-slate-900">{test.title}</h2>
          <p className="mb-0 mt-0.5 text-xs text-slate-500">{tr("Банк тестов ·")} {tr(questionCountTitle(test.questions.length))}</p>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <Button type="button" variant="outline" className="gap-2" onClick={onBack}><ArrowLeft aria-hidden="true" className="size-4" />{tr("К банку")}</Button>
        <CommonPopover comfortable triggerLabel={tr("Действия")} items={[
          { label: exporting ? tr("Формирую документ…") : tr("Экспорт теста с ответами"), icon: <Download aria-hidden="true" className="size-4" />, disabled: exporting, onClick: () => { void exportTest(); } },
          { label: tr("Редактировать"), icon: <Pencil aria-hidden="true" className="size-4" />, onClick: onEdit },
        ]} />
      </div>
    </header>
    {exportError && <p className="m-0 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{tr(exportError)}</p>}

    <section className="flex flex-wrap items-baseline gap-x-4 gap-y-1 border-y border-slate-100 py-2 text-xs" aria-label={tr("Параметры теста")}>
      <TestDetailChip label={test.type === TestType.GIA ? tr("Специальность") : tr("Дисциплина")} value={disciplineTitle(test.discipline, test.subject)} />
      {test.type !== TestType.GIA && <TestDetailChip label={tr("Факультет")} value={tr(educationFacultyOptionLabels[test.faculty] ?? "Факультет не указан")} />}
      <TestDetailChip label={tr("Курс")} value={educationCourseTitle(test.course)} />
    </section>

    <section className="space-y-1" aria-label={tr("Пороги оценок")}>
      <h3 className="m-0 text-[10px] font-semibold uppercase tracking-wide text-slate-500">{tr("Пороги оценок")}</h3>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        <GradeThreshold label={tr("Отлично")} value={test.excellentFromPercent} tone="emerald" />
        <GradeThreshold label={tr("Хорошо")} value={test.goodFromPercent} tone="blue" />
        <GradeThreshold label={tr("Удовлетворительно")} value={test.satisfactoryFromPercent} tone="amber" />
      </div>
    </section>

    <section className="space-y-2" aria-label={tr("Вопросы теста")}>
      <div className="flex items-center justify-between gap-2"><h3 className="m-0 text-sm font-semibold text-slate-900">{tr("Вопросы")}</h3><span className="shrink-0 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-slate-600">{tr(questionCountTitle(test.questions.length))}</span></div>
      <div className="space-y-2">
        {test.questions.map((question, index) => <article key={question.id.toString()} className="border-b border-slate-100 py-2.5 last:border-0">
          <div className="flex min-w-0 items-start gap-2"><span className="grid size-7 shrink-0 place-items-center rounded-lg bg-violet-100 text-xs font-semibold text-violet-800 ring-1 ring-inset ring-violet-200">{questionNumber(index, test.type === TestType.GIA)}</span><div className="min-w-0 flex-1"><h4 className="m-0 break-words pt-0.5 text-sm font-semibold leading-5 text-slate-900">{question.prompt}</h4>{question.section.trim() && <span className="mt-1 inline-flex rounded-full bg-violet-50 px-2 py-0.5 text-[10px] font-medium text-violet-700">{question.section}</span>}</div></div>
          <ul className="mb-0 mt-2 grid list-none gap-1 pl-0 sm:grid-cols-2">
            {question.options.map((option, optionIndex) => <li key={option.id.toString()} className={`flex min-h-9 min-w-0 items-center gap-2 rounded-lg px-2 py-1 text-sm ${option.isCorrect ? "bg-emerald-50/70 text-emerald-900" : "bg-slate-50 text-slate-700"}`}>
              <span className={`grid size-6 shrink-0 place-items-center rounded-md text-[10px] font-semibold ${option.isCorrect ? "bg-white text-emerald-700" : "bg-slate-100 text-slate-500"}`}>{optionIndex + 1}</span>
              <span className="min-w-0 flex-1 break-words">{option.text}</span>
              {option.isCorrect && <span className="ml-auto inline-flex shrink-0 items-center gap-1 rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold text-emerald-700"><CheckCircle2 aria-hidden="true" className="size-3" />{tr("Верный ответ")}</span>}
            </li>)}
          </ul>
        </article>)}
      </div>
    </section>
  </Card>;
}
export const MemoTestDetails = memo(TestDetails);

function TestDetailChip({ label, value }: { label: string; value: string }) {
  const { tr } = useTestingLanguage();
  return <p className="m-0 min-w-0 break-words text-xs"><span className="text-slate-500">{label}:</span> <span className="font-medium text-slate-800">{tr(value)}</span></p>;
}

function GradeThreshold({ label, value, tone }: { label: string; value: number; tone: "emerald" | "blue" | "amber" }) {
  const { tr } = useTestingLanguage();
  const styles = {
    emerald: "text-emerald-700",
    blue: "text-blue-700",
    amber: "text-amber-700",
  };
  return <span className={`text-xs font-medium ${styles[tone]}`}>{label} {tr("от")} {value}%</span>;
}




export function TestListFilters({ faculty, course, sort, datePreset, dateFrom, dateTo, query = "", discipline = "all", disciplines = [], onQueryChange, onDisciplineChange, onReset, onFacultyChange, onCourseChange, onSortChange, onDatePresetChange, onDateFromChange, onDateToChange }: {
  faculty: string;
  course: string;
  sort: "newest" | "oldest";
  datePreset: DatePreset;
  dateFrom: string;
  dateTo: string;
  query?: string;
  discipline?: string;
  disciplines?: string[];
  onQueryChange?: (value: string) => void;
  onDisciplineChange?: (value: string) => void;
  onReset?: () => void;
  onFacultyChange: (value: string) => void;
  onCourseChange: (value: string) => void;
  onSortChange: (value: "newest" | "oldest") => void;
  onDatePresetChange: (value: DatePreset) => void;
  onDateFromChange: (value: string) => void;
  onDateToChange: (value: string) => void;
}) {
  const { tr } = useTestingLanguage();
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const activeFilterCount = Number(faculty !== "all") + Number(course !== "all") + Number(discipline !== "all") + Number(datePreset !== "all" || Boolean(dateFrom || dateTo)) + Number(sort !== "newest");
  const hasAnyFilters = activeFilterCount > 0 || Boolean(query.trim());
  return <section aria-label={tr("Фильтры тестов")} className="space-y-3">
    <div className="flex flex-wrap items-end gap-2">
      {onQueryChange && <label className="min-w-0 flex-1 basis-52 space-y-1.5 text-sm font-medium text-slate-600">{tr("Поиск по названию")}
        <input className={inputClass} type="search" value={query} onChange={(event) => onQueryChange(event.target.value)} placeholder={tr("Введите название теста")} />
      </label>}
      <button type="button" aria-expanded={advancedOpen} aria-controls="test-catalog-advanced-filters" onClick={() => setAdvancedOpen((open) => !open)}
        className="inline-flex h-10 shrink-0 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500">
        <SlidersHorizontal aria-hidden="true" className="size-4" />
        {tr(advancedOpen ? "Скрыть фильтры" : "Показать фильтры")}
        {activeFilterCount > 0 && <span className="rounded-full bg-sky-100 px-2 py-0.5 text-xs font-semibold text-sky-800">{activeFilterCount}</span>}
        <ChevronDown aria-hidden="true" className={`size-4 transition-transform ${advancedOpen ? "rotate-180" : ""}`} />
      </button>
      {onReset && hasAnyFilters && <Button type="button" variant="outline" onClick={onReset}><RotateCcw aria-hidden="true" className="size-4" />{tr("Сбросить фильтры")}</Button>}
    </div>
    {advancedOpen && <div id="test-catalog-advanced-filters" className="flex flex-wrap items-end gap-3 border-t border-slate-200 pt-3">
      <EducationFilterSelects faculty={faculty} course={course} onFacultyChange={(value) => { onFacultyChange(value); onCourseChange("all"); }} onCourseChange={onCourseChange} />
      {onDisciplineChange && <label className="min-w-0 space-y-1.5 text-sm font-medium text-slate-600">{tr("Дисциплина")}
        <select className={inputClass} value={discipline} onChange={(event) => onDisciplineChange(event.target.value)}>
          <option value="all">{tr("Все дисциплины")}</option>
          {disciplines.map((value) => <option key={value} value={value}>{tr(value)}</option>)}
        </select>
      </label>}
      <DateRangeControl preset={datePreset} dateFrom={dateFrom} dateTo={dateTo} onPresetChange={onDatePresetChange} onDateFromChange={onDateFromChange} onDateToChange={onDateToChange} label={tr("Дата создания")} />
      <label className="w-36 space-y-1.5 text-xs font-medium text-slate-600">{tr("Порядок")}
        <select aria-label={tr("Сортировка по дате создания")} className={`${inputClass} h-9 !w-full px-2.5 text-xs`} value={sort} onChange={(event) => onSortChange(event.target.value as "newest" | "oldest")}><option value="newest">{tr("Сначала новые")}</option><option value="oldest">{tr("Сначала старые")}</option></select>
      </label>
    </div>}
  </section>;
}

export function EducationFilterSelects({ faculty, course, onFacultyChange, onCourseChange }: { faculty: string; course: string; onFacultyChange: (value: string) => void; onCourseChange: (value: string) => void }) {
  const { tr } = useTestingLanguage();
  const availableCourses = faculty === "all"
    ? [...new Set(Object.values(educationCoursesByFaculty).flatMap((values) => values ?? []))]
    : educationCoursesByFaculty[Number(faculty) as UserStudentFaculty] ?? [];
  return <>
    <label className="w-56 space-y-1.5 text-xs font-medium text-slate-600">{tr("Факультет")}
      <select aria-label={tr("Фильтр по факультету")} className={`${inputClass} h-9 !w-full px-2.5 text-xs`} value={faculty} onChange={(event) => onFacultyChange(event.target.value)}>
        <option value="all">{tr("Все факультеты")}</option>
        {educationFacultyOptions.map((option) => <option key={option.value} value={option.value}>{tr(option.label)}</option>)}
      </select>
    </label>
    <label className="w-32 space-y-1.5 text-xs font-medium text-slate-600">{tr("Курс")}
      <select aria-label={tr("Фильтр по курсу")} className={`${inputClass} h-9 !w-full px-2.5 text-xs`} value={course} onChange={(event) => onCourseChange(event.target.value)}>
        <option value="all">{tr("Все курсы")}</option>
        {availableCourses.map((value) => <option key={value} value={value}>{tr(educationCourseTitle(value))}</option>)}
      </select>
    </label>
  </>;
}

export function DateRangeControl({ preset, dateFrom, dateTo, onPresetChange, onDateFromChange, onDateToChange, label }: {
  preset: DatePreset;
  dateFrom: string;
  dateTo: string;
  onPresetChange: (value: DatePreset) => void;
  onDateFromChange: (value: string) => void;
  onDateToChange: (value: string) => void;
  label: string;
}) {
  const { tr } = useTestingLanguage();
  return <fieldset className="m-0 min-w-0 border-0 p-0">
    <legend className="mb-1.5 text-xs font-medium text-slate-600">{label}</legend>
    <div className="flex flex-wrap items-end gap-1.5">
      <select aria-label={label} className={`${inputClass} h-9 !w-40 px-2.5 text-xs`} value={preset} onChange={(event) => onPresetChange(event.target.value as DatePreset)}>
        <option value="all">{tr("Весь период")}</option><option value="today">{tr("Сегодня")}</option><option value="tomorrow">{tr("Завтра")}</option><option value="week">{tr("7 дней")}</option><option value="custom">{tr("Свои даты")}</option>
      </select>
      {preset === "custom" && <>
        <label className="flex h-9 items-center gap-1 text-xs text-slate-500">{tr("С")} <input aria-label={tr("Дата начала периода")} className="h-9 w-32 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700" max={dateTo || undefined} type="date" value={dateFrom} onChange={(event) => onDateFromChange(event.target.value)} /></label>
        <label className="flex h-9 items-center gap-1 text-xs text-slate-500">{tr("По")} <input aria-label={tr("Дата окончания периода")} className="h-9 w-32 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700" min={dateFrom || undefined} type="date" value={dateTo} onChange={(event) => onDateToChange(event.target.value)} /></label>
      </>}
    </div>
  </fieldset>;
}
