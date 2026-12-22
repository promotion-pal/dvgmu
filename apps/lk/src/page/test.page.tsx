import { CommonAccessPanel, CommonWrapperPage, useCommonAccess } from "@/shared/components/wrapper";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { BookOpen, CalendarPlus, ChevronRight, RefreshCw } from "lucide-react";
import { SessionMode, SessionScope, SessionStatus, TestType, archiveTest, archiveTestSession, closeTestSession, createTest, fetchTest, saveTestStructure, issueTestSession, listPublicExamSessions, listStudentSessions, listTestSessions, listTests, saveAttemptAnswer, savePublicExamAttemptAnswer, startAttempt, startPublicExamAttempt, submitAttempt, submitPublicExamAttempt, updateTest, updateTestSession } from "@/widgets/test";
import type { Attempt, AttemptResult, PublicStudentProfile, StudentSession, Test, TestSession, TestSummary } from "@/widgets/test";
import { useUserProvider } from "@/widgets/session";
import { UserPermission, UserRole } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { educationCourseTitle } from "@/widgets/education/education.catalog";
import { Link, useNavigate, useSearchParams } from "react-router";
import { Button } from "@/shared/ui/button";
import { Card } from "@/shared/ui/card";
import { ROUTER } from "@/shared/config/path";
import { TestSelectionPanel } from "@/widgets/test/test-selection.ui";
import { useTestingLanguage } from "@/widgets/test/testing-i18n";
import { TestingWorkspaceActions } from "@/widgets/test/testing-workspace.ui";
import "@/widgets/test/testing-workspace.css";
import { TestStructureDialog, MemoTestCatalog, ArchiveManager, MemoTestDetails, TestBuilder, SessionIssueForm, MemoManagerSessions, SessionAnalysisPage, StudentSessions, AttemptRunner, Notice, inputClass } from "@/widgets/test";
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
  const userId = useUserProvider((state) => state.user?.id);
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
  const [refreshing, setRefreshing] = useState(false);
  const [partialError, setPartialError] = useState("");
  const loadedScope = useRef("");
  const requestId = useRef(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const defaultBuilderCategory: TestCategory = catalogCategory === "current" && canManageCurrent
    ? { type: TestType.CURRENT }
    : catalogCategory === "exam" && canManageExam
      ? { type: TestType.PRE_EXAM }
      : catalogCategory === "gia" && canManageExam
        ? { type: TestType.GIA }
        : canManageCurrent ? { type: TestType.CURRENT } : { type: TestType.GIA };
  const [analysisTitle, setAnalysisTitle] = useState("");
  const [managerTab, setManagerTab] = useState<ManagerTab>(analysisSessionId || searchParams.get("tab") === "sessions" ? "sessions" : "bank");
  const [generationSource, setGenerationSource] = useState<TestSummary | null>(null);
  useEffect(() => {
    if (!analysisSessionId && searchParams.get("tab") !== "sessions" && canManageBank && catalogCategory === "gia") setManagerTab(canManageExam ? "bank" : "sessions");
  }, [analysisSessionId, canManageBank, canManageExam, catalogCategory, searchParams]);
  const [buildingCategory, setBuildingCategory] = useState<TestCategory | null>(null);
  const [editingTest, setEditingTest] = useState<Test | null>(null);
  const [cloneSource, setCloneSource] = useState<Test | null>(null);
  const [showIssuePicker, setShowIssuePicker] = useState(false);
  const [issueType, setIssueType] = useState<TestType>(TestType.CURRENT);
  const [issueSelection, setIssueSelection] = useState<TestSummary[]>([]);
  const [viewingTest, setViewingTest] = useState<Test | null>(null);
  const [issuingTest, setIssuingTest] = useState<Test | null>(null);
  const [editingSession, setEditingSession] = useState<TestSession | null>(null);
  const [editingSessionTest, setEditingSessionTest] = useState<Test | null>(null);
  const [activeAttempt, setActiveAttempt] = useState<Attempt | null>(null);
  const [lastResult, setLastResult] = useState<AttemptResult | null>(null);
  const [lastResultGrade, setLastResultGrade] = useState("");
  const [analysisReloadKey, setAnalysisReloadKey] = useState(0);
  const activeTests = useMemo(() => tests.filter((test) => !test.archived), [tests]);
  const inCategory = useCallback((type: TestType) => catalogCategory === "all" ||
    (catalogCategory === "current" && type === TestType.CURRENT) ||
    (catalogCategory === "exam" && (type === TestType.PRE_EXAM || type === TestType.EXAM)) ||
    (catalogCategory === "gia" && type === TestType.GIA), [catalogCategory]);
  const archivedTests = useMemo(() => tests.filter((test) => test.archived && inCategory(test.type)), [tests, inCategory]);
  const activeSessions = useMemo(() => sessions.filter((session) => !session.archived), [sessions]);
  const assignedTestIds = useMemo(() => new Set(activeSessions.map((session) => session.testId)), [activeSessions]);
  const archivedSessions = useMemo(() => sessions.filter((session) => session.archived && inCategory(session.type)), [sessions, inCategory]);

  const reload = useCallback(async () => {
    const request = ++requestId.current;
    const scope = [userId?.toString() ?? "", canManageCurrent, canManageExam, canApproveResults].join(":");
    const hadData = loadedScope.current === scope;
    if (!hadData) {
      setTests([]); setSessions([]); setStudentSessions([]);
    }
    setLoading(!hadData);
    setRefreshing(true);
    setError("");
    setPartialError("");
    try {
      if (canManage) {
        const [catalog, issued] = await Promise.allSettled([canManageBank ? listTests() : Promise.resolve([]), listTestSessions()]);
        if (request !== requestId.current) return;
        if (catalog.status === "fulfilled" && canManageBank) setTests(catalog.value);
        if (issued.status === "fulfilled") setSessions(issued.value);
        const failures = [
          ...(catalog.status === "rejected" ? [errorMessage(catalog.reason)] : []),
          ...(issued.status === "rejected" ? [errorMessage(issued.reason)] : []),
        ];
        const anyLoaded = (canManageBank && catalog.status === "fulfilled") || issued.status === "fulfilled";
        if (anyLoaded) loadedScope.current = scope;
        if (failures.length) {
          if (anyLoaded || hadData) setPartialError(failures.join(" · "));
          else setError(failures.join(" · "));
        }
      } else {
        const assigned = await listStudentSessions();
        if (request !== requestId.current) return;
        setStudentSessions(assigned);
        loadedScope.current = scope;
      }
    } catch (cause) {
      if (request !== requestId.current) return;
      if (hadData) setPartialError(errorMessage(cause)); else setError(errorMessage(cause));
    } finally {
      if (request === requestId.current) { setLoading(false); setRefreshing(false); }
    }
  }, [canManage, canManageBank, canManageCurrent, canManageExam, canApproveResults, userId]);

  useEffect(() => { void reload(); }, [reload]);

  useEffect(() => {
    if (!analysisSessionId && canApproveResults && !canManageBank) setManagerTab("sessions");
  }, [analysisSessionId, canApproveResults, canManageBank]);

  const handleSave = async (input: TestDraft, structure?: { section: string; questionCount: number }[]) => {
    setBusy(true);
    setActionError("");
    try {
      let savedId: bigint;
      if (editingTest) {
        const updated = await updateTest(editingTest.id, input);
        savedId = updated.id;
        setNotice("Изменения теста сохранены.");
      } else {
        const created = await createTest({ ...input, cloneSourceTestId: cloneSource?.id });
        savedId = created.id;
        if (!structure && cloneSource?.sectionQuotas.length) {
          const counts = new Map<string, number>();
          for (const question of input.questions) counts.set(question.section, (counts.get(question.section) ?? 0) + 1);
          if (cloneSource.sectionQuotas.every((quota) => (counts.get(quota.section) ?? 0) >= quota.questionCount)) {
            try { await saveTestStructure(created.id, cloneSource.sectionQuotas); }
            catch (cause) { setNotice("Копия создана. Структуру необходимо сохранить повторно."); setActionError(errorMessage(cause)); }
          } else setNotice("Копия создана. Проверьте и сохраните её структуру.");
        }
        if (!cloneSource) setNotice("Тест создан и добавлен в банк.");
        else setNotice((current) => current.startsWith("Копия создана.") ? current : "Копия создана и добавлена в банк.");
      }
      if (structure?.length) {
        try {
          await saveTestStructure(savedId, structure);
        } catch (cause) {
          setNotice("Тест сохранён. Настройте структуру повторно в карточке теста.");
          setActionError(errorMessage(cause));
        }
      }
      setEditingTest(null);
      setCloneSource(null);
      setBuildingCategory(null);
      setViewingTest(null);
      setIssuingTest(null);
      setEditingSession(null);
      setEditingSessionTest(null);
      setManagerTab("bank");
      await reload();
      return true;
    } catch (cause) {
      setActionError(errorMessage(cause));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const beginCreate = useCallback((category: TestCategory) => {
    setBuildingCategory(category);
    setCloneSource(null);
    setEditingTest(null);
    setViewingTest(null);
    setIssuingTest(null);
    setManagerTab("builder");
  }, []);

  const handleClone = async (summary: TestSummary) => {
    setBusy(true); setActionError("");
    try {
      setCloneSource(await fetchTest(summary.id));
      setEditingTest(null);
      setBuildingCategory({ type: summary.type }); setManagerTab("builder");
    } catch (cause) { setActionError(errorMessage(cause)); }
    finally { setBusy(false); }
  };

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
    setIssueSelection([]); setShowIssuePicker(false);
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

  const handleAssignQuestionSections = async (test: Test, section: string) => {
    const normalizedSection = section.trim();
    if (!normalizedSection) return null;
    setBusy(true);
    setActionError("");
    try {
      const updated = await updateTest(test.id, {
        title: test.title,
        subject: test.subject,
        discipline: test.discipline,
        faculty: test.faculty,
        course: test.course,
        excellentFromPercent: test.excellentFromPercent,
        goodFromPercent: test.goodFromPercent,
        satisfactoryFromPercent: test.satisfactoryFromPercent,
        type: test.type,
        questions: test.questions.map((question) => ({
          prompt: question.prompt,
          section: question.section.trim() || normalizedSection,
          imageFileIds: question.imageFileIds,
          options: question.options.map((option) => ({ text: option.text, isCorrect: option.isCorrect })),
        })),
      });
      setNotice("Разделы вопросов обновлены.");
      await reload();
      return updated;
    } catch (cause) {
      setActionError(errorMessage(cause));
      return null;
    } finally {
      setBusy(false);
    }
  };

  const handleIssue = async (test: Test | TestSummary, mode: SessionMode, targetScope: SessionScope, targets: SessionTargetDraft[], durationMinutes: number, questionCount: number, opensAt: Date | null, closesAt: Date | null, showResult: boolean, studentRecordBooks: string[], sectionQuotas: { section: string; questionCount: number }[], randomPerStudent = false) => {
    setBusy(true);
    setActionError("");
    try {
      const pending = issueSelection.length ? [...issueSelection] : [test];
      let issued = 0;
      try {
        for (const item of pending) {
          const count = issueSelection.length ? (item.sectionQuotas.length ? item.sectionQuotas.reduce((sum, quota) => sum + quota.questionCount, 0) : ("questions" in item ? item.questions.length : item.questionCount)) : questionCount;
          await issueTestSession({ testId: item.id, mode, targetScope, targets, durationMinutes, questionCount: count, opensAt, closesAt, showResult, recordBook: studentRecordBooks[0] ?? "", studentRecordBooks, sectionQuotas: issueSelection.length ? [] : sectionQuotas, randomPerStudent });
          issued += 1;
        }
      } catch (cause) {
        if (issued > 0) {
          const remaining = issueSelection.slice(issued);
          setIssueSelection(remaining);
          setIssuingTest(await fetchTest(remaining[0].id));
          setNotice("Выдано сессий: " + issued + ". Остальные можно выдать повторно.");
          await reload();
        }
        throw cause;
      }
      setIssueSelection([]);
      setIssuingTest(null);
      setManagerTab("sessions");
      setNotice(issued > 1 ? "Выдано сессий: " + issued : targetScope === SessionScope.STUDENT ? `Сессия тестирования выдана ${studentRecordBooks.length} студент${studentRecordBooks.length === 1 ? "у" : "ам"}.` : targetScope === SessionScope.COURSE ? "Сессия тестирования выдана всему курсу." : `Сессия тестирования выдана ${targets.length} групп${targets.length === 1 ? "е" : "ам"}.`);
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
      setNotice(resultSession?.type === TestType.CURRENT ? "Тестирование завершено." : showExamResult ? "Тест завершён. Результат опубликован в личном кабинете." : resultSession?.type === TestType.PRE_EXAM ? "Тестирование завершено." : "Тест завершён. Результат появится в личном кабинете после подтверждения отделом тестирования.");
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
  const showingWorkspace = !analysisSessionId && managerTab !== "builder" && !issuingTest && !viewingTest && !editingSession && !showIssuePicker;
  const openWorkspaceAction = (action: "bank" | "create" | "sessions" | "archive") => {
    if (action === "create") {
      beginCreate(defaultBuilderCategory);
      return;
    }
    setShowIssuePicker(false);
    setIssueSelection([]);
    setCloneSource(null);
    setEditingTest(null);
    setBuildingCategory(null);
    setViewingTest(null);
    setIssuingTest(null);
    setEditingSession(null);
    setEditingSessionTest(null);
    setManagerTab(action === "archive" ? "archive" : action === "sessions" ? "sessions" : "bank");
  };

  return (
    <CommonWrapperPage
      className="testing-page"
      title={analysisSessionId ? analysisTitle || tr("Результаты теста") : activeAttempt ? visibleStudentSessions.find((item) => item.session?.id === activeAttempt.sessionId)?.session?.testTitle || testingText("testing") : hasRole(UserRole.STUDENT) && !canManage ? catalogCategory === "current" ? testingText("current") : catalogCategory === "gia" ? testingText("gia") : catalogCategory === "exam" ? testingText("exams") : testingText("testing") : catalogCategory === "gia" ? tr("ГИА") : catalogCategory === "exam" ? tr("Экзаменационные тесты") : tr("Тестирование")}
      description={analysisSessionId ? tr("Студенты, статусы и результаты прохождения.") : hasRole(UserRole.STUDENT) && !canManage ? testingText("studentTestingDescription") : catalogCategory === "gia" ? undefined : catalogCategory === "exam" ? tr("Банк, выдача сессий и результаты экзаменационных тестов.") : tr("Банк тестов, назначенные сессии и результаты.")}
      actions={<>
            {!activeAttempt && <Button asChild variant="outline" className="gap-2"><Link to={`${ROUTER.DOCUMENTS}?doc=testing-guide`}><BookOpen aria-hidden="true" className="size-4" />{testingText("guide")}</Link></Button>}
            <Button aria-label={tr("Обновить")} disabled={refreshing} variant="outline" size="icon" onClick={() => analysisSessionId ? setAnalysisReloadKey((value) => value + 1) : void reload()}><RefreshCw aria-hidden="true" className="size-4" /></Button>
      </>}
    >
      <div className="testing-workspace space-y-4" aria-busy={refreshing}>
        {generationSource && <TestStructureDialog source={generationSource} busy={busy} error={actionError} onClose={() => { setGenerationSource(null); setActionError(""); }} onSave={handleSaveTestStructure} onAssignSections={handleAssignQuestionSections} />}
        {notice && <Notice tone="success" onClose={() => setNotice("")}>{notice}</Notice>}
        {actionError && <Notice tone="error" onClose={() => setActionError("")}>{actionError}</Notice>}
        {partialError && <div className="testing-panel space-y-2" role="alert">
          <p className="m-0">{tr("Не удалось обновить часть данных. Показаны доступные записи.")} {partialError}</p>
          <Button type="button" variant="outline" disabled={refreshing} onClick={() => void reload()}>{tr("Повторить")}</Button>
        </div>}
        {refreshing && !loading && <p className="m-0 testing-help" role="status">{tr("Обновляю данные…")}</p>}

        {activeAttempt ? (
          <AttemptRunner key={activeAttempt.id.toString()} attempt={activeAttempt} title={activeAttemptSession?.testTitle ?? testingText("testing")} singleAnswer={testRequiresSingleAnswer(activeAttemptSession?.type)} autoSubmitOnLeave={activeAttemptSession?.type === TestType.CURRENT} busy={busy} onSaveAnswer={(questionId, optionIds) => saveAttemptAnswer({ attemptId: activeAttempt.id, questionId, optionIds })} onSubmit={handleSubmitAttempt} />
        ) : (
          <>
            {canManage && showingWorkspace && <TestingWorkspaceActions
              active={managerTab === "archive" ? "archive" : managerTab === "sessions" ? "sessions" : "bank"}
              canManageBank={canManageBank} onAction={openWorkspaceAction} />}


            {error ? (
              <Card className="border border-red-200 p-5"><p className="m-0 text-sm text-red-700">{tr(error)}</p><Button className="mt-3" variant="outline" size="sm" onClick={() => void reload()}>{tr("Повторить")}</Button></Card>
            ) : loading ? (
              <Card className="p-6"><p className="m-0 text-sm text-slate-500">{tr("Загружаю тесты…")}</p></Card>
            ) : canManage ? (
              analysisSessionId ? (
                <SessionAnalysisPage key={`${analysisSessionId}:${analysisReloadKey}`} sessionId={analysisSessionId} onTitleChange={setAnalysisTitle} onBack={() => { const path = categoryPath(catalogCategory); navigate(path + (path.includes("?") ? "&" : "?") + "tab=sessions", { replace: true }); }} />
              ) : managerTab === "builder" ? (
                <TestBuilder key={editingTest?.id.toString() ?? (cloneSource ? "clone-" + cloneSource.id : "new-test")} category={buildingCategory ?? defaultBuilderCategory} initialTest={editingTest ?? cloneSource ?? undefined} cloning={Boolean(cloneSource)} availableBanks={activeTests} busy={busy} onCancel={() => { setEditingTest(null); setCloneSource(null); setBuildingCategory(null); setManagerTab("bank"); }} onCreate={handleSave} />
              ) : managerTab === "archive" ? (
                <ArchiveManager tests={archivedTests} sessions={archivedSessions} busy={busy} onRestoreTest={handleTestRestore} onRestoreSession={handleSessionRestore} />
              ) : managerTab === "bank" ? (
                issuingTest ? <SessionIssueForm key={issuingTest.id.toString()} test={issuingTest} busy={busy} onCancel={() => setIssuingTest(null)} onIssue={handleIssue} />
                  : viewingTest ? <MemoTestDetails test={viewingTest} onBack={handleTestDetailsBack} onEdit={handleTestDetailsEdit} />
                  : <MemoTestCatalog tests={activeTests} assignedTestIds={assignedTestIds} onConfigureStructure={(test) => { setActionError(""); setGenerationSource(test); }} category={catalogCategory} onClone={(test) => void handleClone(test)} onIssue={handleCatalogIssue} onView={handleCatalogView} onEdit={handleCatalogEdit} onArchive={handleCatalogArchive} />
              ) : (
                showIssuePicker ? <div className="space-y-3">
                    <label className="flex items-center gap-2 text-sm font-medium">{tr("Вид тестирования")}
                      <select className={inputClass} value={issueType} onChange={(event) => setIssueType(Number(event.target.value) as TestType)}>
                        {canManageCurrent && (catalogCategory === "all" || catalogCategory === "current") && <option value={TestType.CURRENT}>{tr("Текущий контроль")}</option>}
                        {canManageExam && (catalogCategory === "all" || catalogCategory === "exam") && <><option value={TestType.PRE_EXAM}>{tr("Предэкзаменационное тестирование")}</option><option value={TestType.EXAM}>{tr("Экзаменационные тесты")}</option></>}
                        {canManageExam && (catalogCategory === "all" || catalogCategory === "gia") && <option value={TestType.GIA}>{tr("ГИА")}</option>}
                      </select>
                    </label>
                    <TestSelectionPanel key={issueType} type={issueType} tests={activeTests} onCancel={() => setShowIssuePicker(false)} onIssue={(chosen) => {
                      if (!chosen.length) return;
                      setBusy(true); setActionError("");
                      void fetchTest(chosen[0].id).then((test) => { setIssueSelection(chosen); setIssuingTest(test); setShowIssuePicker(false); setManagerTab("bank"); })
                        .catch((cause) => setActionError(errorMessage(cause))).finally(() => setBusy(false));
                    }} />
                  </div> : issuingTest && issueSelection.length > 0 ?
                    <SessionIssueForm key={issuingTest.id.toString()} test={issuingTest} selectedTests={issueSelection} busy={busy} onCancel={() => { setIssuingTest(null); setIssueSelection([]); setManagerTab("sessions"); setShowIssuePicker(true); }} onIssue={handleIssue} />
                  : editingSession && editingSessionTest
                  ? <SessionIssueForm key={`edit-session-${editingSession.id}`} test={editingSessionTest} initialSession={editingSession} busy={busy} onCancel={() => { setEditingSession(null); setEditingSessionTest(null); }} onIssue={handleIssue} onUpdate={handleUpdateSession} />
                  : <><div className="mb-3 flex justify-end">{canManageBank && <Button type="button" className="testing-primary group gap-2 px-4 py-2.5 shadow-md shadow-indigo-950/15 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lg" onClick={() => {
                    setIssueType(catalogCategory === "gia" ? TestType.GIA : catalogCategory === "exam" ? TestType.PRE_EXAM : canManageCurrent ? TestType.CURRENT : TestType.PRE_EXAM);
                    setShowIssuePicker(true);
                  }}><CalendarPlus aria-hidden="true" className="size-4" />{tr("Выдать сессию")}<span className="ml-1 inline-flex size-6 items-center justify-center rounded-full bg-white/15 transition-transform group-hover:translate-x-0.5"><ChevronRight aria-hidden="true" className="size-4" /></span></Button>}</div><MemoManagerSessions category={catalogCategory} sessions={activeSessions} busy={busy} onClose={handleCloseSession} onStatistics={handleStatistics} onEditSession={handleEditSession} onViewTest={handleSessionViewTest} onEditTest={handleSessionEditTest} onArchive={handleSessionArchive} /></>
              )
            ) : (
              <StudentSessions category={catalogCategory} sessions={visibleStudentSessions} historySessions={studentSessions} busy={busy} result={lastResult} gradeLabel={lastResultGrade} onStart={handleStartAttempt} />
            )}
          </>
        )}
      </div>
    </CommonWrapperPage>
  );
}

export function PublicExamTestPage() {
  const { t } = useTestingLanguage();
  const [searchParams] = useSearchParams();
  const studentCategory: CatalogCategory = searchParams.get("category") === "gia" ? "gia" : searchParams.get("category") === "exam" ? "exam" : "all";
  const filterPublicSessions = (items: StudentSession[]) => items.filter((item) => {
    const session = item.session;
    return (session?.type === TestType.GIA && studentCategory !== "exam") || ((session?.type === TestType.EXAM || session?.type === TestType.PRE_EXAM) && studentCategory !== "gia");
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

  return <CommonWrapperPage title={activeAttemptSession?.testTitle || t("testing")}>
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
      {searched && <StudentSessions category={studentCategory} sessions={sessions} includePreExam busy={busy} result={lastResult} gradeLabel={lastResultGrade} onStart={(sessionId) => void beginAttempt(sessionId)} />}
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
