import { CommonAccessPanel, CommonWrapperPage, useCommonAccess } from "@/shared/components/wrapper";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { BookOpen, RefreshCw } from "lucide-react";
import { SessionMode, SessionScope, SessionStatus, TestType, archiveTest, archiveTestSession, closeTestSession, createTest, fetchTest, saveTestStructure, issueTestSession, listPublicExamSessions, listStudentSessions, listTestSessions, listTests, saveAttemptAnswer, savePublicExamAttemptAnswer, startAttempt, startPublicExamAttempt, submitAttempt, submitPublicExamAttempt, updateTest, updateTestSession } from "@/widgets/test";
import type { Attempt, AttemptResult, PublicStudentProfile, StudentSession, Test, TestSession, TestSummary } from "@/widgets/test";
import { useUserProvider } from "@/widgets/session";
import { UserPermission, UserRole } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { educationCourseTitle } from "@/widgets/education/education.catalog";
import { Link, useNavigate, useSearchParams } from "react-router";
import { Button } from "@/shared/ui/button";
import { Card } from "@/shared/ui/card";
import { ROUTER } from "@/shared/config/path";
import { useTestingLanguage } from "@/widgets/test/testing-i18n";
import { TestStructureDialog, MemoTestCatalog, ArchiveManager, MemoTestDetails, TestBuilder, SessionIssueForm, MemoManagerSessions, SessionAnalysisPage, StudentSessions, AttemptRunner, Notice, inputClass, TabButton } from "@/widgets/test";
import type { TestDraft, TestCategory, CatalogCategory, ManagerTab, SessionTargetDraft } from "@/widgets/test";
import { isExamTestType, errorMessage, isAttemptExpired, isAttemptTimeRemaining, gradeTitle, categoryPath, testRequiresSingleAnswer } from "@/widgets/test";

type TestingPageProps = { initialCategory?: CatalogCategory; analysisSessionId?: bigint };

export function TestingPage(props: TestingPageProps = {}) {
  const user = useUserProvider((state) => state.user);
  return (
    <CommonAccessPanel
      canRead={Boolean(user)}
      canCreate={false}
      roles={user?.roles ?? []}
      permissions={user?.roles.includes(UserRole.ADMIN)
        ? [UserPermission.TEST_MANAGE, UserPermission.TEST_RESULTS_APPROVE]
        : user?.permission?.permissions ?? []}
      noAccessMessage={<Card className="p-4 text-sm text-slate-600">Нет доступа к разделу тестирования.</Card>}
      readContent={<TestingContent {...props} />}
    />
  );
}

