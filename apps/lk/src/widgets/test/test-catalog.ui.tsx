import { sectionQuestionPools, initialSectionQuotaValues, saveStoredFile } from "./testing.utils";
import { memo, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Archive as ArchiveIcon, ArrowLeft, CheckCircle2, Download, ChevronRight, ClipboardCheck, Eye, Pencil, Plus, RotateCcw, Shuffle, UsersRound, X } from "lucide-react";
import { TestType, fetchTest, generateTestQuestionDocument } from "./test.api";
import { UserPermission } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { CommonAccess, useCommonAccess } from "@/shared/components/wrapper";
import type { Test, TestSession, TestSummary } from "./test.api";
import { useUserProvider } from "@/widgets/session";
import { UserStudentFaculty } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { educationCourseTitle, educationCoursesByFaculty, educationFacultyOptionLabels, educationFacultyOptions } from "@/widgets/education/education.catalog";
import { Button } from "@/shared/ui/button";
import { CommonPopover } from "@/shared/components/menu";
import { Card } from "@/shared/ui/card";
import { useTestingLanguage } from "@/widgets/test/testing-i18n";
import type { TestCategory, CatalogCategory, DatePreset } from "./testing.types";
import { EmptyPanel, TabButton, TestingPagination, inputClass, questionNumber } from "./test-common.ui";
import { dateMatchesRange, disciplineTitle, errorMessage, formatSessionDateTime, questionCountTitle, sessionCountTitle, testCategoryTitle, timestampDate } from "./testing.utils";


