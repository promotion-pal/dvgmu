import {
  type SessionStatistics,
  fetchSessionStatistics,
  SessionScope,
  TestType,
  generateExamStatementDocument,
  generateSessionResultsDocument,
  approveSessionResults,
  AttemptStatus,
  resetCompletedAttempt,
  SessionMode,
} from "./test.api";
import {
  useUserProvider,
  type StudentGroupMember,
  userHasPermission,
} from "@/features/campus/widgets/session";
import { useState, useEffect } from "react";
import {
  errorMessage,
  saveStoredFile,
  testCategoryTitle,
  disciplineTitle,
  formatSessionClock,
  questionCountTitle,
  attemptStatusPresentation,
  gradeTitle,
  durationTitle,
} from "./testing.utils";
import { UserPermission } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { Card } from "@/shared/ui/card";
import {
  educationFacultyOptionLabels,
  educationCourseTitle,
} from "@/features/campus/widgets/education/education.catalog";
import { Button } from "@/shared/ui/button";
import { CommonPopover } from "@/features/campus/shared/components/menu";
import { Download, FileSpreadsheet, ArrowLeft, RotateCcw } from "lucide-react";
import { SessionAudience } from "./test-sessions.ui";
import { Notice, KPI } from "./testing-shared.ui";
import { Pagination } from "@/features/campus/shared/components/pagination/pagination";
import { sessionLearners, type SessionLearner } from "./testing-students";

