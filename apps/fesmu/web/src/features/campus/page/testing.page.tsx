import { useUserProvider, userHasPermission } from "@/features/campus/widgets/session";
import { useSearchParams, useNavigate } from "react-router-dom";
import { useTestingLanguage } from "@/features/campus/widgets/test/testing-i18n";
import {
  type CatalogCategory,
  type ManagerTab,
  managerTabFromUrl,
  managerTabParams,
  issuedSessionParams,
  inCategory,
  sessionPath,
} from "@/features/campus/widgets/test/testing-filters";
import { UserPermission } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { useState, useMemo, useCallback, useEffect } from "react";
import {
  type TestSummary,
  type TestSession,
  type StudentSession,
  TestType,
  ExamKind,
  type Test,
  type Attempt,
  type AttemptResult,
  listTests,
  listTestSessions,
  listStudentSessions,
  updateTest,
  createTest,
  fetchTest,
  generateGiaVariants,
  type SessionMode,
  SessionScope,
  issueTestSession,
  type SessionStatus,
  updateTestSession,
  closeTestSession,
  archiveTest,
  archiveTestSession,
  startAttempt,
  submitAttempt,
  saveAttemptAnswer,
} from "@/features/campus/widgets/test/test.api";
import {
  type TestCategory,
  type TestDraft,
  TestBuilder,
} from "@/features/campus/widgets/test/test-editor.ui";
import {
  type GiaManagementView,
  ArchiveManager,
  GiaVariantsPage,
  MemoTestDetails,
  MemoTestCatalog,
} from "@/features/campus/widgets/test/test-catalog.ui";
import {
  errorMessage,
  gradeTitle,
  isAttemptExpired,
  testRequiresSingleAnswer,
} from "@/features/campus/widgets/test/testing.utils";
import {
  type SessionTargetDraft,
  SessionIssueForm,
} from "@/features/campus/widgets/test/test-issue.ui";
import {
  CommonWrapper,
  CommonWrapperTitle,
} from "@/features/campus/shared/components/common-wrapper";
import { Button } from "@/shared/ui/button";
import { RefreshCw } from "lucide-react";
import { Notice, TabButton } from "@/features/campus/widgets/test/testing-shared.ui";
import { AttemptRunner } from "@/features/campus/widgets/test/test-attempt.ui";
import { Card } from "@/shared/ui/card";
import { SessionAnalysisPage } from "@/features/campus/widgets/test/test-analysis.ui";
import { MemoManagerSessions } from "@/features/campus/widgets/test/test-sessions.ui";
import { StudentSessions } from "@/features/campus/widgets/test/test-student.ui";

export { PublicExamTestPage } from "@/features/campus/widgets/test/test-public.ui";