export function TestCatalog({ tests, category, onCreate, onIssue, onView, onEdit, onArchive, onConfigureStructure }: {
  tests: TestSummary[];
  category: CatalogCategory;
  onConfigureStructure: (test: TestSummary) => void;
  onCreate: (category: TestCategory) => void;
  onIssue: (test: TestSummary) => void;
  onView: (test: TestSummary) => void;
  onEdit: (test: TestSummary) => void;
  onArchive: (test: TestSummary) => void;
}) {
  const { tr } = useTestingLanguage();
  const access = useCommonAccess();
  const canManageCurrent = access.hasPermission(UserPermission.TEST_MANAGE) || access.hasPermission(UserPermission.TEST_CURRENT_MANAGE);
  const canManageExam = access.hasPermission(UserPermission.TEST_MANAGE) || access.hasPermission(UserPermission.TEST_EXAM_MANAGE);
  const [facultyFilter, setFacultyFilter] = useState("all");
  const [courseFilter, setCourseFilter] = useState("all");
  const [createdSort, setCreatedSort] = useState<"newest" | "oldest">("newest");
  const [datePreset, setDatePreset] = useState<DatePreset>("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const matchesExamFilters = (test: TestSummary) =>
    (facultyFilter === "all" || String(test.faculty) === facultyFilter) &&
    (courseFilter === "all" || String(test.course) === courseFilter) &&
    dateMatchesRange(timestampDate(test.createdAt), datePreset, dateFrom, dateTo);
  const sortExamTests = (items: TestSummary[]) => [...items].sort((a, b) => {
    const difference = (timestampDate(a.createdAt)?.getTime() ?? 0) - (timestampDate(b.createdAt)?.getTime() ?? 0);
    return createdSort === "newest" ? -difference : difference;
  });
  const legacyExamTests = sortExamTests(tests.filter((test) => test.type === TestType.EXAM && matchesExamFilters(test)));
  const preExamTests = sortExamTests(tests.filter((test) => test.type === TestType.PRE_EXAM && matchesExamFilters(test)));
  const currentTests = sortExamTests(tests.filter((test) => test.type === TestType.CURRENT && matchesExamFilters(test)));
  const giaBanks = sortExamTests(tests.filter((test) => test.type === TestType.GIA && test.variantSourceTestId === 0n && matchesExamFilters(test)));
  const showGiaBanks = canManageExam && (category === "all" || category === "gia");
  const showCurrent = canManageCurrent && (category === "all" || category === "current");
  const showExam = canManageExam && (category === "all" || category === "exam");
  const filters = <TestListFilters faculty={facultyFilter} course={courseFilter} sort={createdSort} datePreset={datePreset} dateFrom={dateFrom} dateTo={dateTo} onFacultyChange={setFacultyFilter} onCourseChange={setCourseFilter} onSortChange={setCreatedSort} onDatePresetChange={setDatePreset} onDateFromChange={setDateFrom} onDateToChange={setDateTo} />;

  return <div aria-label={tr("Банк тестов")} className="space-y-6">
    {showGiaBanks && <TestGroup title={tr("Банк вопросов ГИА")} tests={giaBanks} onIssue={onIssue} onView={onView} onEdit={onEdit} onArchive={onArchive} onCreate={() => onCreate({ type: TestType.GIA })} createPermissions={[UserPermission.TEST_MANAGE, UserPermission.TEST_EXAM_MANAGE]} createLabel={tr("Создать банк")} emptyMessage={tr("Банков вопросов ГИА пока нет.")} headerTools={filters} onConfigureStructure={onConfigureStructure} />}
    {showCurrent && <TestGroup title={tr("Текущий контроль")} description={tr("Самостоятельное тестирование или прохождение под контролем преподавателя.")} tests={currentTests} onConfigureStructure={onConfigureStructure} onIssue={onIssue} onView={onView} onEdit={onEdit} onArchive={onArchive} onCreate={() => onCreate({ type: TestType.CURRENT })} createPermissions={[UserPermission.TEST_MANAGE, UserPermission.TEST_CURRENT_MANAGE]} headerTools={filters} />}
    {showExam && <div aria-label={tr("Экзаменационные тесты")} className="space-y-6">
      <TestGroup title={tr("Предэкзаменационное тестирование")} tests={preExamTests} onConfigureStructure={onConfigureStructure} onIssue={onIssue} onView={onView} onEdit={onEdit} onArchive={onArchive} onCreate={() => onCreate({ type: TestType.PRE_EXAM })} createPermissions={[UserPermission.TEST_MANAGE, UserPermission.TEST_EXAM_MANAGE]} createLabel={tr("Создать тест")} emptyMessage={tr("Тестов для предэкзаменационной подготовки пока нет.")} headerTools={filters} />
      {legacyExamTests.length > 0 && <TestGroup title={tr("Экзаменационные тесты")} tests={legacyExamTests} onConfigureStructure={onConfigureStructure} onIssue={onIssue} onView={onView} onEdit={onEdit} onArchive={onArchive} headerTools={filters} />}
    </div>}
    {!showCurrent && !showExam && !showGiaBanks && <EmptyPanel title={tr("Нет доступа к разделу")} description={tr("Для этого раздела тестирования не назначено право доступа.")} />}
  </div>;
}

export function TestStructureDialog({ source, busy, error, onClose, onSave }: { source: TestSummary; busy: boolean; error: string; onClose: () => void; onSave: (testId: bigint, quotas: { section: string; questionCount: number }[]) => Promise<void> }) {
  const { tr } = useTestingLanguage();
  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialogRef.current?.showModal(); }, []);
  return <dialog ref={dialogRef} aria-labelledby="gia-structure-title" className="m-auto max-h-[90dvh] w-[min(42rem,calc(100%-2rem))] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 text-slate-900 shadow-xl backdrop:bg-slate-950/50 sm:p-6" onCancel={(event) => { if (busy) event.preventDefault(); else onClose(); }}>
    <header className="mb-4 flex items-start justify-between gap-3"><div><h2 className="m-0 text-lg font-semibold" id="gia-structure-title">{tr("Структура теста")}</h2><p className="mb-0 mt-1 text-sm text-slate-500">{source.title}</p></div><Button aria-label={tr("Закрыть")} disabled={busy} onClick={onClose} size="icon" type="button" variant="outline"><X aria-hidden="true" className="size-4" /></Button></header>
    {error && <p className="mb-3 text-sm text-red-700" role="alert">{tr(error)}</p>}
    <TestStructureEditor source={source} busy={busy} onSave={onSave} />
  </dialog>;
}
export const MemoTestCatalog = memo(TestCatalog);