export function SessionAnalysisPage({ sessionId, onBack }: { sessionId: bigint; onBack: () => void }) {
  const listStudentGroupMembers = useUserProvider((state) => state.listStudentGroupMembers);
  const downloadUserDocument = useUserProvider((state) => state.downloadUserDocument);
  const user = useUserProvider((state) => state.user);
  const [exportingDocument, setExportingDocument] = useState<"results" | "statement" | null>(null);
  const [approvingResults, setApprovingResults] = useState(false);
  const [approvalError, setApprovalError] = useState("");
  const [exportError, setExportError] = useState("");
  const [statistics, setStatistics] = useState<SessionStatistics | null>(null);
  const [students, setStudents] = useState<StudentGroupMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [rosterError, setRosterError] = useState("");
  const [resetError, setResetError] = useState("");
  const [notice, setNotice] = useState("");
  const [resettingUserId, setResettingUserId] = useState<bigint | null>(null);
  const [groupFilter, setGroupFilter] = useState("");
  const [resultsPage, setResultsPage] = useState(1);
  const [resultsPageSize, setResultsPageSize] = useState(25);

  const [revision, setRevision] = useState(0);
  const refresh = () => {
    setLoading(true);
    setError("");
    setRosterError("");
    setRevision((value) => value + 1);
  };
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const nextStatistics = await fetchSessionStatistics(sessionId);
        if (cancelled) return;
        const session = nextStatistics.session;
        if (!session) throw new Error("Сервис тестирования не вернул сессию");
        setStatistics(nextStatistics);
        if (session.targetScope === SessionScope.STUDENT) {
          const targets = session.students.length
            ? session.students
            : session.student ? [session.student] : [];
          setStudents(targets);
        } else {
          const groups = session.targetScope === SessionScope.GROUPS
            ? session.targets.map((target) => target.groupCode)
            : [];
          try {
            const members = await listStudentGroupMembers(session.faculty, session.course, groups);
            if (!cancelled) setStudents(members);
          } catch (cause) {
            if (cancelled) return;
            setStudents([]);
            setRosterError(errorMessage(cause));
          }
        }
      } catch (cause) {
        if (cancelled) return;
        setError(errorMessage(cause));
        setStatistics(null);
        setStudents([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => { cancelled = true; };
  }, [listStudentGroupMembers, sessionId, revision]);

  const learners = sessionLearners(students, statistics?.attempts ?? []);
  const groups = [...new Set(learners.map((learner) => learner.groupCode).filter(Boolean))].sort(
    (a, b) => a.localeCompare(b, "ru"),
  );
  const filteredLearners = groupFilter
    ? learners.filter((learner) => learner.groupCode === groupFilter)
    : learners;
  const resultsPageCount = Math.max(1, Math.ceil(filteredLearners.length / resultsPageSize));
  const currentResultsPage = Math.min(resultsPage, resultsPageCount);
  const visibleLearners = filteredLearners.slice(
    (currentResultsPage - 1) * resultsPageSize,
    currentResultsPage * resultsPageSize,
  );
  const session = statistics?.session;
  const canApproveResults = userHasPermission(user, UserPermission.TEST_RESULTS_APPROVE);
  const canManageSession =
    userHasPermission(user, UserPermission.TEST_MANAGE) ||
    (session?.type === TestType.CURRENT
      ? userHasPermission(user, UserPermission.TEST_CURRENT_MANAGE)
      : session?.type === TestType.EXAM &&
        userHasPermission(user, UserPermission.TEST_EXAM_MANAGE));

  async function exportSessionDocument(kind: "results" | "statement") {
    setExportingDocument(kind);
    setExportError("");
    try {
      const file =
        kind === "statement"
          ? await generateExamStatementDocument(sessionId)
          : await generateSessionResultsDocument(sessionId);
      saveStoredFile(file, await downloadUserDocument(file.id));
    } catch (cause) {
      setExportError(errorMessage(cause));
    } finally {
      setExportingDocument(null);
    }
  }

  async function approveResults() {
    if (
      session?.type !== TestType.EXAM ||
      !session.showResult ||
      session.resultsApproved ||
      !canApproveResults ||
      approvingResults
    )
      return;
    setApprovingResults(true);
    setNotice("");
    setApprovalError("");
    try {
      await approveSessionResults(sessionId);
      setNotice("Результаты подтверждены и опубликованы в личных кабинетах студентов.");
      refresh();
    } catch (cause) {
      setApprovalError(errorMessage(cause));
    } finally {
      setApprovingResults(false);
    }
  }

  async function resetAttempt(learner: SessionLearner) {
    if (!learner.attempt || learner.attempt.status !== AttemptStatus.COMPLETED) return;
    const confirmed = window.confirm(
      `Удалить результат студента «${learner.fullName}»? Ответы и оценка будут удалены. Он сможет начать заново, пока сессия доступна.`,
    );
    if (!confirmed) return;
    setResettingUserId(learner.userId);
    setResetError("");
    setNotice("");
    try {
      await resetCompletedAttempt(sessionId, learner.userId);
      setNotice(
        `Результат студента «${learner.fullName}» удалён. Попытку можно начать заново, пока сессия открыта.`,
      );
      refresh();
    } catch (cause) {
      setResetError(errorMessage(cause));
    } finally {
      setResettingUserId(null);
    }
  }

  return (
    <div className="space-y-3">
      <Card className="space-y-2 p-3 sm:p-4">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap gap-1.5 text-xs">
              <span className="rounded-full bg-violet-50 dark:bg-violet-950 px-2.5 py-1 font-medium text-violet-800 dark:text-violet-200">
                {session ? testCategoryTitle(session.type, session.examKind) : "Сессия"}
              </span>
              {session && (
                <span className="rounded-full bg-muted px-2.5 py-1 font-medium text-muted-foreground">
                  {session.mode === SessionMode.SUPERVISED ? "Под контролем" : "Самостоятельно"}
                </span>
              )}
            </div>
            <h2 className="mb-0 mt-1 text-lg font-semibold text-foreground">
              {session?.testTitle ?? "Анализ сессии"}
            </h2>
            {session && (
              <p className="mb-0 mt-0.5 text-sm text-muted-foreground">
                {disciplineTitle(session.discipline, session.subject)} ·{" "}
                {educationFacultyOptionLabels[session.faculty] ?? "Факультет не указан"} ·{" "}
                {educationCourseTitle(session.course)}
              </p>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {session?.type === TestType.EXAM &&
              session.showResult &&
              canApproveResults &&
              !session.resultsApproved && (
                <Button
                  className="bg-blue-700 text-white hover:bg-blue-800"
                  disabled={approvingResults}
                  onClick={() => void approveResults()}
                  type="button"
                >
                  {approvingResults ? "Подтверждаю…" : "Подтвердить результаты студентам"}
                </Button>
              )}
            {session && (
              <CommonPopover
                items={[
                  {
                    label:
                      exportingDocument === "results"
                        ? "Формирую ведомость…"
                        : "Ведомость результатов (DOCX)",
                    icon: <Download aria-hidden="true" className="size-4" />,
                    disabled: exportingDocument !== null,
                    onClick: () => void exportSessionDocument("results"),
                  },
                  ...(session.type === TestType.EXAM
                    ? [
                        {
                          label:
                            exportingDocument === "statement"
                              ? "Формирую экзаменационную ведомость…"
                              : "Экзаменационная ведомость по образцу",
                          icon: <FileSpreadsheet aria-hidden="true" className="size-4" />,
                          disabled: exportingDocument !== null,
                          onClick: () => void exportSessionDocument("statement"),
                        },
                      ]
                    : []),
                ]}
              />
            )}
            <Button type="button" variant="outline" className="gap-2" onClick={onBack}>
              <ArrowLeft aria-hidden="true" className="size-4" />К сессиям
            </Button>
          </div>
        </header>
        {exportError && (
          <p role="alert" className="m-0 rounded-lg bg-red-50 dark:bg-red-950 px-3 py-2 text-sm text-red-700 dark:text-red-300">
            {exportError}
          </p>
        )}
        {session && (
          <div className="flex flex-wrap gap-1.5 border-t border-border pt-2 text-xs">
            <span className="rounded-lg bg-blue-50 dark:bg-blue-950 px-2.5 py-1.5 font-medium text-blue-800 dark:text-blue-200">
              Окно: {formatSessionClock(session.opensAt)} — {formatSessionClock(session.closesAt)}
            </span>
            <span className="rounded-lg bg-violet-50 dark:bg-violet-950 px-2.5 py-1.5 font-medium text-violet-800 dark:text-violet-200">
              {questionCountTitle(session.questionCount)}
            </span>
            <span className="rounded-lg bg-violet-50 dark:bg-violet-950 px-2.5 py-1.5 font-medium text-violet-800 dark:text-violet-200">
              {session.durationMinutes} мин. на попытку
            </span>
            <SessionAudience session={session} />
            {session.type === TestType.EXAM && (
              <span
                className={`rounded-lg px-2.5 py-1.5 font-medium ${!session.showResult ? "bg-muted text-muted-foreground" : session.resultsApproved ? "bg-emerald-50 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-200" : "bg-amber-50 dark:bg-amber-950 text-amber-800 dark:text-amber-200"}`}
              >
                {!session.showResult
                  ? "Результат скрыт"
                  : session.resultsApproved
                    ? "Результаты опубликованы"
                    : "Ожидает подтверждения отдела тестирования"}
              </span>
            )}
          </div>
        )}
      </Card>

      {error && (
        <Notice tone="error" onClose={() => setError("")}>
          {error}
        </Notice>
      )}
      {rosterError && (
        <Notice
          tone="error"
          onClose={() => setRosterError("")}
        >{`Не удалось получить список студентов MDM. Показаны сохранённые попытки: ${rosterError}`}</Notice>
      )}
      {approvalError && (
        <Notice tone="error" onClose={() => setApprovalError("")}>
          {approvalError}
        </Notice>
      )}
      {resetError && (
        <Notice tone="error" onClose={() => setResetError("")}>
          {resetError}
        </Notice>
      )}
      {notice && (
        <Notice tone="success" onClose={() => setNotice("")}>
          {notice}
        </Notice>
      )}

      {loading ? (
        <Card className="p-5">
          <p className="m-0 text-sm text-muted-foreground">Загружаю студентов и результаты…</p>
        </Card>
      ) : (
        statistics && (
          <>
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
              <KPI label="Назначено студентам" value={String(learners.length)} />
              <KPI label="Начали" value={String(statistics.startedCount)} />
              <KPI label="Завершили" value={String(statistics.completedCount)} />
              <KPI
                label="Средний результат"
                value={`${Math.round(statistics.averageScorePercent)}%`}
              />
            </div>
            <Card className="overflow-hidden p-0">
              <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3 sm:px-5">
                <div>
                  <h3 className="m-0 text-base font-semibold text-foreground">Студенты и попытки</h3>
                  {canManageSession && (
                    <p className="mb-0 mt-0.5 text-xs text-muted-foreground">
                      Завершённую попытку можно сбросить, чтобы студент прошёл сессию повторно.
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-muted-foreground">
                    Группа
                    <select
                      aria-label="Фильтр по группе"
                      className="h-9 min-w-36 rounded-lg border border-border bg-card px-2.5 text-sm font-medium text-foreground"
                      value={groupFilter}
                      onChange={(event) => {
                        setGroupFilter(event.target.value);
                        setResultsPage(1);
                      }}
                    >
                      <option value="">Все группы</option>
                      {groups.map((group) => (
                        <option key={group} value={group}>
                          {group}
                        </option>
                      ))}
                    </select>
                  </label>
                  <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-medium text-muted-foreground">
                    {filteredLearners.length}/{learners.length}
                  </span>
                </div>
              </header>
              {learners.length ? (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[900px] text-left text-sm">
                    <thead>
                      <tr className="border-b border-border text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                        <th className="px-4 py-2.5 sm:px-5">Студент</th>
                        <th className="px-4 py-2.5">Зачётка</th>
                        <th className="px-4 py-2.5">Группа</th>
                        <th className="px-4 py-2.5">Статус</th>
                        <th className="px-4 py-2.5">Результат</th>
                        <th className="w-14 px-4 py-2.5">
                          <span className="sr-only">Действия</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {visibleLearners.map((learner) => {
                        const status = attemptStatusPresentation(learner.attempt?.status);
                        const completed = learner.attempt?.status === AttemptStatus.COMPLETED;
                        return (
                          <tr
                            className="border-b border-border last:border-0"
                            key={learner.userId.toString()}
                          >
                            <td className="px-4 py-3 sm:px-5">
                              <span className="block font-medium text-foreground">
                                {learner.fullName}
                              </span>
                              <span className="block text-xs text-muted-foreground">Студент</span>
                            </td>
                            <td className="px-4 py-3 text-muted-foreground">
                              {learner.recordBook || "—"}
                            </td>
                            <td className="px-4 py-3 text-muted-foreground">{learner.groupCode || "—"}</td>
                            <td className="px-4 py-3">
                              <span
                                className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium ${status.className}`}
                              >
                                {status.title}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-muted-foreground">
                              {completed && learner.attempt ? (
                                <>
                                  <strong className="text-foreground">
                                    {learner.attempt.correctCount}/{learner.attempt.totalCount} ·{" "}
                                    {Math.round(learner.attempt.scorePercent)}%
                                  </strong>
                                  <span className="ml-1 text-xs">
                                    {gradeTitle(learner.attempt.scorePercent, statistics.session)}
                                  </span>
                                </>
                              ) : learner.attempt?.status === AttemptStatus.IN_PROGRESS ? (
                                `В процессе · ${durationTitle(Number(learner.attempt.durationSeconds))}`
                              ) : learner.attempt?.status === AttemptStatus.EXPIRED ? (
                                "Время попытки истекло"
                              ) : (
                                "—"
                              )}
                            </td>
                            <td className="px-3 py-2 text-right">
                              {canManageSession && completed && learner.attempt && (
                                <CommonPopover
                                  items={[
                                    {
                                      label:
                                        resettingUserId === learner.userId
                                          ? "Сбрасываю…"
                                          : "Сбросить попытку",
                                      icon: <RotateCcw aria-hidden="true" className="size-4" />,
                                      style: "text-red-700 dark:text-red-300 focus:bg-red-50 dark:focus:bg-red-950 focus:text-red-800 dark:focus:text-red-200",
                                      disabled: resettingUserId !== null,
                                      onClick: () => void resetAttempt(learner),
                                    },
                                  ]}
                                />
                              )}
                            </td>
                          </tr>
                        );
                      })}
                      {filteredLearners.length === 0 && (
                        <tr>
                          <td className="px-4 py-8 text-center text-sm text-muted-foreground" colSpan={6}>
                            В этой группе нет записей.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="m-0 px-4 py-6 text-sm text-muted-foreground sm:px-5">
                  В назначенных группах пока нет активных студентов.
                </p>
              )}
              {filteredLearners.length > resultsPageSize && (
                <div className="px-4 pb-4 sm:px-5">
                  <Pagination
                    page={currentResultsPage}
                    pageCount={resultsPageCount}
                    pageSize={resultsPageSize}
                    totalItems={filteredLearners.length}
                    onPageChange={setResultsPage}
                    onPageSizeChange={(size) => {
                      setResultsPageSize(size);
                      setResultsPage(1);
                    }}
                  />
                </div>
              )}
            </Card>
          </>
        )
      )}
    </div>
  );
}
