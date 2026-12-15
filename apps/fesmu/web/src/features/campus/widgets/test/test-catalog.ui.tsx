import {
  type TestSummary,
  TestType,
  ExamKind,
  type Test,
  type SessionMode,
  type SessionScope,
  type TestSession,
  fetchTest,
  generateTestQuestionDocument,
} from "./test.api";
import type { CatalogCategory, DatePreset } from "./testing-filters";
import type { TestCategory } from "./test-editor.ui";
import { useState, memo, type ReactNode, useEffect, type FormEvent } from "react";
import {
  dateMatchesRange,
  timestampDate,
  testCategoryTitle,
  questionCountTitle,
  formatSessionDateTime,
  sectionQuestionPools,
  initialSectionQuotaValues,
  errorMessage,
  inputClass,
  disciplineTitle,
  saveStoredFile,
  questionNumber,
} from "./testing.utils";
import {
  TestListFilters,
  ExamSectionCard,
  EmptyPanel,
  TabButton,
  Field,
} from "./testing-shared.ui";
import { Button } from "@/shared/ui/button";
import {
  ChevronLeft,
  Archive as ArchiveIcon,
  RotateCcw,
  Plus,
  Shuffle,
  ClipboardCheck,
  Eye,
  Pencil,
  UsersRound,
  ArrowLeft,
  Download,
  CheckCircle2,
} from "lucide-react";
import { type SessionTargetDraft, SessionIssueForm } from "./test-issue.ui";
import { Card } from "@/shared/ui/card";
import { Pagination } from "@/features/campus/shared/components/pagination/pagination";
import { CommonPopover } from "@/features/campus/shared/components/menu";
import {
  educationCourseTitle,
  educationFacultyOptionLabels,
} from "@/features/campus/widgets/education/education.catalog";
import { useUserProvider } from "@/features/campus/widgets/session";
import { questionImages } from "./testing-images";

export type GiaManagementView = "banks" | "generation" | "variants";

type ExamCatalogSection = "preExam" | "legacy";