export function ArchiveManager({ tests, sessions, busy, onRestoreTest, onRestoreSession }: { tests: TestSummary[]; sessions: TestSession[]; busy: boolean; onRestoreTest: (test: TestSummary) => void; onRestoreSession: (session: TestSession) => void }) {
  const { tr } = useTestingLanguage();
  const [section, setSection] = useState<"tests" | "sessions">("tests");
  const isTests = section === "tests";
  return <section aria-label={tr("Архив тестов и сессий")} className="space-y-4">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div><h2 className="m-0 text-lg font-semibold text-slate-900">{tr("Архив")}</h2><p className="mb-0 mt-1 text-sm text-slate-500">{tr("Архивированные материалы можно восстановить.")}</p></div>
      <div aria-label={tr("Содержимое архива")} className="flex w-fit gap-1 rounded-xl border border-slate-200 bg-white p-1" role="tablist">
        <TabButton active={isTests} onClick={() => setSection("tests")}>{tr("Тесты ·")} {tests.length}</TabButton>
        <TabButton active={!isTests} onClick={() => setSection("sessions")}>{tr("Сессии ·")} {sessions.length}</TabButton>
      </div>
    </header>
    {isTests ? tests.length === 0
      ? <EmptyPanel title={tr("Архивных тестов нет")} description={tr("Архивированные тесты появятся здесь.")} />
      : <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{tests.map((test) => <Card className="gap-3 p-4" key={test.id.toString()}>
        <div className="flex items-start gap-3"><span className="grid size-9 shrink-0 place-items-center rounded-lg bg-violet-50 text-violet-700"><ArchiveIcon aria-hidden="true" className="size-4" /></span><div className="min-w-0 flex-1"><h3 className="m-0 break-words text-sm font-semibold text-slate-900">{test.title}</h3><p className="mb-0 mt-1 text-xs text-slate-500">{tr(testCategoryTitle(test.type))} · {tr(questionCountTitle(test.questionCount))}</p></div></div>
        <Button className="w-full" type="button" variant="outline" disabled={busy} onClick={() => onRestoreTest(test)}><RotateCcw aria-hidden="true" className="size-4" />{tr("Восстановить тест")}</Button>
      </Card>)}</div>
      : sessions.length === 0
        ? <EmptyPanel title={tr("Архивных сессий нет")} description={tr("Архивированные сессии появятся здесь.")} />
        : <div className="space-y-2">{sessions.map((session) => <Card className="flex flex-wrap items-center justify-between gap-3 p-3.5 sm:px-4" key={session.id.toString()}>
          <div className="flex min-w-0 items-start gap-3"><span className="grid size-9 shrink-0 place-items-center rounded-lg bg-slate-100 text-slate-600"><ArchiveIcon aria-hidden="true" className="size-4" /></span><div className="min-w-0"><h3 className="m-0 break-words text-sm font-semibold text-slate-900">{session.testTitle}</h3><p className="mb-0 mt-1 text-xs text-slate-500">{tr(testCategoryTitle(session.type))} · {formatSessionDateTime(session.createdAt)}</p></div></div>
          <Button className="shrink-0" type="button" variant="outline" disabled={busy} onClick={() => onRestoreSession(session)}><RotateCcw aria-hidden="true" className="size-4" />{tr("Восстановить сессию")}</Button>
        </Card>)}</div>}
  </section>;
}

export function ExamSectionCard({ title, description, count, countLabel = "тестов", onClick }: { title: string; description: string; count: number; countLabel?: "тестов" | "сессий"; onClick: () => void }) {
  const { tr } = useTestingLanguage();
  return <button className="group flex min-h-20 items-center gap-2.5 rounded-xl border border-slate-200 bg-white p-3 text-left transition hover:border-violet-300 hover:bg-violet-50/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-600" onClick={onClick} type="button">
    <ClipboardCheck aria-hidden="true" className="size-4 shrink-0 text-violet-700" />
    <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-slate-900">{tr(title)}</span><span className="mt-0.5 block text-xs text-slate-500">{tr(description)}</span></span>
    <span className="shrink-0 text-xs text-slate-500">{countLabel === "сессий" ? tr(sessionCountTitle(count)) : tr(count + (count === 1 ? " тест" : " тестов"))}</span>
    <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-violet-700" />
  </button>;
}