function TestingContent({ initialCategory, analysisSessionId }: TestingPageProps) {
  const { hasRole, hasPermission } = useCommonAccess();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { t: testingText, tr } = useTestingLanguage();
  const categoryParam = searchParams.get("category");
  const catalogCategory: CatalogCategory = initialCategory ?? (categoryParam === "current" || categoryParam === "exam" || categoryParam === "gia" ? categoryParam : "all");
  const canManageCurrent = hasPermission(UserPermission.TEST_MANAGE) || hasPermission(UserPermission.TEST_CURRENT_MANAGE);
  const canManageExam = hasPermission(UserPermission.TEST_MANAGE) || hasPermission(UserPermission.TEST_EXAM_MANAGE);
  const canManageBank = canManageCurrent || canManageExam;
  const canApproveResults = hasPermission(UserPermission.TEST_RESULTS_APPROVE);
  const canManage = canManageBank || canApproveResults;
  const [tests, setTests] = useState<TestSummary[]>([]);
  const [sessions, setSessions] = useState<TestSession[]>([]);
  const [studentSessions, setStudentSessions] = useState<StudentSession[]>([]);
  const visibleStudentSessions = useMemo(() => studentSessions.filter((item) => {
    const session = item.session;
    if (!session || session.type === TestType.PRE_EXAM) return false;
    if (catalogCategory === "current") return session.type === TestType.CURRENT;
    if (catalogCategory === "gia") return session.type === TestType.GIA;
    if (catalogCategory === "exam") return session.type === TestType.EXAM;
    return session.type !== TestType.GIA;
  }), [catalogCategory, studentSessions]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const defaultBuilderCategory: TestCategory = canManageCurrent && (!canManageExam || catalogCategory !== "exam")
    ? { type: TestType.CURRENT }
    : { type: TestType.GIA };
  const [managerTab, setManagerTab] = useState<ManagerTab>(analysisSessionId ? "sessions" : "bank");
  const [generationSource, setGenerationSource] = useState<TestSummary | null>(null);
  useEffect(() => {
    if (!analysisSessionId && canManageBank && catalogCategory === "gia") setManagerTab(canManageExam ? "bank" : "sessions");
  }, [analysisSessionId, canManageBank, canManageExam, catalogCategory]);
  const [buildingCategory, setBuildingCategory] = useState<TestCategory | null>(null);
  const [editingTest, setEditingTest] = useState<Test | null>(null);
  const [viewingTest, setViewingTest] = useState<Test | null>(null);
  const [issuingTest, setIssuingTest] = useState<Test | null>(null);
  const [editingSession, setEditingSession] = useState<TestSession | null>(null);
  const [editingSessionTest, setEditingSessionTest] = useState<Test | null>(null);
  const [activeAttempt, setActiveAttempt] = useState<Attempt | null>(null);
  const [lastResult, setLastResult] = useState<AttemptResult | null>(null);
  const [lastResultGrade, setLastResultGrade] = useState("");
  const [analysisReloadKey, setAnalysisReloadKey] = useState(0);
  const activeTests = useMemo(() => tests.filter((test) => !test.archived), [tests]);
  const archivedTests = useMemo(() => tests.filter((test) => test.archived), [tests]);
  const activeSessions = useMemo(() => sessions.filter((session) => !session.archived), [sessions]);
  const archivedSessions = useMemo(() => sessions.filter((session) => session.archived), [sessions]);

  const reload = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      if (canManage) {
        const [catalog, issued] = await Promise.all([canManageBank ? listTests() : Promise.resolve([]), listTestSessions()]);
        setTests(catalog);
        setSessions(issued);
      } else {
        const assigned = await listStudentSessions();
        setStudentSessions(assigned);
      }
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setLoading(false);
    }
  }, [canManage, canManageBank]);

  useEffect(() => { void reload(); }, [reload]);

  useEffect(() => {
    if (!analysisSessionId && canApproveResults && !canManageBank) setManagerTab("sessions");
  }, [analysisSessionId, canApproveResults, canManageBank]);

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
      await reload();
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
  }, []);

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
  }, []);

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
      setBuildingCategory({ type: test.type });
      setViewingTest(null);
      setIssuingTest(null);
      setManagerTab("builder");
    } catch (cause) {
      setActionError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }, []);

  const handleSaveTestStructure = async (testId: bigint, sectionQuotas: { section: string; questionCount: number }[]) => {
    setBusy(true);
    setActionError("");
    try {
      await saveTestStructure(testId, sectionQuotas);
      setGenerationSource(null);
      setNotice("Структура теста сохранена.");
      await reload();
    } catch (cause) {
      setActionError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  const handleIssue = async (test: Test | TestSummary, mode: SessionMode, targetScope: SessionScope, targets: SessionTargetDraft[], durationMinutes: number, questionCount: number, opensAt: Date | null, closesAt: Date | null, showResult: boolean, studentRecordBooks: string[], sectionQuotas: { section: string; questionCount: number }[], randomPerStudent = false) => {
    setBusy(true);
    setActionError("");
    try {
      await issueTestSession({ testId: test.id, mode, targetScope, targets, durationMinutes, questionCount, opensAt, closesAt, showResult, recordBook: studentRecordBooks[0] ?? "", studentRecordBooks, sectionQuotas, randomPerStudent });
      setIssuingTest(null);
      setManagerTab("sessions");
      setNotice(targetScope === SessionScope.STUDENT ? `Сессия тестирования выдана ${studentRecordBooks.length} студент${studentRecordBooks.length === 1 ? "у" : "ам"}.` : targetScope === SessionScope.COURSE ? "Сессия тестирования выдана всему курсу." : `Сессия тестирования выдана ${targets.length} групп${targets.length === 1 ? "е" : "ам"}.`);
      await reload();
    } catch (cause) {
      setActionError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateSession = async (sessionId: bigint, mode: SessionMode, targetScope: SessionScope, targets: SessionTargetDraft[], durationMinutes: number, questionCount: number, opensAt: Date | null, closesAt: Date | null, status: SessionStatus, showResult: boolean, studentRecordBooks: string[], sectionQuotas: { section: string; questionCount: number }[]) => {
    setBusy(true);
    setActionError("");
    try {
      await updateTestSession({ sessionId, mode, targetScope, targets, durationMinutes, questionCount, opensAt, closesAt, status, showResult, recordBook: studentRecordBooks[0] ?? "", studentRecordBooks, sectionQuotas });
      setEditingSession(null);
      setEditingSessionTest(null);
      setNotice("Параметры сессии сохранены.");
      await reload();
    } catch (cause) {
      setActionError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  const handleCloseSession = useCallback(async (session: TestSession) => {
    if (!window.confirm(tr("Закрыть сессию? Новые попытки начинать будет нельзя."))) return;
    setBusy(true);
    setActionError("");
    try {
      await closeTestSession(session.id);
      setNotice("Сессия закрыта.");
      await reload();
    } catch (cause) {
      setActionError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }, [reload, tr]);

  const handleArchiveTest = useCallback(async (test: TestSummary, archived: boolean) => {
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
      setNotice(archived ? "Тест и его сессии перемещены в архив." : "Тест восстановлен из архива.");
      await reload();
    } catch (cause) {
      setActionError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }, [reload]);

  const handleArchiveSession = useCallback(async (session: TestSession, archived: boolean) => {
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
      await reload();
    } catch (cause) {
      setActionError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }, [reload]);

  const handleStatistics = useCallback((session: TestSession) => {
    const path = ROUTER.TEST_SESSION_ANALYSIS.replace(":sessionId", session.id.toString());
    window.open(`${path}?category=${catalogCategory}`, "_blank", "noopener,noreferrer");
  }, [catalogCategory]);

  const handleSessionTestAction = useCallback(async (session: TestSession, action: "view" | "edit") => {
    setBusy(true);
    setActionError("");
    try {
      const test = await fetchTest(session.testId);
      setIssuingTest(null);
      if (action === "view") {
        setEditingTest(null);
        setBuildingCategory(null);
        setViewingTest(test);
        setManagerTab("bank");
      } else {
        setEditingTest(test);
        setBuildingCategory({ type: test.type });
        setViewingTest(null);
        setManagerTab("builder");
      }
    } catch (cause) {
      setActionError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }, []);

  const handleEditSession = useCallback(async (session: TestSession) => {
    setBusy(true);
    setActionError("");
    try {
      const test = await fetchTest(session.testId);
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
  }, []);

  const handleCatalogView = useCallback((test: TestSummary) => { void handleViewTest(test); }, [handleViewTest]);
  const handleCatalogIssue = useCallback((test: TestSummary) => { void handlePrepareIssue(test); }, [handlePrepareIssue]);
  const handleCatalogEdit = useCallback((test: TestSummary) => { void handleEditTest(test); }, [handleEditTest]);
  const handleCatalogArchive = useCallback((test: TestSummary) => { void handleArchiveTest(test, true); }, [handleArchiveTest]);
  const handleSessionViewTest = useCallback((session: TestSession) => { void handleSessionTestAction(session, "view"); }, [handleSessionTestAction]);
  const handleSessionEditTest = useCallback((session: TestSession) => { void handleSessionTestAction(session, "edit"); }, [handleSessionTestAction]);
  const handleSessionArchive = useCallback((session: TestSession) => { void handleArchiveSession(session, true); }, [handleArchiveSession]);
  const handleSessionRestore = useCallback((session: TestSession) => { void handleArchiveSession(session, false); }, [handleArchiveSession]);
  const handleTestRestore = useCallback((test: TestSummary) => { void handleArchiveTest(test, false); }, [handleArchiveTest]);
  const handleTestDetailsBack = useCallback(() => setViewingTest(null), []);
  const handleTestDetailsEdit = useCallback(() => {
    if (!viewingTest) return;
    setEditingTest(viewingTest);
    setBuildingCategory({ type: viewingTest.type });
    setViewingTest(null);
    setManagerTab("builder");
  }, [viewingTest]);

  const handleStartAttempt = async (sessionId: bigint) => {
    setBusy(true);
    setActionError("");
    setLastResult(null);
    setLastResultGrade("");
    try {
      setActiveAttempt(await startAttempt(sessionId, true));
    } catch (cause) {
      setActionError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitAttempt = async (attempt: Attempt, answers: { questionId: bigint; optionId: bigint }[], autoSubmitted: boolean, screenshotDetected = false) => {
    setBusy(true);
    setActionError("");
    try {
      const resultSession = visibleStudentSessions.find((item) => item.session?.id === attempt.sessionId)?.session;
      const result = await submitAttempt({ attemptId: attempt.id, answers, autoSubmitted, screenshotDetected });
      const showExamResult = isExamTestType(resultSession?.type) && resultSession.showResult && resultSession.resultsApproved;
      if (showExamResult) {
        setLastResult(result);
        setLastResultGrade(resultSession ? gradeTitle(result.scorePercent, resultSession) : "");
      } else {
        setLastResult(null);
        setLastResultGrade("");
      }
      setActiveAttempt(null);
      setNotice(resultSession?.type === TestType.CURRENT ? "Тестирование завершено." : showExamResult ? "Тест завершён. Результат опубликован в личном кабинете." : "Тест завершён. Результат появится в личном кабинете после подтверждения отделом тестирования.");
      await reload();
      return true;
    } catch (cause) {
      if (isAttemptExpired(cause)) {
        setActiveAttempt(null);
        setNotice("Время вышло. Попытка завершена.");
        await reload();
      } else if (isAttemptTimeRemaining(cause) && autoSubmitted && !screenshotDetected) {
        window.setTimeout(() => void handleSubmitAttempt(attempt, answers, true), 1000);
      } else {
        setActionError(errorMessage(cause));
      }
      return false;
    } finally {
      setBusy(false);
    }
  };

  const activeAttemptSession = activeAttempt ? visibleStudentSessions.find((item) => item.session?.id === activeAttempt.sessionId)?.session : undefined;

  return (
    <CommonWrapperPage
      title={analysisSessionId ? tr("Анализ сессии") : hasRole(UserRole.STUDENT) && !canManage ? catalogCategory === "current" ? testingText("current") : catalogCategory === "gia" ? testingText("gia") : catalogCategory === "exam" ? testingText("exams") : testingText("testing") : catalogCategory === "gia" ? tr("ГИА") : catalogCategory === "exam" ? tr("Экзаменационные тесты") : tr("Тестирование")}
      description={analysisSessionId ? tr("Студенты, статусы и результаты прохождения.") : hasRole(UserRole.STUDENT) && !canManage ? testingText("studentTestingDescription") : catalogCategory === "gia" ? undefined : catalogCategory === "exam" ? tr("Банк, выдача сессий и результаты экзаменационных тестов.") : tr("Банк тестов, назначенные сессии и результаты.")}
      actions={<>
            {!activeAttempt && <Button asChild variant="outline" className="gap-2"><Link to={`${ROUTER.DOCUMENTS}?doc=testing-guide`}><BookOpen aria-hidden="true" className="size-4" />{testingText("guide")}</Link></Button>}
            <Button aria-label={tr("Обновить")} variant="outline" size="icon" onClick={() => analysisSessionId ? setAnalysisReloadKey((value) => value + 1) : void reload()}><RefreshCw aria-hidden="true" className="size-4" /></Button>
      </>}
    >
      <>
        {generationSource && <TestStructureDialog source={generationSource} busy={busy} error={actionError} onClose={() => { setGenerationSource(null); setActionError(""); }} onSave={handleSaveTestStructure} />}
        {notice && <Notice tone="success" onClose={() => setNotice("")}>{notice}</Notice>}
        {actionError && <Notice tone="error" onClose={() => setActionError("")}>{actionError}</Notice>}

        {activeAttempt ? (
          <AttemptRunner key={activeAttempt.id.toString()} attempt={activeAttempt} title={activeAttemptSession?.testTitle ?? testingText("testing")} singleAnswer={testRequiresSingleAnswer(activeAttemptSession?.type)} autoSubmitOnLeave={activeAttemptSession?.type === TestType.CURRENT} busy={busy} onSaveAnswer={(questionId, optionIds) => saveAttemptAnswer({ attemptId: activeAttempt.id, questionId, optionIds })} onSubmit={handleSubmitAttempt} />
        ) : (
          <>
            {canManage && !analysisSessionId && <div aria-label={tr("Раздел тестирования")} className="flex w-fit flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1" role="tablist">
              {canManageBank && <TabButton active={managerTab === "bank" || managerTab === "builder"} onClick={() => { setManagerTab("bank"); setViewingTest(null); setIssuingTest(null); setEditingSession(null); setEditingSessionTest(null); }}>{tr("Банк тестов")}</TabButton>}
              <TabButton active={managerTab === "sessions"} onClick={() => { setManagerTab("sessions"); setEditingTest(null); setBuildingCategory(null); setViewingTest(null); setIssuingTest(null); }}>{tr("Сессии и результаты")}</TabButton>
              {canManageBank && <TabButton active={managerTab === "archive"} onClick={() => { setManagerTab("archive"); setEditingTest(null); setBuildingCategory(null); setViewingTest(null); setIssuingTest(null); setEditingSession(null); setEditingSessionTest(null); }}>{tr("Архив")}</TabButton>}
            </div>}


            {error ? (
              <Card className="border border-red-200 p-5"><p className="m-0 text-sm text-red-700">{tr(error)}</p><Button className="mt-3" variant="outline" size="sm" onClick={() => void reload()}>{tr("Повторить")}</Button></Card>
            ) : loading ? (
              <Card className="p-6"><p className="m-0 text-sm text-slate-500">{tr("Загружаю тесты…")}</p></Card>
            ) : canManage ? (
              analysisSessionId ? (
                <SessionAnalysisPage key={`${analysisSessionId}:${analysisReloadKey}`} sessionId={analysisSessionId} onBack={() => navigate(categoryPath(catalogCategory))} />
              ) : managerTab === "builder" ? (
                <TestBuilder key={editingTest?.id.toString() ?? "new-test"} category={buildingCategory ?? defaultBuilderCategory} initialTest={editingTest ?? undefined} busy={busy} onCancel={() => { setEditingTest(null); setBuildingCategory(null); setManagerTab("bank"); }} onCreate={handleSave} />
              ) : managerTab === "archive" ? (
                <ArchiveManager tests={archivedTests} sessions={archivedSessions} busy={busy} onRestoreTest={handleTestRestore} onRestoreSession={handleSessionRestore} />
              ) : managerTab === "bank" ? (
                issuingTest ? <SessionIssueForm key={issuingTest.id.toString()} test={issuingTest} busy={busy} onCancel={() => setIssuingTest(null)} onIssue={handleIssue} />
                  : viewingTest ? <MemoTestDetails test={viewingTest} onBack={handleTestDetailsBack} onEdit={handleTestDetailsEdit} />
                  : <MemoTestCatalog tests={activeTests} onConfigureStructure={(test) => { setActionError(""); setGenerationSource(test); }} category={catalogCategory} onCreate={beginCreate} onIssue={handleCatalogIssue} onView={handleCatalogView} onEdit={handleCatalogEdit} onArchive={handleCatalogArchive} />
              ) : (
                editingSession && editingSessionTest
                  ? <SessionIssueForm key={`edit-session-${editingSession.id}`} test={editingSessionTest} initialSession={editingSession} busy={busy} onCancel={() => { setEditingSession(null); setEditingSessionTest(null); }} onIssue={handleIssue} onUpdate={handleUpdateSession} />
                  : <MemoManagerSessions category={catalogCategory} sessions={activeSessions} busy={busy} onClose={handleCloseSession} onStatistics={handleStatistics} onEditSession={handleEditSession} onViewTest={handleSessionViewTest} onEditTest={handleSessionEditTest} onArchive={handleSessionArchive} />
              )
            ) : (
              <StudentSessions category={catalogCategory} sessions={visibleStudentSessions} historySessions={studentSessions} busy={busy} result={lastResult} gradeLabel={lastResultGrade} onStart={handleStartAttempt} />
            )}
          </>
        )}
      </>
    </CommonWrapperPage>
  );
}

export function PublicExamTestPage() {
  const { t } = useTestingLanguage();
  const [searchParams] = useSearchParams();
  const studentCategory: CatalogCategory = searchParams.get("category") === "gia" ? "gia" : searchParams.get("category") === "exam" ? "exam" : "all";
  const filterPublicSessions = (items: StudentSession[]) => items.filter((item) => {
    const session = item.session;
    return (session?.type === TestType.GIA && studentCategory !== "exam") || (session?.type === TestType.EXAM && studentCategory !== "gia");
  });
  const [recordBook, setRecordBook] = useState("");
  const [sessions, setSessions] = useState<StudentSession[]>([]);
  const [studentProfile, setStudentProfile] = useState<PublicStudentProfile>();
  const [searched, setSearched] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [activeAttempt, setActiveAttempt] = useState<Attempt | null>(null);
  const [lastResult, setLastResult] = useState<AttemptResult | null>(null);
  const [lastResultGrade, setLastResultGrade] = useState("");

  const search = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!/^\d{7}$/.test(recordBook)) return;
    setLoading(true);
    setError("");
    setLastResult(null);
    setActiveAttempt(null);
    setStudentProfile(undefined);
    try {
      const result = await listPublicExamSessions(recordBook);
      setSessions(filterPublicSessions(result.sessions));
      setStudentProfile(result.student);
      setSearched(true);
    } catch (cause) {
      setSearched(false);
      setError(publicExamError(cause));
    } finally {
      setLoading(false);
    }
  };

  const beginAttempt = async (sessionId: bigint) => {
    setBusy(true);
    setError("");
    try {
      setActiveAttempt(await startPublicExamAttempt(recordBook, sessionId, true));
    } catch (cause) {
      setError(publicExamError(cause));
    } finally {
      setBusy(false);
    }
  };

  const finishAttempt = async (attempt: Attempt, answers: { questionId: bigint; optionId: bigint }[], autoSubmitted: boolean, screenshotDetected = false) => {
    setBusy(true);
    setError("");
    try {
      const resultSession = sessions.find((item) => item.session?.id === attempt.sessionId)?.session;
      const result = await submitPublicExamAttempt({ recordBook, attemptId: attempt.id, answers, autoSubmitted, screenshotDetected });
      if (isExamTestType(resultSession?.type) && resultSession.showResult && resultSession.resultsApproved) {
        setLastResult(result);
        setLastResultGrade(resultSession ? gradeTitle(result.scorePercent, resultSession) : "");
      } else {
        setLastResult(null);
        setLastResultGrade("");
      }
      setActiveAttempt(null);
      const refreshed = await listPublicExamSessions(recordBook);
      setSessions(filterPublicSessions(refreshed.sessions));
      setStudentProfile(refreshed.student);
      return true;
    } catch (cause) {
      if (isAttemptExpired(cause)) {
        setActiveAttempt(null);
        setError("Время вышло. Попытка завершена.");
        try {
          const refreshed = await listPublicExamSessions(recordBook);
          setSessions(filterPublicSessions(refreshed.sessions));
          setStudentProfile(refreshed.student);
        } catch {
          // Keep the expired attempt closed even if refreshing the public list fails.
        }
      } else if (isAttemptTimeRemaining(cause) && autoSubmitted && !screenshotDetected) {
        window.setTimeout(() => void finishAttempt(attempt, answers, true), 1000);
      } else {
        setError(publicExamError(cause));
      }
      return false;
    } finally {
      setBusy(false);
    }
  };

  const activeAttemptSession = activeAttempt ? sessions.find((item) => item.session?.id === activeAttempt.sessionId)?.session : undefined;

  return <CommonWrapperPage title={t("testing")} actions={!activeAttempt && <Button asChild variant="outline" className="gap-2"><Link to={`${ROUTER.DOCUMENTS}?doc=testing-guide`}><BookOpen aria-hidden="true" className="size-4" />{t("guide")}</Link></Button>}>
    {error && <Notice tone="error" onClose={() => setError("")}>{error}</Notice>}
    {activeAttempt ? <><PublicStudentIdentity student={studentProfile} /><AttemptRunner key={activeAttempt.id.toString()} attempt={activeAttempt} title={activeAttemptSession?.testTitle ?? t("testing")} singleAnswer={testRequiresSingleAnswer(activeAttemptSession?.type)} busy={busy} onSaveAnswer={(questionId, optionIds) => savePublicExamAttemptAnswer({ recordBook, attemptId: activeAttempt.id, questionId, optionIds })} onSubmit={finishAttempt} /></> : <>
      <Card className="max-w-3xl gap-4 p-4 sm:p-5">
        <form className="flex flex-col gap-3 sm:flex-row sm:items-end" onSubmit={search}>
          <label className="min-w-0 flex-1 space-y-1.5 text-sm font-medium text-slate-700">
            {t("recordBook")}
            <input autoComplete="off" className={inputClass} inputMode="numeric" maxLength={7} onChange={(event) => { setRecordBook(event.target.value.replace(/\D/g, "").slice(0, 7)); setSearched(false); setSessions([]); setStudentProfile(undefined); setLastResult(null); }} pattern="[0-9]{7}" placeholder={t("sevenDigits")} required value={recordBook} />
          </label>
          <Button className="shrink-0 bg-blue-700 text-white hover:bg-blue-800" disabled={loading || recordBook.length !== 7} type="submit">{loading ? t("searching") : t("findTests")}</Button>
        </form>
      </Card>
      {searched && studentProfile && <PublicStudentIdentity student={studentProfile} />}
      {searched && <StudentSessions category={studentCategory} sessions={sessions} busy={busy} result={lastResult} gradeLabel={lastResultGrade} onStart={(sessionId) => void beginAttempt(sessionId)} />}
    </>}
  </CommonWrapperPage>;
}

function publicExamError(cause: unknown) {
  const message = errorMessage(cause);
  if (message.includes("active student profile is required")) return "Не найден активный студенческий профиль с таким номером зачётной книжки.";
  if (message.includes("record book number must contain")) return "Введите номер зачётной книжки из 7 цифр.";
  return message;
}

function PublicStudentIdentity({ student }: { student?: PublicStudentProfile }) {
  const { t, tr } = useTestingLanguage();
  if (!student) return null;
  const details = [
    t("recordBook") + " " + student.recordBook,
    student.groupCode ? t("groupName") + " " + student.groupCode : "",
    tr(student.faculty || ""),
    tr(educationCourseTitle(student.course)),
    tr(student.educationForm || ""),
    student.admissionYear ? student.admissionYear : "",
  ].filter(Boolean).join(" · ");
  return <Card className="mt-3 max-w-3xl gap-1 border-emerald-200 bg-emerald-50 p-4 shadow-none">
    <p className="m-0 text-xs font-medium uppercase tracking-wide text-emerald-700">{t("student")}</p>
    <h2 className="m-0 text-base font-semibold text-emerald-950">{student.fullName}</h2>
    <p className="m-0 break-words text-sm text-emerald-900">{details}</p>
  </Card>;
}