function TestCatalog({
  tests,
  category,
  canManageCurrent,
  canManageExam,
  onCreate,
  onIssue,
  onView,
  onEdit,
  onArchive,
}: {
  tests: TestSummary[];
  category: CatalogCategory;
  canManageCurrent: boolean;
  canManageExam: boolean;
  onCreate: (category: TestCategory) => void;
  onIssue: (test: TestSummary) => void;
  onView: (test: TestSummary) => void;
  onEdit: (test: TestSummary) => void;
  onArchive: (test: TestSummary) => void;
}) {
  const [facultyFilter, setFacultyFilter] = useState("all");
  const [courseFilter, setCourseFilter] = useState("all");
  const [createdSort, setCreatedSort] = useState<"newest" | "oldest">("newest");
  const [datePreset, setDatePreset] = useState<DatePreset>("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [selectedExamSection, setSelectedExamSection] = useState<ExamCatalogSection | null>(null);

  const matchesExamFilters = (test: TestSummary) =>
    (facultyFilter === "all" || String(test.faculty) === facultyFilter) &&
    (courseFilter === "all" || String(test.course) === courseFilter) &&
    dateMatchesRange(timestampDate(test.createdAt), datePreset, dateFrom, dateTo);
  const filteredExamTests = tests.filter(
    (test) => test.type === TestType.EXAM && matchesExamFilters(test),
  );
  const sortExamTests = (items: TestSummary[]) =>
    [...items].sort((a, b) => {
      const difference =
        (timestampDate(a.createdAt)?.getTime() ?? 0) - (timestampDate(b.createdAt)?.getTime() ?? 0);
      return createdSort === "newest" ? -difference : difference;
    });
  const preExamTests = sortExamTests(
    filteredExamTests.filter((test) => test.examKind === ExamKind.PRE_EXAM),
  );
  const currentTests = sortExamTests(
    tests.filter((test) => test.type === TestType.CURRENT && matchesExamFilters(test)),
  );
  const legacyExamTests = sortExamTests(
    filteredExamTests.filter((test) => test.examKind === ExamKind.UNSPECIFIED),
  );
  const showCurrent = canManageCurrent && (category === "all" || category === "current");
  const showExam = canManageExam && (category === "all" || category === "exam");
  const filters = (
    <TestListFilters
      faculty={facultyFilter}
      course={courseFilter}
      sort={createdSort}
      datePreset={datePreset}
      dateFrom={dateFrom}
      dateTo={dateTo}
      onFacultyChange={setFacultyFilter}
      onCourseChange={setCourseFilter}
      onSortChange={setCreatedSort}
      onDatePresetChange={setDatePreset}
      onDateFromChange={setDateFrom}
      onDateToChange={setDateTo}
    />
  );

  return (
    <div aria-label="Банк тестов" className="space-y-6">
      {showCurrent && (
        <TestGroup
          title="Текущий контроль"
          description="Самостоятельное тестирование или прохождение под контролем преподавателя."
          tests={currentTests}
          onIssue={onIssue}
          onView={onView}
          onEdit={onEdit}
          onArchive={onArchive}
          onCreate={() => onCreate({ type: TestType.CURRENT, examKind: ExamKind.UNSPECIFIED })}
          headerTools={filters}
        />
      )}
      {showExam && (
        <section aria-label="Экзаменационные тесты" className="space-y-4">
          {selectedExamSection === null ? (
            <>
              <header>
                <h2 className="m-0 text-lg font-semibold text-foreground">Экзаменационные тесты</h2>
                <p className="mb-0 mt-1 text-sm text-muted-foreground">
                  Выберите раздел для работы с тестами.
                </p>
              </header>
              <div className="grid gap-3 md:grid-cols-2">
                <ExamSectionCard
                  title="Предэкзаменационное тестирование"
                  description="Тесты для подготовки к экзамену"
                  count={preExamTests.length}
                  onClick={() => setSelectedExamSection("preExam")}
                />
                {legacyExamTests.length > 0 && (
                  <ExamSectionCard
                    title="Не классифицированы"
                    description="Старые тесты без выбранного вида"
                    count={legacyExamTests.length}
                    onClick={() => setSelectedExamSection("legacy")}
                  />
                )}
              </div>
            </>
          ) : (
            <>
              <Button
                className="h-9 gap-2 px-3 text-sm"
                type="button"
                variant="outline"
                onClick={() => setSelectedExamSection(null)}
              >
                <ChevronLeft aria-hidden="true" className="size-4" />К разделам
              </Button>
              {selectedExamSection === "preExam" && (
                <TestGroup
                  title="Предэкзаменационное тестирование"
                  description="Тесты для подготовки к экзамену и итоговой аттестации."
                  tests={preExamTests}
                  onIssue={onIssue}
                  onView={onView}
                  onEdit={onEdit}
                  onArchive={onArchive}
                  onCreate={() => onCreate({ type: TestType.EXAM, examKind: ExamKind.PRE_EXAM })}
                  headerTools={filters}
                />
              )}
              {selectedExamSection === "legacy" && (
                <TestGroup
                  title="Не классифицированы"
                  description="У старых экзаменационных тестов пока не выбран вид."
                  tests={legacyExamTests}
                  onIssue={onIssue}
                  onView={onView}
                  onEdit={onEdit}
                  onArchive={onArchive}
                  headerTools={filters}
                />
              )}
            </>
          )}
        </section>
      )}
      {!showCurrent && !showExam && (
        <EmptyPanel
          title="Нет доступа к разделу"
          description="Для этого раздела тестирования не назначено право доступа."
        />
      )}
    </div>
  );
}

export function GiaVariantsPage({
  tests,
  busy,
  view,
  onViewChange,
  issuingTest,
  onCancelIssue,
  onIssueSession,
  onGenerate,
  onCreate,
  onIssue,
  onView,
  onEdit,
  onArchive,
}: {
  tests: TestSummary[];
  busy: boolean;
  view: GiaManagementView;
  onViewChange: (view: GiaManagementView) => void;
  issuingTest: Test | null;
  onCancelIssue: () => void;
  onIssueSession: (
    test: Test,
    mode: SessionMode,
    targetScope: SessionScope,
    targets: SessionTargetDraft[],
    durationMinutes: number,
    questionCount: number,
    opensAt: Date | null,
    closesAt: Date | null,
    showResult: boolean,
    studentRecordBooks: string[],
    sectionQuotas: { section: string; questionCount: number }[],
  ) => Promise<void>;
  onGenerate: (
    sourceTestId: bigint,
    variantCount: number,
    quotas: { section: string; questionCount: number }[],
  ) => Promise<void>;
  onCreate: () => void;
  onIssue: (test: TestSummary) => void;
  onView: (test: TestSummary) => void;
  onEdit: (test: TestSummary) => void;
  onArchive: (test: TestSummary) => void;
}) {
  const giaTests = tests.filter(
    (test) => test.type === TestType.EXAM && test.examKind === ExamKind.GIA && !test.archived,
  );
  const sourceTests = giaTests.filter((test) => test.variantSourceTestId === 0n);
  const variants = giaTests.filter((test) => test.variantSourceTestId > 0n);

  if (issuingTest)
    return (
      <SessionIssueForm
        key={`issue-gia-${issuingTest.id}`}
        test={issuingTest}
        busy={busy}
        onCancel={onCancelIssue}
        onIssue={onIssueSession}
      />
    );

  return (
    <section aria-label="ГИА: банки и варианты" className="space-y-4">
      <header className="rounded-xl border border-border bg-card p-4 shadow-sm">
        <h2 className="m-0 text-lg font-semibold text-foreground">ГИА</h2>
        <p className="mb-0 mt-1 text-sm text-muted-foreground">
          Управляйте банками, формируйте варианты и выдавайте их студентам.
        </p>
        <div
          aria-label="Разделы ГИА"
          className="mt-4 flex w-fit flex-wrap gap-1 rounded-xl border border-border bg-card p-1"
          role="tablist"
        >
          <TabButton active={view === "banks"} onClick={() => onViewChange("banks")}>
            Банки вопросов · {sourceTests.length}
          </TabButton>
          <TabButton active={view === "generation"} onClick={() => onViewChange("generation")}>
            Формирование вариантов
          </TabButton>
          <TabButton active={view === "variants"} onClick={() => onViewChange("variants")}>
            Готовые варианты · {variants.length}
          </TabButton>
        </div>
      </header>
      {view === "banks" && (
        <TestGroup
          title="Банки вопросов ГИА"
          description="Создайте банк, разделите вопросы по темам и подготовьте его к формированию вариантов."
          tests={sourceTests}
          onIssue={onIssue}
          onView={onView}
          onEdit={onEdit}
          onArchive={onArchive}
          onCreate={onCreate}
          canIssueTests={false}
        />
      )}
      {view === "generation" && (
        <GiaVariantGenerator sourceTests={sourceTests} busy={busy} onGenerate={onGenerate} />
      )}
      {view === "variants" && (
        <TestGroup
          title="Сформированные варианты ГИА"
          description="Состав вопросов зафиксирован; готовый вариант можно выдать студентам отдельной сессией."
          tests={variants}
          onIssue={onIssue}
          onView={onView}
          onEdit={onEdit}
          onArchive={onArchive}
        />
      )}
    </section>
  );
}

export const MemoTestCatalog = memo(TestCatalog);

export function ArchiveManager({
  tests,
  sessions,
  busy,
  onRestoreTest,
  onRestoreSession,
}: {
  tests: TestSummary[];
  sessions: TestSession[];
  busy: boolean;
  onRestoreTest: (test: TestSummary) => void;
  onRestoreSession: (session: TestSession) => void;
}) {
  const [section, setSection] = useState<"tests" | "sessions">("tests");
  const isTests = section === "tests";
  return (
    <section aria-label="Архив тестов и сессий" className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="m-0 text-lg font-semibold text-foreground">Архив</h2>
          <p className="mb-0 mt-1 text-sm text-muted-foreground">
            Архивированные материалы можно восстановить.
          </p>
        </div>
        <div
          aria-label="Содержимое архива"
          className="flex w-fit gap-1 rounded-xl border border-border bg-card p-1"
          role="tablist"
        >
          <TabButton active={isTests} onClick={() => setSection("tests")}>
            Тесты · {tests.length}
          </TabButton>
          <TabButton active={!isTests} onClick={() => setSection("sessions")}>
            Сессии · {sessions.length}
          </TabButton>
        </div>
      </header>
      {isTests ? (
        tests.length === 0 ? (
          <EmptyPanel
            title="Архивных тестов нет"
            description="Архивированные тесты появятся здесь."
          />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {tests.map((test) => (
              <Card className="gap-3 p-4" key={test.id.toString()}>
                <div className="flex items-start gap-3">
                  <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-violet-50 dark:bg-violet-950 text-violet-700 dark:text-violet-300">
                    <ArchiveIcon aria-hidden="true" className="size-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <h3 className="m-0 break-words text-sm font-semibold text-foreground">
                      {test.title}
                    </h3>
                    <p className="mb-0 mt-1 text-xs text-muted-foreground">
                      {testCategoryTitle(test.type, test.examKind)} ·{" "}
                      {questionCountTitle(test.questionCount)}
                    </p>
                  </div>
                </div>
                <Button
                  className="w-full"
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => onRestoreTest(test)}
                >
                  <RotateCcw aria-hidden="true" className="size-4" />
                  Восстановить тест
                </Button>
              </Card>
            ))}
          </div>
        )
      ) : sessions.length === 0 ? (
        <EmptyPanel
          title="Архивных сессий нет"
          description="Архивированные сессии появятся здесь."
        />
      ) : (
        <div className="space-y-2">
          {sessions.map((session) => (
            <Card
              className="flex flex-wrap items-center justify-between gap-3 p-3.5 sm:px-4"
              key={session.id.toString()}
            >
              <div className="flex min-w-0 items-start gap-3">
                <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
                  <ArchiveIcon aria-hidden="true" className="size-4" />
                </span>
                <div className="min-w-0">
                  <h3 className="m-0 break-words text-sm font-semibold text-foreground">
                    {session.testTitle}
                  </h3>
                  <p className="mb-0 mt-1 text-xs text-muted-foreground">
                    {testCategoryTitle(session.type, session.examKind)} ·{" "}
                    {formatSessionDateTime(session.createdAt)}
                  </p>
                </div>
              </div>
              <Button
                className="shrink-0"
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => onRestoreSession(session)}
              >
                <RotateCcw aria-hidden="true" className="size-4" />
                Восстановить сессию
              </Button>
            </Card>
          ))}
        </div>
      )}
    </section>
  );
}

