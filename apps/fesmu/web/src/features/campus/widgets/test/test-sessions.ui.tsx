import { DateTimeInput } from "@/shared/ui/date-time-input";
import {
  type CatalogCategory,
  useSessionFilters,
  inCategory,
  type DatePreset,
} from "./testing-filters";
import {
  type TestSession,
  TestType,
  ExamKind,
  SessionScope,
  SessionMode,
  SessionStatus,
} from "./test.api";
import { useSearchParams } from "react-router-dom";
import {
  timestampDate,
  dateMatchesRange,
  sessionDate,
  groupSessionsByDate,
  inputClass,
  formatSessionDate,
  sessionCountTitle,
  sessionWindowState,
  testCategoryTitle,
  questionCountTitle,
  groupCountTitle,
  formatSessionClock,
} from "./testing.utils";
import { ExamSectionCard, EducationFilterSelects, EmptyPanel } from "./testing-shared.ui";
import { Button } from "@/shared/ui/button";
import {
  ChevronLeft,
  BarChart3,
  Pencil,
  Eye,
  BookOpen,
  X,
  Archive as ArchiveIcon,
} from "lucide-react";
import { Card } from "@/shared/ui/card";
import { CommonPopover } from "@/features/campus/shared/components/menu";
import { memo } from "react";
import {
  educationFacultyOptionLabels,
  educationCourseTitle,
} from "@/features/campus/widgets/education/education.catalog";

type ExamSessionSection = "preExam" | "legacy";