export function TestingPage({
  mode,
  analysisSessionId,
}: { mode: "manager" | "student"; analysisSessionId?: bigint }) {
  const user = useUserProvider((state) => state.user);
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { t: testingText } = useTestingLanguage();
  const categoryParam = searchParams.get("category");
  const catalogCategory: CatalogCategory =
    categoryParam === "current" || categoryParam === "exam" || categoryParam === "gia"
      ? categoryParam : "all";
  const isStudent = mode === "student";
  const canManageCurrent =
    userHasPermission(user, UserPermission.TEST_MANAGE) ||
    userHasPermission(user, UserPermission.TEST_CURRENT_MANAGE);
  const canManageExam =
    userHasPermission(user, UserPermission.TEST_MANAGE) ||
    userHasPermission(user, UserPermission.TEST_EXAM_MANAGE);
  const canManageBank = !isStudent && (canManageCurrent || canManageExam);
  const canApproveResults =
    !isStudent && userHasPermission(user, UserPermission.TEST_RESULTS_APPROVE);
  const canManage = canManageBank || canApproveResults;
  const [tests, setTests] = useState<TestSummary[]>([]);
  const [sessions, setSessions] = useState<TestSession[]>([]);
  const [studentSessions, setStudentSessions] = useState<StudentSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const defaultBuilderCategory: TestCategory =
    canManageCurrent && (!canManageExam || catalogCategory !== "exam")
      ? { type: TestType.CURRENT, examKind: ExamKind.UNSPECIFIED }
      : { type: TestType.EXAM, examKind: ExamKind.GIA };
  const [building, setBuilding] = useState(false);
  const managerTab = building ? "builder" : managerTabFromUrl(searchParams, canManageBank, canManageExam);
  const setManagerTab = useCallback((tab: ManagerTab, resetCategory = false) => {
    setBuilding(tab === "builder");
    setSearchParams((current) => managerTabParams(current, tab, resetCategory), { replace: true });
  }, [setSearchParams]);
  const [giaView, setGiaView] = useState<GiaManagementView>("banks");
  const [buildingCategory, setBuildingCategory] = useState<TestCategory | null>(null);
  const [editingTest, setEditingTest] = useState<Test | null>(null);
  const [viewingTest, setViewingTest] = useState<Test | null>(null);
  const [issuingTest, setIssuingTest] = useState<Test | null>(null);
  const [editingSession, setEditingSession] = useState<TestSession | null>(null);
  const [editingSessionTest, setEditingSessionTest] = useState<Test | null>(null);
  const [active, setActive] = useState<{ attempt: Attempt; session: TestSession } | null>(null);
  const activeAttempt = active?.attempt;
  const activeAttemptSession = active?.session;
  const [lastResult, setLastResult] = useState<AttemptResult | null>(null);
  const [lastResultGrade, setLastResultGrade] = useState("");
  const [analysisReloadKey, setAnalysisReloadKey] = useState(0);
  const activeTests = useMemo(() => tests.filter((test) => !test.archived), [tests]);
  const archivedTests = useMemo(() => tests.filter((test) => test.archived), [tests]);
  const activeSessions = useMemo(() => sessions.filter((session) => !session.archived), [sessions]);
  const archivedSessions = sessions.filter((session) =>
    session.archived && (session.type === TestType.CURRENT ? canManageCurrent : canManageExam),
  );

  const [revision, setRevision] = useState(0);
  const reload = useCallback(() => {
    setLoading(true);
    setError("");
    setRevision((value) => value + 1);
  }, []);

  useEffect(() => {
    if (analysisSessionId) return;
    let cancelled = false;
    const load = async () => {
      try {
        if (canManage) {
          const [catalog, issued] = await Promise.all([
            canManageBank ? listTests() : Promise.resolve([]),
            listTestSessions(),
          ]);
          if (cancelled) return;
          setTests(catalog);
          setSessions(issued);
        } else {
          const assigned = await listStudentSessions();
          if (!cancelled) setStudentSessions(assigned);
        }
      } catch (cause) {
        if (!cancelled) setError(errorMessage(cause));
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => { cancelled = true; };
  }, [analysisSessionId, canManage, canManageBank, revision]);

  const handleSave = async (input: TestDraft) => {
    setBusy(true);
    setActionError("");
    try {
      if (editingTest) {
        await updateTest(editingTest.id, input);
        setNotice("Изменения теста сохранены.");
      } else {
        await createTest(input);
        setNotice("Тест создан и добавлен в банк.");
      }
      setEditingTest(null);
      setBuildingCategory(null);
      setViewingTest(null);
      setIssuingTest(null);
      setEditingSession(null);
      setEditingSessionTest(null);
      setManagerTab("bank");
      reload();
    } catch (cause) {
      setActionError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  const beginCreate = useCallback((category: TestCategory) => {
    setBuildingCategory(category);
    setEditingTest(null);
    setViewingTest(null);
    setIssuingTest(null);
    setManagerTab("builder");
  }, [setManagerTab]);

  const handleViewTest = useCallback(async (summary: TestSummary) => {
    setBusy(true);
    setActionError("");
    try {
      setViewingTest(await fetchTest(summary.id));
      setIssuingTest(null);
      setManagerTab("bank");
    } catch (cause) {
      setActionError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }, [setManagerTab]);

  const handlePrepareIssue = useCallback(async (summary: TestSummary) => {
    setBusy(true);
    setActionError("");
    try {
      setIssuingTest(await fetchTest(summary.id));
    } catch (cause) {
      setActionError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }, []);

  const handleEditTest = useCallback(async (summary: TestSummary) => {
    setBusy(true);
    setActionError("");
    try {
      const test = await fetchTest(summary.id);
      setEditingTest(test);
      setBuildingCategory({ type: test.type, examKind: test.examKind });
      setViewingTest(null);
      setIssuingTest(null);
      setManagerTab("builder");
    } catch (cause) {
      setActionError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }, [setManagerTab]);

  const handleGenerateGiaVariants = async (
    sourceTestId: bigint,
    variantCount: number,
    sectionQuotas: { section: string; questionCount: number }[],
  ) => {
    setBusy(true);
    setActionError("");
    try {
      const variants = await generateGiaVariants({ sourceTestId, variantCount, sectionQuotas });
      setNotice(
        `Сформировано вариантов ГИА: ${variants.length}. Теперь их можно выдавать студентам.`,
      );
      reload();
    } catch (cause) {
      setActionError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  const handleIssue = async (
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
  ) => {
    setBusy(true);
    setActionError("");
    try {
      const issued = await issueTestSession({
        testId: test.id,
        mode,
        targetScope,
        targets,
        durationMinutes,
        questionCount,
        opensAt,
        closesAt,
        showResult,
        recordBook: studentRecordBooks[0] ?? "",
        studentRecordBooks,
        sectionQuotas,
      });
      setIssuingTest(null);
      setSearchParams((current) => issuedSessionParams(current, issued), { replace: true });
      setNotice(
        targetScope === SessionScope.STUDENT
          ? `Сессия тестирования выдана ${studentRecordBooks.length} студент${studentRecordBooks.length === 1 ? "у" : "ам"}.`
          : targetScope === SessionScope.COURSE
            ? "Сессия тестирования выдана всему курсу."
            : `Сессия тестирования выдана ${targets.length} групп${targets.length === 1 ? "е" : "ам"}.`,
      );
      reload();
    } catch (cause) {
      setActionError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateSession = async (
    sessionId: bigint,
    mode: SessionMode,
    targetScope: SessionScope,
    targets: SessionTargetDraft[],
    durationMinutes: number,
    questionCount: number,
    opensAt: Date | null,
    closesAt: Date | null,
    status: SessionStatus,
    showResult: boolean,
    studentRecordBooks: string[],
    sectionQuotas: { section: string; questionCount: number }[],
  ) => {
    setBusy(true);
    setActionError("");
    try {
      await updateTestSession({
        sessionId,
        mode,
        targetScope,
        targets,
        durationMinutes,
        questionCount,
        opensAt,
        closesAt,
        status,
        showResult,
        recordBook: studentRecordBooks[0] ?? "",
        studentRecordBooks,
        sectionQuotas,
      });
      setEditingSession(null);
      setEditingSessionTest(null);
      setNotice("Параметры сессии сохранены.");
      reload();
    } catch (cause) {
      setActionError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  const handleCloseSession = useCallback(
    async (session: TestSession) => {
      if (!window.confirm("Закрыть сессию? Новые попытки начинать будет нельзя.")) return;
      setBusy(true);
      setActionError("");
      try {
        await closeTestSession(session.id);
        setNotice("Сессия закрыта.");
        reload();
      } catch (cause) {
        setActionError(errorMessage(cause));
      } finally {
        setBusy(false);
      }
    },
    [reload],
  );

  const handleArchiveTest = useCallback(
    async (test: TestSummary, archived: boolean) => {
      setBusy(true);
      setActionError("");
      try {
        await archiveTest(test.id, archived);
        if (archived) {
          setManagerTab("archive");
          setEditingTest(null);
          setBuildingCategory(null);
          setViewingTest(null);
          setIssuingTest(null);
        }
        setNotice(
          archived ? "Тест и его сессии перемещены в архив." : "Тест восстановлен из архива.",
        );
        reload();
      } catch (cause) {
        setActionError(errorMessage(cause));
      } finally {
        setBusy(false);
      }
    },
    [reload, setManagerTab],
  );

  const handleArchiveSession = useCallback(
    async (session: TestSession, archived: boolean) => {
      setBusy(true);
      setActionError("");
      try {
        await archiveTestSession(session.id, archived);
        if (archived) {
          setManagerTab("archive");
          setEditingSession(null);
          setEditingSessionTest(null);
        }
        setNotice(archived ? "Сессия перемещена в архив." : "Сессия восстановлена из архива.");
        reload();
      } catch (cause) {
        setActionError(errorMessage(cause));
      } finally {
        setBusy(false);
      }
    },
    [reload, setManagerTab],
  );

  const handleStatistics = useCallback(
    (session: TestSession) => {
      window.open(sessionPath(searchParams, session.id), "_blank", "noopener,noreferrer");
    },
    [searchParams],
  );

  const handleSessionTestAction = useCallback(
    async (session: TestSession, action: "view" | "edit") => {
      setBusy(true);
      setActionError("");
      try {
        const test = await fetchTest(session.testId, action === "view" ? session.id : undefined);
        setIssuingTest(null);
        if (action === "view") {
          setEditingTest(null);
          setBuildingCategory(null);
          setViewingTest(test);
          setManagerTab("sessions");
        } else {
          setEditingTest(test);
          setBuildingCategory({ type: test.type, examKind: test.examKind });
          setViewingTest(null);
          setManagerTab("builder");
        }
      } catch (cause) {
        setActionError(errorMessage(cause));
      } finally {
        setBusy(false);
      }
    },
    [setManagerTab],
  );

  const handleEditSession = useCallback(async (session: TestSession) => {
    setBusy(true);
    setActionError("");
    try {
      const test = await fetchTest(session.testId, session.id);
      setEditingSession(session);
      setEditingSessionTest(test);
      setIssuingTest(null);
      setEditingTest(null);
      setViewingTest(null);
      setManagerTab("sessions");
    } catch (cause) {
      setActionError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }, [setManagerTab]);

  const handleCatalogView = useCallback(
    (test: TestSummary) => {
      void handleViewTest(test);
    },
    [handleViewTest],
  );
  const handleCatalogIssue = useCallback(
    (test: TestSummary) => {
      void handlePrepareIssue(test);
    },
    [handlePrepareIssue],
  );
  const handleCatalogEdit = useCallback(
    (test: TestSummary) => {
      void handleEditTest(test);
    },
    [handleEditTest],
  );
  const handleCatalogArchive = useCallback(
    (test: TestSummary) => {
      void handleArchiveTest(test, true);
    },
    [handleArchiveTest],
  );
  const handleSessionViewTest = useCallback(
    (session: TestSession) => {
      void handleSessionTestAction(session, "view");
    },
    [handleSessionTestAction],
  );
  const handleSessionEditTest = useCallback(
    (session: TestSession) => {
      void handleSessionTestAction(session, "edit");
    },
    [handleSessionTestAction],
  );
  const handleSessionArchive = useCallback(
    (session: TestSession) => {
      void handleArchiveSession(session, true);
    },
    [handleArchiveSession],
  );
  const handleSessionRestore = useCallback(
    (session: TestSession) => {
      void handleArchiveSession(session, false);
    },
    [handleArchiveSession],
  );
  const handleTestRestore = useCallback(
    (test: TestSummary) => {
      void handleArchiveTest(test, false);
    },
    [handleArchiveTest],
  );
  const handleTestDetailsBack = useCallback(() => setViewingTest(null), []);
  const handleTestDetailsEdit = useCallback(() => {
    if (!viewingTest) return;
    setEditingTest(viewingTest);
    setBuildingCategory({ type: viewingTest.type, examKind: viewingTest.examKind });
    setViewingTest(null);
    setManagerTab("builder");
  }, [viewingTest, setManagerTab]);

  const handleStartAttempt = async (sessionId: bigint) => {
    const session = studentSessions.find((item) => item.session?.id === sessionId)?.session;
    if (!session || busy) return;
    setBusy(true);
    setActionError("");
    setLastResult(null);
    setLastResultGrade("");
    try {
      setActive({ attempt: await startAttempt(sessionId, true), session });
    } catch (cause) {
      setActionError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitAttempt = async (
    attempt: Attempt,
    answers: { questionId: bigint; optionId: bigint }[],
    autoSubmitted: boolean,
  ) => {
    setBusy(true);
    setActionError("");
    try {
      const resultSession = activeAttemptSession;
      const result = await submitAttempt({ attemptId: attempt.id, answers, autoSubmitted });
      const showExamResult =
        resultSession?.type === TestType.EXAM &&
        resultSession.showResult &&
        resultSession.resultsApproved;
      if (showExamResult) {
        setLastResult(result);
        setLastResultGrade(resultSession ? gradeTitle(result.scorePercent, resultSession) : "");
      } else {
        setLastResult(null);
        setLastResultGrade("");
      }
      setActive(null);
      setNotice(
        resultSession?.type === TestType.CURRENT || !resultSession?.showResult
          ? "Тестирование завершено."
          : showExamResult
            ? "Тест завершён. Результат опубликован в личном кабинете."
            : "Тест завершён. Результат появится в личном кабинете после подтверждения отделом тестирования.",
      );
      reload();
    } catch (cause) {
      if (isAttemptExpired(cause)) {
        setActive(null);
        setNotice("Время вышло. Попытка завершена.");
        reload();
      } else {
        throw cause;
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <CommonWrapper>
      <CommonWrapperTitle
        title={
          analysisSessionId
            ? "Анализ сессии"
            : isStudent
              ? catalogCategory === "current"
                ? testingText("current")
                : catalogCategory === "gia"
                  ? testingText("gia")
                  : catalogCategory === "exam"
                    ? testingText("exams")
                    : testingText("testing")
              : catalogCategory === "gia"
                ? "ГИА"
                : catalogCategory === "exam"
                  ? "Экзаменационные тесты"
                  : "Тестирование"
        }
        description={
          analysisSessionId
            ? "Студенты, статусы и результаты прохождения."
            : isStudent
              ? testingText("studentTestingDescription")
              : catalogCategory === "gia"
                ? "Формирование вариантов ГИА, выдача сессий и результаты."
                : catalogCategory === "exam"
                  ? "Банк, выдача сессий и результаты экзаменационных тестов."
                  : "Банк тестов, назначенные сессии и результаты."
        }
        actions={
          <Button
            aria-label="Обновить"
            disabled={busy || Boolean(activeAttempt)}
            variant="outline"
            size="icon"
            onClick={() =>
              analysisSessionId ? setAnalysisReloadKey((value) => value + 1) : void reload()
            }
          >
            <RefreshCw aria-hidden="true" className="size-4" />
          </Button>
        }
      />

      {notice && (
        <Notice tone="success" onClose={() => setNotice("")}>
          {notice}
        </Notice>
      )}
      {actionError && (
        <Notice tone="error" onClose={() => setActionError("")}>
          {actionError}
        </Notice>
      )}

      {activeAttempt ? (
        <AttemptRunner
          key={activeAttempt.id.toString()}
          attempt={activeAttempt}
          title={activeAttemptSession?.testTitle ?? "Тестирование"}
          singleAnswer={testRequiresSingleAnswer(
            activeAttemptSession?.type,
            activeAttemptSession?.examKind,
          )}
          autoSubmitOnLeave={activeAttemptSession?.type === TestType.CURRENT}
          busy={busy}
          onSaveAnswer={(questionId, optionIds) =>
            saveAttemptAnswer({ attemptId: activeAttempt.id, questionId, optionIds })
          }
          onSubmit={handleSubmitAttempt}
        />
      ) : (
        <>
          {canManage && !analysisSessionId && (
            <div
              aria-label="Раздел тестирования"
              className="flex w-fit flex-wrap gap-1 rounded-xl border border-border bg-card p-1"
              role="tablist"
            >
              {canManageBank && (
                <TabButton
                  active={managerTab === "bank" || managerTab === "builder"}
                  onClick={() => {
                    setManagerTab("bank");
                    setViewingTest(null);
                    setIssuingTest(null);
                    setEditingSession(null);
                    setEditingSessionTest(null);
                  }}
                >
                  Банк тестов
                </TabButton>
              )}
              {canManageExam && (
                <TabButton
                  active={managerTab === "gia"}
                  onClick={() => {
                    setManagerTab("gia");
                    setEditingTest(null);
                    setBuildingCategory(null);
                    setViewingTest(null);
                    setIssuingTest(null);
                    setEditingSession(null);
                    setEditingSessionTest(null);
                  }}
                >
                  Формирование ГИА
                </TabButton>
              )}
              <TabButton
                active={managerTab === "sessions"}
                onClick={() => {
                  setManagerTab("sessions");
                  setEditingTest(null);
                  setBuildingCategory(null);
                  setViewingTest(null);
                  setIssuingTest(null);
                }}
              >
                Сессии и результаты
              </TabButton>
              {canManageBank && (
                <TabButton
                  active={managerTab === "archive"}
                  onClick={() => {
                    setManagerTab("archive");
                    setEditingTest(null);
                    setBuildingCategory(null);
                    setViewingTest(null);
                    setIssuingTest(null);
                    setEditingSession(null);
                    setEditingSessionTest(null);
                  }}
                >
                  Архив
                </TabButton>
              )}
            </div>
          )}

          {error ? (
            <Card className="border border-red-200 dark:border-red-800 p-5">
              <p className="m-0 text-sm text-red-700 dark:text-red-300">{error}</p>
              <Button className="mt-3" variant="outline" size="sm" onClick={() => void reload()}>
                Повторить
              </Button>
            </Card>
          ) : loading && !analysisSessionId ? (
            <Card className="p-6">
              <p className="m-0 text-sm text-muted-foreground">Загружаю тесты…</p>
            </Card>
          ) : canManage ? (
            analysisSessionId ? (
              <SessionAnalysisPage
                key={`${analysisSessionId}:${analysisReloadKey}`}
                sessionId={analysisSessionId}
                onBack={() => navigate(sessionPath(searchParams))}
              />
            ) : managerTab === "builder" ? (
              <TestBuilder
                key={editingTest?.id.toString() ?? "new-test"}
                category={buildingCategory ?? defaultBuilderCategory}
                initialTest={editingTest ?? undefined}
                busy={busy}
                onCancel={() => {
                  setEditingTest(null);
                  setBuildingCategory(null);
                  setManagerTab("bank");
                }}
                onCreate={handleSave}
              />
            ) : managerTab === "archive" ? (
              <ArchiveManager
                tests={archivedTests}
                sessions={archivedSessions}
                busy={busy}
                onRestoreTest={handleTestRestore}
                onRestoreSession={handleSessionRestore}
              />
            ) : managerTab === "gia" ? (
              <GiaVariantsPage
                tests={activeTests}
                busy={busy}
                view={giaView}
                onViewChange={setGiaView}
                issuingTest={issuingTest}
                onCancelIssue={() => setIssuingTest(null)}
                onIssueSession={handleIssue}
                onGenerate={handleGenerateGiaVariants}
                onCreate={() => beginCreate({ type: TestType.EXAM, examKind: ExamKind.GIA })}
                onIssue={handleCatalogIssue}
                onView={handleCatalogView}
                onEdit={handleCatalogEdit}
                onArchive={handleCatalogArchive}
              />
            ) : managerTab === "bank" ? (
              issuingTest ? (
                <SessionIssueForm
                  key={issuingTest.id.toString()}
                  test={issuingTest}
                  busy={busy}
                  onCancel={() => setIssuingTest(null)}
                  onIssue={handleIssue}
                />
              ) : viewingTest ? (
                <MemoTestDetails
                  test={viewingTest}
                  onBack={handleTestDetailsBack}
                  onEdit={handleTestDetailsEdit}
                />
              ) : (
                <MemoTestCatalog
                  key={catalogCategory}
                  tests={activeTests}
                  category={catalogCategory}
                  canManageCurrent={canManageCurrent}
                  canManageExam={canManageExam}
                  onCreate={beginCreate}
                  onIssue={handleCatalogIssue}
                  onView={handleCatalogView}
                  onEdit={handleCatalogEdit}
                  onArchive={handleCatalogArchive}
                />
              )
            ) : viewingTest ? (
              <MemoTestDetails test={viewingTest} onBack={handleTestDetailsBack} />
            ) : editingSession && editingSessionTest ? (
              <SessionIssueForm
                key={`edit-session-${editingSession.id}`}
                test={editingSessionTest}
                initialSession={editingSession}
                busy={busy}
                onCancel={() => {
                  setEditingSession(null);
                  setEditingSessionTest(null);
                }}
                onIssue={handleIssue}
                onUpdate={handleUpdateSession}
              />
            ) : (
              <MemoManagerSessions
                category={catalogCategory}
                sessions={activeSessions}
                busy={busy}
                canManageCurrent={canManageCurrent}
                canManageExam={canManageExam}
                canApproveResults={canApproveResults}
                onClose={handleCloseSession}
                onStatistics={handleStatistics}
                onEditSession={handleEditSession}
                onViewTest={handleSessionViewTest}
                onEditTest={handleSessionEditTest}
                onArchive={handleSessionArchive}
              />
            )
          ) : (
            <StudentSessions
              category={catalogCategory}
              sessions={studentSessions.filter((item) => item.session && inCategory(item.session, catalogCategory))}
              busy={busy}
              result={lastResult}
              gradeLabel={lastResultGrade}
              onStart={handleStartAttempt}
            />
          )}
        </>
      )}
    </CommonWrapper>
  );
}