function TestGroup({
  title,
  description,
  tests,
  onIssue,
  onView,
  onEdit,
  onArchive,
  onCreate,
  headerTools,
  canIssueTests = true,
}: {
  title: string;
  description: string;
  tests: TestSummary[];
  onIssue: (test: TestSummary) => void;
  onView: (test: TestSummary) => void;
  onEdit: (test: TestSummary) => void;
  onArchive: (test: TestSummary) => void;
  onCreate?: () => void;
  headerTools?: ReactNode;
  canIssueTests?: boolean;
}) {
  const header = (
    <header className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="m-0 flex items-center gap-2 text-base font-semibold text-foreground">
            <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-violet-500" />
            {title}
          </h3>
          <p className="mb-0 mt-1 text-sm text-muted-foreground">{description}</p>
        </div>
        {onCreate && (
          <Button className="h-9 shrink-0 gap-2 px-3 text-sm" onClick={onCreate}>
            <Plus aria-hidden="true" className="size-4" />
            Создать тест
          </Button>
        )}
      </div>
      {headerTools && <div className="border-t border-border pt-3">{headerTools}</div>}
    </header>
  );
  const testCards =
    tests.length === 0 ? (
      <p className="m-0 px-1 py-2 text-sm text-muted-foreground">В этом блоке пока нет тестов.</p>
    ) : (
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {tests.map((test) => (
          <MemoTestCard
            key={test.id.toString()}
            test={test}
            onIssue={onIssue}
            onView={onView}
            onEdit={onEdit}
            onArchive={onArchive}
            canIssueTest={canIssueTests}
          />
        ))}
      </div>
    );
  return (
    <section aria-label={title} className="space-y-3">
      <div className="rounded-xl border border-border bg-card p-3 shadow-sm sm:p-4">
        {header}
      </div>
      {testCards}
    </section>
  );
}