function ManagerSessions({
  category,
  sessions,
  busy,
  canManageCurrent,
  canManageExam,
  canApproveResults,
  onClose,
  onStatistics,
  onEditSession,
  onViewTest,
  onEditTest,
  onArchive,
}: {
  category: CatalogCategory;
  sessions: TestSession[];
  busy: boolean;
  canManageCurrent: boolean;
  canManageExam: boolean;
  canApproveResults: boolean;
  onClose: (session: TestSession) => void;
  onStatistics: (session: TestSession) => void;
  onEditSession: (session: TestSession) => void;
  onViewTest: (session: TestSession) => void;
  onEditTest: (session: TestSession) => void;
  onArchive: (session: TestSession) => void;
}) {
  const [filters, updateFilters] = useSessionFilters();
  const [, setSearch] = useSearchParams();
  const { datePreset, dateFrom, dateTo, facultyFilter, courseFilter, createdSort, selectedExamSection } = filters;
  const setSelectedExamSection = (section: ExamSessionSection | null) =>
    updateFilters({ selectedExamSection: section });
  const categorySessions = sessions.filter((session) => inCategory(session, category));
  const filteredSessions = categorySessions
    .filter(
      (session) =>
        (facultyFilter === "all" || String(session.faculty) === facultyFilter) &&
        (courseFilter === "all" || String(session.course) === courseFilter),
    )
    .sort((a, b) => {
      const difference =
        (timestampDate(a.createdAt)?.getTime() ?? 0) - (timestampDate(b.createdAt)?.getTime() ?? 0);
      return createdSort === "newest" ? -difference : difference;
    });
  const visibleSessions = filteredSessions.filter((session) =>
    dateMatchesRange(sessionDate(session), datePreset, dateFrom, dateTo),
  );
  const giaSessions = visibleSessions.filter(
    (session) => session.type === TestType.EXAM && session.examKind === ExamKind.GIA,
  );
  const preExamSessions = visibleSessions.filter(
    (session) => session.examKind === ExamKind.PRE_EXAM,
  );
  const legacyExamSessions = visibleSessions.filter(
    (session) => session.examKind === ExamKind.UNSPECIFIED,
  );
  const allExamSessions = sessions.filter(
    (session) => session.type === TestType.EXAM && session.examKind !== ExamKind.GIA,
  );
  const examSessionSections: Record<ExamSessionSection, TestSession[]> = {
    preExam: preExamSessions,
    legacy: legacyExamSessions,
  };
  const examSectionTitles: Record<ExamSessionSection, string> = {
    preExam: "Предэкзаменационное тестирование",
    legacy: "Без категории",
  };
  const sessionsToRender =
    category === "gia"
      ? giaSessions
      : category === "exam" && selectedExamSection
        ? examSessionSections[selectedExamSection]
        : category === "exam"
          ? []
          : visibleSessions;
  const focusedExamSection =
    category === "gia" || (category === "exam" && selectedExamSection !== null);
  const focusedExamTitle =
    category === "gia" ? "ГИА" : selectedExamSection ? examSectionTitles[selectedExamSection] : "";
  const dateGroups = groupSessionsByDate(sessionsToRender, createdSort);

  return (
    <div className="space-y-5" aria-label="Выданные сессии">
      <label className="portal-filters grid w-full min-w-0 max-w-sm gap-1 text-sm font-medium text-muted-foreground">
        Категория
        <select
          className={inputClass}
          value={category}
          onChange={(event) => {
            const value = event.target.value;
            setSearch((current) => {
              const next = new URLSearchParams(current);
              next.set("category", value);
              next.set("tab", "sessions");
              next.delete("section");
              return next;
            }, { replace: true });
          }}
        >
          <option value="all">Все</option>
          {canManageCurrent && <option value="current">Текущий контроль</option>}
          {(canManageExam || canApproveResults) && <>
            <option value="exam">Экзаменационные тесты</option>
            <option value="gia">ГИА</option>
          </>}
        </select>
      </label>
      {category === "exam" && selectedExamSection === null ? (
        <section aria-label="Разделы экзаменационных сессий" className="space-y-3">
          <header>
            <h2 className="m-0 text-lg font-semibold text-foreground">
              Сессии и результаты экзаменационных тестов
            </h2>
            <p className="mb-0 mt-1 text-sm text-muted-foreground">
              Выберите раздел, чтобы открыть сессии и результаты.
            </p>
          </header>
          <div className="grid gap-3 md:grid-cols-2">
            <ExamSectionCard
              title="Предэкзаменационное тестирование"
              description="Сессии для подготовки к экзамену"
              count={
                allExamSessions.filter((session) => session.examKind === ExamKind.PRE_EXAM).length
              }
              countLabel="сессий"
              onClick={() => setSelectedExamSection("preExam")}
            />
            {allExamSessions.some((session) => session.examKind === ExamKind.UNSPECIFIED) && (
              <ExamSectionCard
                title="Без категории"
                description="Старые сессии без выбранного вида тестирования"
                count={
                  allExamSessions.filter((session) => session.examKind === ExamKind.UNSPECIFIED)
                    .length
                }
                countLabel="сессий"
                onClick={() => setSelectedExamSection("legacy")}
              />
            )}
          </div>
        </section>
      ) : (
        <>
          {category === "exam" && selectedExamSection && (
            <Button
              className="h-9 gap-2 px-3 text-sm"
              type="button"
              variant="outline"
              onClick={() => setSelectedExamSection(null)}
            >
              <ChevronLeft aria-hidden="true" className="size-4" />К разделам
            </Button>
          )}
          <section aria-label="Открытый раздел сессий" className="space-y-4">
            <div
              className={
                focusedExamSection
                  ? "space-y-3 rounded-xl border border-border bg-card p-3 shadow-sm sm:p-4"
                  : "space-y-2"
              }
            >
              {focusedExamSection && (
                <header>
                  <h2 className="m-0 flex items-center gap-2 text-base font-semibold text-foreground">
                    <span
                      aria-hidden="true"
                      className="size-2 shrink-0 rounded-full bg-violet-500"
                    />
                    {focusedExamTitle}
                  </h2>
                  <p className="mb-0 mt-1 text-sm text-muted-foreground">
                    {category === "gia"
                      ? "Сессии государственной итоговой аттестации."
                      : selectedExamSection === "preExam"
                        ? "Сессии предэкзаменационного тестирования."
                        : "Сессии без указанного вида тестирования."}
                  </p>
                </header>
              )}
              <section
                aria-label="Фильтры сессий"
                className={
                  focusedExamSection
                    ? "portal-filters border-t pt-3"
                    : "portal-filters flex flex-wrap items-end gap-3 rounded-2xl bg-muted p-4"
                }
              >
                {!focusedExamSection && (
                  <h2 className="m-0 shrink-0 text-sm font-semibold text-foreground">
                    Период сессий
                  </h2>
                )}
                <div className="flex min-w-0 max-w-full flex-wrap items-end gap-3">
                  <label className="grid min-w-0 max-w-full gap-1 text-xs font-medium text-muted-foreground">
                    Даты
                    <select
                      aria-label="Период сессий"
                      className={inputClass}
                      value={datePreset}
                      onChange={(event) => updateFilters({ datePreset: event.target.value as DatePreset })}
                    >
                      <option value="all">Весь период</option>
                      <option value="today">Сегодня</option>
                      <option value="tomorrow">Завтра</option>
                      <option value="week">7 дней</option>
                      <option value="custom">Свои даты</option>
                    </select>
                  </label>
                  {datePreset === "custom" && (
                    <>
                      <label className="grid min-w-0 max-w-full gap-1 text-xs font-medium text-muted-foreground">
                        С{" "}
                        <DateTimeInput
                          aria-label="Дата начала периода"
                          className={inputClass}
                          max={dateTo || undefined}
                          type="date"
                          value={dateFrom}
                          onChange={(event) => updateFilters({ dateFrom: event.target.value })}
                        />
                      </label>
                      <label className="grid min-w-0 max-w-full gap-1 text-xs font-medium text-muted-foreground">
                        По{" "}
                        <DateTimeInput
                          aria-label="Дата окончания периода"
                          className={inputClass}
                          min={dateFrom || undefined}
                          type="date"
                          value={dateTo}
                          onChange={(event) => updateFilters({ dateTo: event.target.value })}
                        />
                      </label>
                    </>
                  )}
                  <EducationFilterSelects
                    faculty={facultyFilter}
                    course={courseFilter}
                    onFacultyChange={(value) => updateFilters({ facultyFilter: value, courseFilter: "all" })}
                    onCourseChange={(value) => updateFilters({ courseFilter: value })}
                  />
                  <label className="grid min-w-0 max-w-full gap-1 text-xs font-medium text-muted-foreground">
                    Порядок
                    <select
                      aria-label="Порядок сессий по дате"
                      className={inputClass}
                      value={createdSort}
                      onChange={(event) =>
                        updateFilters({ createdSort: event.target.value as "newest" | "oldest" })
                      }
                    >
                      <option value="newest">Сначала новые</option>
                      <option value="oldest">Сначала старые</option>
                    </select>
                  </label>
                </div>
              </section>
            </div>
            {!sessions.length && category !== "exam" && category !== "gia" ? (
              <EmptyPanel
                title="Сессий пока нет"
                description="Создайте тест и выдайте его курсу или выбранным группам."
              />
            ) : !categorySessions.length && category !== "exam" && category !== "gia" ? (
              <EmptyPanel
                title="В этой категории сессий пока нет"
                description="Выберите другую категорию или посмотрите все сессии."
              />
            ) : !sessionsToRender.length ? (
              <EmptyPanel
                title={
                  category === "gia"
                    ? "Сессий ГИА за этот период нет"
                    : selectedExamSection
                      ? "В разделе сессий за этот период нет"
                      : "За этот период сессий нет"
                }
                description="Измените фильтры или выберите другой период."
              />
            ) : (
              dateGroups.map((group) => (
                <section key={group.key} className="space-y-2">
                  <header className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="m-0 text-base font-semibold capitalize text-foreground">
                      {group.date ? formatSessionDate(group.date) : "Дата не указана"}
                    </h2>
                    <span className="rounded-full bg-violet-50 dark:bg-violet-950 px-2.5 py-1 text-xs font-medium text-violet-700 dark:text-violet-300">
                      {sessionCountTitle(group.sessions.length)}
                    </span>
                  </header>
                  <div className="space-y-2">
                    {group.sessions.map((session) => {
                      const windowState = sessionWindowState(session);
                      const statusLabel =
                        windowState === "scheduled"
                          ? "Запланирована"
                          : windowState === "open"
                            ? "Открыта"
                            : "Закрыта";
                      const statusClass =
                        windowState === "open"
                          ? "bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 ring-1 ring-inset ring-emerald-200 dark:ring-emerald-800"
                          : windowState === "scheduled"
                            ? "bg-blue-50 dark:bg-blue-950 text-blue-700 dark:text-blue-300 ring-1 ring-inset ring-blue-200 dark:ring-blue-800"
                            : "bg-muted text-muted-foreground ring-1 ring-inset ring-border";
                      const targetCount =
                        session.targetScope === SessionScope.STUDENT
                          ? Math.max(session.students.length, session.student ? 1 : 0)
                          : session.targets.length;
                      return (
                        <Card
                          key={session.id.toString()}
                          className="portal-action-card gap-2 p-3 shadow-none sm:p-3.5"
                        >
                          <header className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <h3 className="m-0 break-words text-base font-semibold leading-5 text-foreground">
                                {session.testTitle}
                              </h3>
                              <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                                <span
                                  className={`rounded-full px-2.5 py-1 font-semibold ring-1 ring-inset ${session.type === TestType.CURRENT ? "bg-blue-50 dark:bg-blue-950 text-blue-800 dark:text-blue-200 ring-blue-200 dark:ring-blue-800" : session.examKind === ExamKind.GIA ? "bg-fuchsia-50 dark:bg-fuchsia-950 text-fuchsia-800 dark:text-fuchsia-200 ring-fuchsia-200 dark:ring-fuchsia-800" : "bg-violet-50 dark:bg-violet-950 text-violet-800 dark:text-violet-200 ring-violet-200 dark:ring-violet-800"}`}
                                >
                                  {testCategoryTitle(session.type, session.examKind)}
                                </span>
                                <span className="rounded-full bg-cyan-50 dark:bg-cyan-950 px-2.5 py-1 font-medium text-cyan-800 dark:text-cyan-200 ring-1 ring-inset ring-cyan-200 dark:ring-cyan-800">
                                  {session.mode === SessionMode.SUPERVISED
                                    ? "Под контролем"
                                    : "Самостоятельно"}
                                </span>
                                <span className="rounded-full bg-indigo-50 dark:bg-indigo-950 px-2.5 py-1 font-medium text-indigo-800 dark:text-indigo-200 ring-1 ring-inset ring-indigo-200 dark:ring-indigo-800">
                                  {questionCountTitle(session.questionCount)}
                                </span>
                                <span className="rounded-full bg-amber-50 dark:bg-amber-950 px-2.5 py-1 font-medium text-amber-800 dark:text-amber-200 ring-1 ring-inset ring-amber-200 dark:ring-amber-800">
                                  {session.durationMinutes} мин. на попытку
                                </span>
                                <span className="rounded-full bg-emerald-50 dark:bg-emerald-950 px-2.5 py-1 font-medium text-emerald-800 dark:text-emerald-200 ring-1 ring-inset ring-emerald-200 dark:ring-emerald-800">
                                  {session.targetScope === SessionScope.COURSE
                                    ? "Весь курс"
                                    : session.targetScope === SessionScope.STUDENT
                                      ? `${targetCount} ${targetCount === 1 ? "студент" : "студентов"}`
                                      : groupCountTitle(targetCount)}
                                </span>
                                {session.type === TestType.EXAM && (
                                  <span
                                    className={`rounded-full px-2.5 py-1 font-medium ring-1 ring-inset ${!session.showResult ? "bg-muted text-muted-foreground ring-border" : session.resultsApproved ? "bg-emerald-50 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-200 ring-emerald-200 dark:ring-emerald-800" : "bg-amber-50 dark:bg-amber-950 text-amber-800 dark:text-amber-200 ring-amber-200 dark:ring-amber-800"}`}
                                  >
                                    {!session.showResult
                                      ? "Результат скрыт"
                                      : session.resultsApproved
                                        ? "Результат опубликован"
                                        : "Ожидает подтверждения"}
                                  </span>
                                )}
                              </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5">
                              <span
                                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${statusClass}`}
                              >
                                <span
                                  aria-hidden="true"
                                  className={`size-1.5 rounded-full ${windowState === "open" ? "bg-emerald-500" : windowState === "scheduled" ? "bg-blue-500" : "bg-slate-400"}`}
                                />
                                {statusLabel}
                              </span>
                              <CommonPopover
                                items={
                                  !(session.type === TestType.CURRENT ? canManageCurrent : canManageExam)
                                    ? [
                                        {
                                          label: "Результаты и подтверждение",
                                          icon: <BarChart3 aria-hidden="true" className="size-4" />,
                                          disabled: busy,
                                          onClick: () => onStatistics(session),
                                        },
                                      ]
                                    : [
                                        {
                                          label: "Результаты",
                                          icon: <BarChart3 aria-hidden="true" className="size-4" />,
                                          disabled: busy,
                                          onClick: () => onStatistics(session),
                                        },
                                        {
                                          label: "Редактировать сессию",
                                          icon: <Pencil aria-hidden="true" className="size-4" />,
                                          disabled: busy,
                                          onClick: () => onEditSession(session),
                                        },
                                        {
                                          label: "Тест при выдаче",
                                          icon: <Eye aria-hidden="true" className="size-4" />,
                                          disabled: busy,
                                          onClick: () => onViewTest(session),
                                        },
                                        {
                                          label: "Редактировать тест в банке",
                                          icon: <BookOpen aria-hidden="true" className="size-4" />,
                                          disabled: busy,
                                          onClick: () => onEditTest(session),
                                        },
                                        ...(session.status === SessionStatus.OPEN
                                          ? [
                                              {
                                                label: "Закрыть сессию",
                                                icon: <X aria-hidden="true" className="size-4" />,
                                                style:
                                                  "text-red-700 dark:text-red-300 focus:bg-red-50 dark:focus:bg-red-950 focus:text-red-800 dark:focus:text-red-200",
                                                disabled: busy,
                                                onClick: () => onClose(session),
                                              },
                                            ]
                                          : []),
                                        {
                                          label: "В архив",
                                          icon: (
                                            <ArchiveIcon aria-hidden="true" className="size-4" />
                                          ),
                                          disabled: busy,
                                          onClick: () => onArchive(session),
                                        },
                                      ]
                                }
                              />
                            </div>
                          </header>
                          {session.sectionQuotas.some((quota) => quota.questionCount > 0) && (
                            <div
                              aria-label="Распределение вопросов по разделам"
                              className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]"
                            >
                              <span className="font-medium text-muted-foreground">Разделы:</span>
                              {session.sectionQuotas
                                .filter((quota) => quota.questionCount > 0)
                                .map((quota, index) => (
                                  <span
                                    className={`rounded-full px-2 py-0.5 font-medium ring-1 ring-inset ${["bg-fuchsia-50 dark:bg-fuchsia-950 text-fuchsia-800 dark:text-fuchsia-200 ring-fuchsia-200 dark:ring-fuchsia-800", "bg-violet-50 dark:bg-violet-950 text-violet-800 dark:text-violet-200 ring-violet-200 dark:ring-violet-800", "bg-blue-50 dark:bg-blue-950 text-blue-800 dark:text-blue-200 ring-blue-200 dark:ring-blue-800"][index % 3]}`}
                                    key={quota.section || "unassigned"}
                                  >
                                    {quota.section || "Без раздела"} · {quota.questionCount}
                                  </span>
                                ))}
                            </div>
                          )}

                          <div
                            className={`mt-2.5 grid gap-2.5 border-t pt-2.5 ${session.mode === SessionMode.SUPERVISED ? "sm:grid-cols-[minmax(14rem,0.75fr)_minmax(0,1.25fr)]" : ""}`}
                          >
                            {session.mode === SessionMode.SUPERVISED && (
                              <section className="min-w-0">
                                <h4 className="mb-1 mt-0 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                                  Окно прохождения
                                </h4>
                                <div className="grid grid-cols-2 gap-1.5">
                                  <div className="min-w-0 rounded-lg bg-blue-50 dark:bg-blue-950 px-3 py-2">
                                    <span className="block text-[10px] font-semibold uppercase tracking-wide text-blue-700 dark:text-blue-300">
                                      Открытие
                                    </span>
                                    <strong className="mt-1 block text-sm font-semibold tabular-nums text-foreground">
                                      {formatSessionClock(session.opensAt)}
                                    </strong>
                                  </div>
                                  <div className="min-w-0 rounded-lg bg-blue-50 dark:bg-blue-950 px-3 py-2">
                                    <span className="block text-[10px] font-semibold uppercase tracking-wide text-blue-700 dark:text-blue-300">
                                      Закрытие
                                    </span>
                                    <strong className="mt-1 block text-sm font-semibold tabular-nums text-foreground">
                                      {formatSessionClock(session.closesAt)}
                                    </strong>
                                  </div>
                                </div>
                              </section>
                            )}

                            <section className="min-w-0">
                              <h4 className="mb-1 mt-0 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                                Кому назначено
                              </h4>
                              <SessionAudience session={session} />
                            </section>
                          </div>
                        </Card>
                      );
                    })}
                  </div>
                </section>
              ))
            )}
          </section>
        </>
      )}
    </div>
  );
}

export const MemoManagerSessions = memo(ManagerSessions);

export function SessionAudience({ session }: { session: TestSession }) {
  if (session.targetScope === SessionScope.COURSE) {
    return (
      <div className="flex flex-wrap gap-2">
        <span className="inline-flex max-w-full items-center rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950 px-3 py-2 text-xs font-medium leading-5 text-emerald-900 dark:text-emerald-200">
          Весь курс · {educationFacultyOptionLabels[session.faculty] ?? "Факультет не указан"} ·{" "}
          {educationCourseTitle(session.course)}
        </span>
      </div>
    );
  }
  if (session.targetScope === SessionScope.STUDENT) {
    const students = session.students.length > 0 ? session.students : session.student ? [session.student] : [];
    return (
      <div className="flex flex-wrap gap-2">
        {students.map((student) => (
          <div
            className="min-w-0 max-w-full rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950 px-3 py-2"
            key={student.userId.toString()}
          >
            <strong className="block text-xs font-semibold text-emerald-950 dark:text-emerald-200">
              {student.fullName || "Студент"}
            </strong>
            <span className="mt-0.5 block break-words text-[11px] leading-4 text-emerald-900 dark:text-emerald-200">
              Зачётная книжка {student.recordBook} · группа {student.groupCode || "—"} ·{" "}
              {student.faculty || "Факультет не указан"} · {educationCourseTitle(student.course)}
            </span>
          </div>
        ))}
      </div>
    );
  }
  const targets = session.targets;
  if (targets.length === 0) return <p className="m-0 text-xs text-muted-foreground">Группы не указаны</p>;
  const targetDetails = [
    ...new Set(
      targets
        .map((target) =>
          [
            target.faculty || educationFacultyOptionLabels[session.faculty],
            target.specialty,
            target.discipline,
            target.semester,
          ]
            .filter(Boolean)
            .join(" · "),
        )
        .filter(Boolean),
    ),
  ];
  return (
    <div className="space-y-2">
      {targetDetails.length === 1 && (
        <p className="m-0 text-xs leading-5 text-muted-foreground">{targetDetails[0]}</p>
      )}
      <div className="flex flex-wrap gap-1.5">
        {targets.map((target) => (
          <span
            className="rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950 px-2.5 py-1 text-xs font-medium text-blue-900 dark:text-blue-200"
            key={target.id.toString()}
          >
            Группа {target.groupCode}
          </span>
        ))}
      </div>
      {targetDetails.length > 1 && (
        <details className="text-xs text-muted-foreground">
          <summary className="portal-action-row min-h-11 rounded-xl px-3 py-3 font-medium text-brand select-none">
            Подробнее о группах
          </summary>
          <ul className="mb-0 mt-1 list-disc space-y-1 pl-5">
            {targets.map((target) => {
              const details = [
                target.faculty || educationFacultyOptionLabels[session.faculty],
                target.specialty,
                target.discipline,
                target.semester,
              ]
                .filter(Boolean)
                .join(" · ");
              return (
                <li key={target.id.toString()}>
                  Группа {target.groupCode}
                  {details ? " · " + details : ""}
                </li>
              );
            })}
          </ul>
        </details>
      )}
    </div>
  );
}