function TestGroup({ title, description, tests, onIssue, onView, onEdit, onArchive, onCreate, createLabel = "Создать тест", createPermissions, emptyMessage, headerTools, canIssueTests = true, onConfigureStructure }: {
  title: string;
  description?: string;
  tests: TestSummary[];
  onIssue: (test: TestSummary) => void;
  onView: (test: TestSummary) => void;
  onEdit: (test: TestSummary) => void;
  onArchive: (test: TestSummary) => void;
  onCreate?: () => void;
  createLabel?: string;
  createPermissions?: UserPermission[];
  emptyMessage?: string;
  headerTools?: ReactNode;
  canIssueTests?: boolean;
  onConfigureStructure?: (test: TestSummary) => void;
}) {
  const { tr } = useTestingLanguage();
  const header = <header className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0"><h3 className="m-0 flex items-center gap-2 text-base font-semibold text-slate-900"><span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-violet-500" />{tr(title)}</h3>{description && <p className="mb-0 mt-1 text-sm text-slate-500">{tr(description)}</p>}</div>
      {onCreate && createPermissions && <CommonAccess permissions={createPermissions} match="any"><Button className="h-9 shrink-0 gap-2 px-3 text-sm" onClick={onCreate}><Plus aria-hidden="true" className="size-4" />{tr(createLabel)}</Button></CommonAccess>}
    </div>
    {headerTools && <div className="border-t border-slate-100 pt-3">{headerTools}</div>}
    {tests.length === 0 && emptyMessage && <p className="m-0 border-t border-slate-100 pt-3 text-sm text-slate-500">{tr(emptyMessage)}</p>}
  </header>;
  const testCards = tests.length === 0
    ? emptyMessage ? null : <p className="m-0 px-1 py-2 text-sm text-slate-500">{tr("В этом блоке пока нет тестов.")}</p>
    : <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{tests.map((test) => <MemoTestCard key={test.id.toString()} test={test} onIssue={onIssue} onView={onView} onEdit={onEdit} onArchive={onArchive} canIssueTest={canIssueTests} onConfigureStructure={onConfigureStructure} />)}</div>;
  return <section aria-label={tr(title)} className="space-y-3">
    <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4">{header}</div>
    {testCards}
  </section>;
}
function TestStructureEditor({ source, busy, onSave }: { source: TestSummary; busy: boolean; onSave: (testId: bigint, quotas: { section: string; questionCount: number }[]) => Promise<void> }) {
  const { tr } = useTestingLanguage();
  const [sourceTest, setSourceTest] = useState<Test | null>(null);
  const [loadError, setLoadError] = useState("");
  const [quotas, setQuotas] = useState<{ section: string; questionCount: number }[]>([]);
  const [sectionPage, setSectionPage] = useState(1);
  const [sectionPageSize, setSectionPageSize] = useState(10);
  const sectionPools = sourceTest ? sectionQuestionPools(sourceTest) : [];
  const poolKey = sectionPools.map((pool) => `${pool.section}:${pool.available}`).join("\u0000");
  const sectionPageCount = Math.max(1, Math.ceil(sectionPools.length / sectionPageSize));
  const currentSectionPage = Math.min(sectionPage, sectionPageCount);
  const sectionPageOffset = (currentSectionPage - 1) * sectionPageSize;
  const visibleSectionPools = sectionPools.slice(sectionPageOffset, sectionPageOffset + sectionPageSize);
  const totalQuestions = quotas.reduce((total, quota) => total + quota.questionCount, 0);
  const totalAvailable = sectionPools.reduce((total, pool) => total + pool.available, 0);
  const hasCompleteSections = sectionPools.length > 0 && sectionPools.every((pool) => pool.section.trim() !== "");

  useEffect(() => {
    let cancelled = false;
    setSourceTest(null);
    setLoadError("");
    void fetchTest(source.id).then((test) => { if (!cancelled) setSourceTest(test); }).catch((cause) => { if (!cancelled) setLoadError(errorMessage(cause)); });
    return () => { cancelled = true; };
  }, [source.id]);

  useEffect(() => {
    setSectionPage(1);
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
      {sourceTest && !hasCompleteSections && <p className="m-0 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">{tr("Укажите раздел для каждого вопроса в банке.")}</p>}
      {sourceTest && hasCompleteSections && <div className="space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2"><h4 className="m-0 text-sm font-semibold text-slate-800">{tr("Количество вопросов по разделам")}</h4><span className="text-xs font-medium text-slate-600">{totalQuestions} {tr("из")} {totalAvailable} {tr("вопросов")}</span></div>
        <div className="overflow-x-auto rounded-lg border border-slate-200">
          <table className="w-full min-w-[28rem] border-collapse text-left text-sm">
            <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-600"><tr><th className="px-3 py-2" scope="col">{tr("Раздел")}</th><th className="px-3 py-2 text-right" scope="col">{tr("В банке")}</th><th className="w-36 px-3 py-2" scope="col">{tr("В набор")}</th></tr></thead>
            <tbody>{visibleSectionPools.map((pool, pageIndex) => {
              const index = sectionPageOffset + pageIndex;
              return <tr className="border-t border-slate-100" key={pool.section}><th className="px-3 py-2 font-medium text-slate-800" scope="row">{pool.label}</th><td className="px-3 py-2 text-right text-slate-500">{pool.available}</td><td className="px-3 py-2"><input aria-label={tr`Количество вопросов из раздела ${pool.label}`} className={`${inputClass} h-9 px-2.5 text-sm`} type="number" min={0} max={pool.available} value={quotas[index]?.questionCount ?? 0} onChange={(event) => { const count = Math.max(0, Math.min(pool.available, Number(event.target.value) || 0)); setQuotas((current) => current.map((quota, quotaIndex) => quotaIndex === index ? { ...quota, questionCount: count } : quota)); }} /></td></tr>;
            })}</tbody>
          </table>
        </div>
        {sectionPools.length > sectionPageSize && <TestingPagination page={currentSectionPage} pageCount={sectionPageCount} pageSize={sectionPageSize} totalItems={sectionPools.length} onPageChange={setSectionPage} onPageSizeChange={(size) => { setSectionPageSize(size); setSectionPage(1); }} />}
      </div>}
      <div className="flex justify-end border-t border-slate-100 pt-3"><Button className="gap-2 bg-violet-700 text-white hover:bg-violet-800" disabled={busy || !sourceTest || !hasCompleteSections || totalQuestions < 1} type="submit"><Shuffle aria-hidden="true" className="size-4" />{busy ? tr("Сохраняю…") : tr("Сохранить структуру")}</Button></div>
    </form>;
}

function TestCard({ test, onIssue, onView, onEdit, onArchive, canIssueTest = true, onConfigureStructure }: { test: TestSummary; onIssue: (test: TestSummary) => void; onView: (test: TestSummary) => void; onEdit: (test: TestSummary) => void; onArchive: (test: TestSummary) => void; canIssueTest?: boolean; onConfigureStructure?: (test: TestSummary) => void }) {
  const { tr } = useTestingLanguage();
  const access = useCommonAccess();
  const canManage = test.type === TestType.CURRENT
    ? access.hasPermission(UserPermission.TEST_MANAGE) || access.hasPermission(UserPermission.TEST_CURRENT_MANAGE)
    : access.hasPermission(UserPermission.TEST_MANAGE) || access.hasPermission(UserPermission.TEST_EXAM_MANAGE);
  const canIssue = canIssueTest && canManage;
  const metadataChipClass = "inline-flex min-w-0 max-w-full items-baseline rounded-full border px-2.5 py-1 text-xs font-medium";
  return <Card className="gap-2.5 rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm">
    <header className="flex min-w-0 items-center gap-2.5">
      <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-violet-50 text-violet-700"><ClipboardCheck aria-hidden="true" className="size-4" /></span>
      <h4 className="m-0 min-w-0 flex-1 break-words text-base font-semibold leading-5 text-slate-900">{test.title}</h4>
      <CommonPopover triggerLabel={tr("Действия")} items={[
        { label: tr("Просмотр"), icon: <Eye aria-hidden="true" className="size-4" />, onClick: () => onView(test) },
        ...(canManage ? [{ label: tr("Редактировать"), icon: <Pencil aria-hidden="true" className="size-4" />, onClick: () => onEdit(test) }] : []),
        ...(canManage && onConfigureStructure && test.variantSourceTestId === 0n ? [{ label: tr("Настроить структуру теста"), icon: <Shuffle aria-hidden="true" className="size-4" />, onClick: () => onConfigureStructure(test) }] : []),
        ...((canIssue && (test.variantSourceTestId > 0n || test.sectionQuotas.length > 0)) ? [{ label: tr("Выдать"), icon: <UsersRound aria-hidden="true" className="size-4" />, onClick: () => onIssue(test) }] : []),
        ...(canManage ? [{ label: tr("В архив"), icon: <ArchiveIcon aria-hidden="true" className="size-4" />, onClick: () => onArchive(test) }] : []),
      ]} />
    </header>
    <div aria-label={test.type === TestType.GIA ? tr("Специальность и курс") : tr("Дисциплина, курс и факультет")} className="flex flex-wrap gap-1.5">
      <span className={`${metadataChipClass} border-violet-200 bg-violet-50/80 text-violet-900`}><span className="min-w-0 break-words">{tr(disciplineTitle(test.discipline, test.subject))}</span></span>
      <span className={`${metadataChipClass} border-blue-200 bg-blue-50/80 text-blue-900`}>{tr(educationCourseTitle(test.course))}</span>
      {test.type !== TestType.GIA && <span className={`${metadataChipClass} border-emerald-200 bg-emerald-50/80 text-emerald-950`}><span className="min-w-0 break-words">{tr(educationFacultyOptionLabels[test.faculty] ?? "Факультет не указан")}</span></span>}
    </div>
    <footer className="flex flex-wrap items-start gap-2"><span className="inline-flex rounded-md bg-slate-100 px-2 py-1 text-xs font-medium text-slate-600">{tr(questionCountTitle(test.questionCount))}</span>
      {onConfigureStructure && test.variantSourceTestId === 0n && <span className="rounded-md bg-violet-50 px-2 py-1 text-xs font-medium text-violet-800">{test.sectionQuotas.length ? tr`Структура · ${tr(questionCountTitle(test.sectionQuotas.reduce((sum, quota) => sum + quota.questionCount, 0)))}` : tr("Структура не настроена")}</span>}
    </footer>
    {test.sectionQuotas.length > 0 && <div className="space-y-1.5 border-t border-slate-100 pt-2" aria-label={tr("Распределение вопросов")}>
      <div className="flex flex-wrap gap-1.5">{test.sectionQuotas.slice(0, 3).map((quota, index) => <span key={quota.section} className={`rounded-md px-2 py-1 text-xs font-medium ${["bg-fuchsia-50 text-fuchsia-800 ring-1 ring-fuchsia-200", "bg-violet-50 text-violet-800 ring-1 ring-violet-200", "bg-blue-50 text-blue-800 ring-1 ring-blue-200"][index % 3]}`}>{quota.section} · {tr(questionCountTitle(quota.questionCount))}</span>)}</div>
      {test.sectionQuotas.length > 3 && <details className="text-xs text-slate-600"><summary className="cursor-pointer text-violet-700">{tr("Все разделы")}</summary><div className="mt-1.5 flex flex-wrap gap-1.5">{test.sectionQuotas.slice(3).map((quota, index) => <span key={quota.section} className={`rounded-md px-2 py-1 font-medium ${["bg-fuchsia-50 text-fuchsia-800 ring-1 ring-fuchsia-200", "bg-violet-50 text-violet-800 ring-1 ring-violet-200", "bg-blue-50 text-blue-800 ring-1 ring-blue-200"][index % 3]}`}>{quota.section} · {tr(questionCountTitle(quota.questionCount))}</span>)}</div></details>}
    </div>}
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
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-violet-50 text-violet-700"><ClipboardCheck aria-hidden="true" className="size-4" /></span>
        <div className="min-w-0">
          <span className="text-[10px] font-semibold uppercase tracking-wide text-violet-700">{tr(testCategoryTitle(test.type))}</span>
          <h2 className="m-0 mt-0.5 break-words text-lg font-semibold leading-5 text-slate-900">{test.title}</h2>
          <p className="mb-0 mt-0.5 text-xs text-slate-500">{tr("Банк тестов ·")} {tr(questionCountTitle(test.questions.length))}</p>
        </div>
      </div>
      <CommonPopover triggerLabel={tr("Действия")} items={[
        { label: tr("К банку"), icon: <ArrowLeft aria-hidden="true" className="size-4" />, onClick: onBack },
        { label: exporting ? tr("Формирую документ…") : tr("Экспорт теста с ответами"), icon: <Download aria-hidden="true" className="size-4" />, disabled: exporting, onClick: () => { void exportTest(); } },
        { label: tr("Редактировать"), icon: <Pencil aria-hidden="true" className="size-4" />, onClick: onEdit },
      ]} />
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




export function TestListFilters({ faculty, course, sort, datePreset, dateFrom, dateTo, onFacultyChange, onCourseChange, onSortChange, onDatePresetChange, onDateFromChange, onDateToChange }: {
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
  const { tr } = useTestingLanguage();
  return <section aria-label={tr("Фильтры тестов")} className="flex flex-wrap items-end gap-2">
    <EducationFilterSelects faculty={faculty} course={course} onFacultyChange={(value) => { onFacultyChange(value); onCourseChange("all"); }} onCourseChange={onCourseChange} />
    <DateRangeControl preset={datePreset} dateFrom={dateFrom} dateTo={dateTo} onPresetChange={onDatePresetChange} onDateFromChange={onDateFromChange} onDateToChange={onDateToChange} label={tr("Дата создания")} />
    <label className="w-36 space-y-1.5 text-xs font-medium text-slate-600">{tr("Порядок")}
      <select aria-label={tr("Сортировка по дате создания")} className={`${inputClass} h-9 !w-full px-2.5 text-xs`} value={sort} onChange={(event) => onSortChange(event.target.value as "newest" | "oldest")}><option value="newest">{tr("Сначала новые")}</option><option value="oldest">{tr("Сначала старые")}</option></select>
    </label>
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