function GiaVariantGenerator({
  sourceTests,
  busy,
  onGenerate,
}: {
  sourceTests: TestSummary[];
  busy: boolean;
  onGenerate: (
    sourceTestId: bigint,
    variantCount: number,
    quotas: { section: string; questionCount: number }[],
  ) => Promise<void>;
}) {
  const [selectedId, setSelectedId] = useState("");
  const sourceTestId = sourceTests.find((test) => String(test.id) === selectedId)?.id ?? sourceTests[0]?.id;
  const [loaded, setLoaded] = useState<{ id: bigint; test?: Test; error?: string }>();
  const sourceTest = loaded?.id === sourceTestId ? loaded?.test : undefined;
  const loadError = loaded?.id === sourceTestId ? loaded?.error : undefined;
  const [variantCount, setVariantCount] = useState(1);
  const [quotas, setQuotas] = useState<{ section: string; questionCount: number }[]>([]);
  const [sectionPage, setSectionPage] = useState(1);
  const [sectionPageSize, setSectionPageSize] = useState(10);

  const sectionPools = sourceTest ? sectionQuestionPools(sourceTest) : [];

  const sectionPageCount = Math.max(1, Math.ceil(sectionPools.length / sectionPageSize));
  const currentSectionPage = Math.min(sectionPage, sectionPageCount);
  const sectionPageOffset = (currentSectionPage - 1) * sectionPageSize;
  const visibleSectionPools = sectionPools.slice(
    sectionPageOffset,
    sectionPageOffset + sectionPageSize,
  );
  const totalQuestions = quotas.reduce((total, quota) => total + quota.questionCount, 0);
  const totalAvailable = sectionPools.reduce((total, pool) => total + pool.available, 0);
  const hasCompleteSections =
    sectionPools.length > 0 && sectionPools.every((pool) => pool.section.trim() !== "");

  useEffect(() => {
    if (!sourceTestId) return;
    let cancelled = false;
    void fetchTest(sourceTestId).then(
      (test) => {
        if (cancelled) return;
        const pools = sectionQuestionPools(test);
        setQuotas(initialSectionQuotaValues(pools, undefined, test.questions.length));
        setSectionPage(1);
        setLoaded({ id: sourceTestId, test });
      },
      (cause) => {
        if (!cancelled) setLoaded({ id: sourceTestId, error: errorMessage(cause) });
      },
    );
    return () => { cancelled = true; };
  }, [sourceTestId]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (
      !sourceTest ||
      !hasCompleteSections ||
      totalQuestions < 1 ||
      totalQuestions > 500 ||
      variantCount < 1 ||
      variantCount > 50 ||
      busy
    )
      return;
    void onGenerate(
      sourceTest.id,
      variantCount,
      quotas.filter((quota) => quota.questionCount > 0),
    );
  };

  return (
    <Card className="gap-3 border border-violet-200 dark:border-violet-800 bg-card p-3.5 shadow-sm sm:p-4">
      <header>
        <h3 className="m-0 flex items-center gap-2 text-base font-semibold text-foreground">
          <Shuffle aria-hidden="true" className="size-4 text-violet-700 dark:text-violet-300" />
          Формирование вариантов ГИА
        </h3>
        <p className="mb-0 mt-1 text-sm text-muted-foreground">
          Сначала сохраните варианты с выбранными разделами и числом вопросов. Затем выдайте каждый
          вариант отдельной сессией.
        </p>
      </header>
      {sourceTests.length === 0 ? (
        <p className="m-0 rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">
          Сначала создайте банк вопросов ГИА.
        </p>
      ) : (
        <form className="space-y-3" onSubmit={submit}>
          <div className="grid items-end gap-3 sm:grid-cols-[minmax(16rem,1fr)_10rem]">
            <Field label="Банк вопросов">
              <select
                className={inputClass}
                value={sourceTestId?.toString() ?? ""}
                onChange={(event) => setSelectedId(event.target.value)}
              >
                {sourceTests.map((test) => (
                  <option key={test.id.toString()} value={test.id.toString()}>
                    {test.title}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Количество вариантов">
              <input
                className={inputClass}
                type="number"
                min={1}
                max={50}
                value={variantCount}
                onChange={(event) =>
                  setVariantCount(Math.max(1, Math.min(50, Number(event.target.value) || 1)))
                }
              />
            </Field>
          </div>
          {loadError && (
            <p className="m-0 text-sm text-red-700 dark:text-red-300" role="alert">
              {loadError}
            </p>
          )}
          {!loadError && !sourceTest && (
            <p className="m-0 text-sm text-muted-foreground">Загружаю банк вопросов…</p>
          )}
          {sourceTest && !hasCompleteSections && (
            <p className="m-0 rounded-lg bg-amber-50 dark:bg-amber-950 px-3 py-2 text-sm text-amber-800 dark:text-amber-200">
              Перед формированием укажите раздел для каждого вопроса в банке.
            </p>
          )}
          {sourceTest && hasCompleteSections && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h4 className="m-0 text-sm font-semibold text-foreground">
                  Вопросы из разделов на каждый вариант
                </h4>
                <span className="text-xs font-medium text-muted-foreground">
                  {totalQuestions} из {totalAvailable} вопросов
                </span>
              </div>
              <div className="overflow-x-auto rounded-lg border border-border">
                <table className="w-full min-w-[28rem] border-collapse text-left text-sm">
                  <thead className="bg-muted text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2" scope="col">
                        Раздел
                      </th>
                      <th className="px-3 py-2 text-right" scope="col">
                        В банке
                      </th>
                      <th className="w-36 px-3 py-2" scope="col">
                        В вариант
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleSectionPools.map((pool, pageIndex) => {
                      const index = sectionPageOffset + pageIndex;
                      return (
                        <tr className="border-t border-border" key={pool.section}>
                          <th className="px-3 py-2 font-medium text-foreground" scope="row">
                            {pool.label}
                          </th>
                          <td className="px-3 py-2 text-right text-muted-foreground">{pool.available}</td>
                          <td className="px-3 py-2">
                            <input
                              aria-label={`Количество вопросов из раздела ${pool.label}`}
                              className={`${inputClass} h-9 px-2.5 text-sm`}
                              type="number"
                              min={0}
                              max={pool.available}
                              value={quotas[index]?.questionCount ?? 0}
                              onChange={(event) => {
                                const count = Math.max(
                                  0,
                                  Math.min(pool.available, Number(event.target.value) || 0),
                                );
                                setQuotas((current) =>
                                  current.map((quota, quotaIndex) =>
                                    quotaIndex === index
                                      ? { ...quota, questionCount: count }
                                      : quota,
                                  ),
                                );
                              }}
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {sectionPools.length > sectionPageSize && (
                <Pagination
                  page={currentSectionPage}
                  pageCount={sectionPageCount}
                  pageSize={sectionPageSize}
                  totalItems={sectionPools.length}
                  onPageChange={setSectionPage}
                  onPageSizeChange={(size) => {
                    setSectionPageSize(size);
                    setSectionPage(1);
                  }}
                />
              )}
            </div>
          )}
          <div className="flex justify-end border-t border-border pt-3">
            <Button
              className="gap-2 bg-violet-700 text-white hover:bg-violet-800"
              disabled={
                busy ||
                !sourceTest ||
                !hasCompleteSections ||
                totalQuestions < 1 ||
                totalQuestions > 500
              }
              type="submit"
            >
              <Shuffle aria-hidden="true" className="size-4" />
              {busy ? "Формирую варианты…" : "Сформировать варианты"}
            </Button>
          </div>
        </form>
      )}
    </Card>
  );
}

function TestCard({
  test,
  onIssue,
  onView,
  onEdit,
  onArchive,
  canIssueTest = true,
}: {
  test: TestSummary;
  onIssue: (test: TestSummary) => void;
  onView: (test: TestSummary) => void;
  onEdit: (test: TestSummary) => void;
  onArchive: (test: TestSummary) => void;
  canIssueTest?: boolean;
}) {
  const metadataChipClass =
    "inline-flex min-w-0 max-w-full items-baseline rounded-full border px-2.5 py-1 text-xs font-medium";
  return (
    <Card className="gap-2.5 rounded-xl border border-border bg-card p-3.5 shadow-sm">
      <header className="flex min-w-0 items-center gap-2.5">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-violet-50 dark:bg-violet-950 text-violet-700 dark:text-violet-300">
          <ClipboardCheck aria-hidden="true" className="size-4" />
        </span>
        <h4 className="m-0 min-w-0 flex-1 break-words text-base font-semibold leading-5 text-foreground">
          {test.title}
        </h4>
        <CommonPopover
          items={[
            {
              label: "Просмотр",
              icon: <Eye aria-hidden="true" className="size-4" />,
              onClick: () => onView(test),
            },
            {
              label: "Редактировать",
              icon: <Pencil aria-hidden="true" className="size-4" />,
              onClick: () => onEdit(test),
            },
            ...(canIssueTest
              ? [
                  {
                    label: "Выдать",
                    icon: <UsersRound aria-hidden="true" className="size-4" />,
                    onClick: () => onIssue(test),
                  },
                ]
              : []),
            {
              label: "В архив",
              icon: <ArchiveIcon aria-hidden="true" className="size-4" />,
              onClick: () => onArchive(test),
            },
          ]}
        />
      </header>
      <div
        aria-label={
          test.examKind === ExamKind.GIA ? "Специальность и курс" : "Дисциплина, курс и факультет"
        }
        className="flex flex-wrap gap-1.5"
      >
        <span className={`${metadataChipClass} border-violet-200 dark:border-violet-800 bg-violet-50/80 dark:bg-violet-950 text-violet-900 dark:text-violet-200`}>
          <span className="min-w-0 break-words">
            {disciplineTitle(test.discipline, test.subject)}
          </span>
        </span>
        <span className={`${metadataChipClass} border-blue-200 dark:border-blue-800 bg-blue-50/80 dark:bg-blue-950 text-blue-900 dark:text-blue-200`}>
          {educationCourseTitle(test.course)}
        </span>
        {test.examKind !== ExamKind.GIA && (
          <span
            className={`${metadataChipClass} border-emerald-200 dark:border-emerald-800 bg-emerald-50/80 dark:bg-emerald-950 text-emerald-950 dark:text-emerald-200`}
          >
            <span className="min-w-0 break-words">
              {educationFacultyOptionLabels[test.faculty] ?? "Факультет не указан"}
            </span>
          </span>
        )}
      </div>
      <footer>
        <span className="inline-flex rounded-md bg-muted px-2 py-1 text-xs font-medium text-muted-foreground">
          {questionCountTitle(test.questionCount)}
        </span>
      </footer>
    </Card>
  );
}

const MemoTestCard = memo(TestCard);

function TestDetails({
  test,
  onBack,
  onEdit,
}: {
  test: Test;
  onBack: () => void;
  onEdit?: () => void;
}) {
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
  return (
    <Card className="mx-auto w-full max-w-7xl gap-3 p-3 sm:p-4">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-2.5">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-violet-50 dark:bg-violet-950 text-violet-700 dark:text-violet-300">
            <ClipboardCheck aria-hidden="true" className="size-4" />
          </span>
          <div className="min-w-0">
            <span className="text-[10px] font-semibold uppercase tracking-wide text-violet-700 dark:text-violet-300">
              {testCategoryTitle(test.type, test.examKind)}
            </span>
            <h2 className="m-0 mt-0.5 break-words text-lg font-semibold leading-5 text-foreground">
              {test.title}
            </h2>
            <p className="mb-0 mt-0.5 text-xs text-muted-foreground">
              {onEdit ? "Банк тестов" : "Тест при выдаче"} · {questionCountTitle(test.questions.length)}
            </p>
          </div>
        </div>
        <CommonPopover
          items={[
            {
              label: onEdit ? "К банку" : "К сессиям",
              icon: <ArrowLeft aria-hidden="true" className="size-4" />,
              onClick: onBack,
            },
            ...(onEdit ? [
              {
                label: exporting ? "Формирую документ…" : "Экспорт теста с ответами",
                icon: <Download aria-hidden="true" className="size-4" />,
                disabled: exporting,
                onClick: () => {
                  void exportTest();
                },
              },
              {
                label: "Редактировать",
                icon: <Pencil aria-hidden="true" className="size-4" />,
                onClick: onEdit,
              },
            ] : []),
          ]}
        />
      </header>
      {exportError && (
        <p className="m-0 rounded-lg bg-red-50 dark:bg-red-950 px-3 py-2 text-sm text-red-700 dark:text-red-300" role="alert">
          {exportError}
        </p>
      )}

      <section
        className="flex flex-wrap items-baseline gap-x-4 gap-y-1 border-y border-border py-2 text-xs"
        aria-label="Параметры теста"
      >
        <TestDetailChip
          label={test.examKind === ExamKind.GIA ? "Специальность" : "Дисциплина"}
          value={disciplineTitle(test.discipline, test.subject)}
        />
        {test.examKind !== ExamKind.GIA && (
          <TestDetailChip
            label="Факультет"
            value={educationFacultyOptionLabels[test.faculty] ?? "Факультет не указан"}
          />
        )}
        <TestDetailChip label="Курс" value={educationCourseTitle(test.course)} />
      </section>

      <section className="space-y-1" aria-label="Пороги оценок">
        <h3 className="m-0 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
          Пороги оценок
        </h3>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          <GradeThreshold label="Отлично" value={test.excellentFromPercent} tone="emerald" />
          <GradeThreshold label="Хорошо" value={test.goodFromPercent} tone="blue" />
          <GradeThreshold
            label="Удовлетворительно"
            value={test.satisfactoryFromPercent}
            tone="amber"
          />
        </div>
      </section>

      <section className="space-y-2" aria-label="Вопросы теста">
        <div className="flex items-center justify-between gap-2">
          <h3 className="m-0 text-sm font-semibold text-foreground">Вопросы</h3>
          <span className="shrink-0 rounded-full bg-muted px-2.5 py-1 text-[11px] font-medium text-muted-foreground">
            {questionCountTitle(test.questions.length)}
          </span>
        </div>
        <div className="space-y-2">
          {test.questions.map((question, index) => (
            <article
              key={question.id.toString()}
              className="border-b border-border py-2.5 last:border-0"
            >
              <div className="flex min-w-0 items-start gap-2">
                <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-violet-100 dark:bg-violet-900 text-xs font-semibold text-violet-800 dark:text-violet-200 ring-1 ring-inset ring-violet-200 dark:ring-violet-800">
                  {questionNumber(index, test.examKind === ExamKind.GIA)}
                </span>
                <div className="min-w-0 flex-1">
                  <h4 className="m-0 break-words pt-0.5 text-sm font-semibold leading-5 text-foreground">
                    {question.prompt}
                  </h4>
                  {question.section.trim() && (
                    <span className="mt-1 inline-flex rounded-full bg-violet-50 dark:bg-violet-950 px-2 py-0.5 text-[10px] font-medium text-violet-700 dark:text-violet-300">
                      {question.section}
                    </span>
                  )}
                </div>
              </div>
              {questionImages(question).map(({ id, preview }) => preview && (
                <img key={String(id)} alt={`Иллюстрация к вопросу ${index + 1}`}
                  className="mt-2 max-h-80 max-w-full object-contain" src={preview} />
              ))}
              <ul className="mb-0 mt-2 grid list-none gap-1 pl-0 sm:grid-cols-2">
                {question.options.map((option, optionIndex) => (
                  <li
                    key={option.id.toString()}
                    className={`flex min-h-9 min-w-0 items-center gap-2 rounded-lg px-2 py-1 text-sm ${option.isCorrect ? "bg-emerald-50/70 dark:bg-emerald-950 text-emerald-900 dark:text-emerald-200" : "bg-muted text-foreground"}`}
                  >
                    <span
                      className={`grid size-6 shrink-0 place-items-center rounded-md text-[10px] font-semibold ${option.isCorrect ? "bg-card text-emerald-700 dark:text-emerald-300" : "bg-muted text-muted-foreground"}`}
                    >
                      {optionIndex + 1}
                    </span>
                    <span className="min-w-0 flex-1 break-words">{option.text}</span>
                    {option.isCorrect && (
                      <span className="ml-auto inline-flex shrink-0 items-center gap-1 rounded-full bg-card px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                        <CheckCircle2 aria-hidden="true" className="size-3" />
                        Верный ответ
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </div>
      </section>
    </Card>
  );
}

export const MemoTestDetails = memo(TestDetails);

function TestDetailChip({ label, value }: { label: string; value: string }) {
  return (
    <p className="m-0 min-w-0 break-words text-xs">
      <span className="text-muted-foreground">{label}:</span>{" "}
      <span className="font-medium text-foreground">{value}</span>
    </p>
  );
}

function GradeThreshold({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: "emerald" | "blue" | "amber";
}) {
  const styles = {
    emerald: "text-emerald-700 dark:text-emerald-300",
    blue: "text-blue-700 dark:text-blue-300",
    amber: "text-amber-700 dark:text-amber-300",
  };
  return (
    <span className={`text-xs font-medium ${styles[tone]}`}>
      {label} от {value}%
    </span>
  );
}
