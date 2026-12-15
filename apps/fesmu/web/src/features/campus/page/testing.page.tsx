import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { create } from "@bufbuild/protobuf";
import {
  Archive as ArchiveIcon,
  ArrowLeft,
  BarChart3,
  BookOpen,
  CalendarDays,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Clock3,
  Eye,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Shuffle,
  UsersRound,
  X,
} from "lucide-react";
import {
  AttemptStatus,
  ExamKind,
  SessionMode,
  SessionScope,
  SessionStatus,
  TestDiscipline,
  TestType,
  approveSessionResults,
  archiveTest,
  archiveTestSession,
  closeTestSession,
  createTest,
  fetchSessionStatistics,
  fetchTest,
  generateExamStatementDocument,
  generateSessionResultsDocument,
  generateTestQuestionDocument,
  generateGiaVariants,
  importTestDocument,
  issueTestSession,
  listPublicExamSessions,
  listStudentSessions,
  listTestSessions,
  listTests,
  resetCompletedAttempt,
  saveAttemptAnswer,
  savePublicExamAttemptAnswer,
  startAttempt,
  startPublicExamAttempt,
  submitAttempt,
  submitPublicExamAttempt,
  updateTest,
  updateTestSession,
  uploadTestImage,
} from "@/features/campus/widgets/test/test.api";
import type {
  Attempt,
  AttemptResult,
  PublicStudentProfile,
  SessionStatistics,
  SessionStudentTarget,
  StudentSession,
  Test,
  TestSession,
  TestSummary,
} from "@/features/campus/widgets/test/test.api";
import { SessionStudentTargetSchema } from "@fesmu/contract/campus/test/entity/test.entity_pb";
import { useUserProvider, userHasPermission } from "@/features/campus/widgets/session";
import {
  UserPermission,
  UserRole,
  UserStudentCourse,
  UserStudentFaculty,
  UserStudentStatus,
} from "@fesmu/contract/mdm/enum/user.enum_pb";
import {
  educationCourseTitle,
  educationCoursesByFaculty,
  educationFacultyOptionLabels,
  educationFacultyOptions,
  educationSpecialtyOptions,
} from "@/features/campus/widgets/education/education.catalog";
import { educationDisciplineCatalog } from "@/features/campus/widgets/education/education.disciplines.data";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Button } from "@/features/campus/shared/ui/button";
import { CommonPopover } from "@/features/campus/shared/components/menu";
import { Pagination } from "@/features/campus/shared/components/pagination/pagination";
import { Card } from "@/features/campus/shared/ui/card";
import {
  CommonWrapper,
  CommonWrapperTitle,
} from "@/features/campus/shared/components/common-wrapper";
import { ROUTE as ROUTER } from "@/shared/config/path";
import type { StudentGroupMember } from "@/features/campus/widgets/session";
import {
  TestingLanguageSelect,
  localizedDateTime,
  localizedQuestionCount,
  useTestingLanguage,
} from "@/features/campus/widgets/test/testing-i18n";

type TestDraft = {
  title: string;
  subject: string;
  discipline: TestDiscipline;
  faculty: UserStudentFaculty;
  course: UserStudentCourse;
  excellentFromPercent: number;
  goodFromPercent: number;
  satisfactoryFromPercent: number;
  type: TestType;
  examKind: ExamKind;
  questions: {
    prompt: string;
    section: string;
    imageFileIds: bigint[];
    options: { text: string; isCorrect: boolean }[];
  }[];
};

type TestCategory = { type: TestType; examKind: ExamKind };
type TestBuilderSectionDraft = { id: string; title: string };
type TestBuilderQuestionDraft = {
  id: string;
  prompt: string;
  sectionId: string;
  imageFileIds: bigint[];
  imagePreviews: string[];
  options: { text: string; isCorrect: boolean }[];
};
type CatalogCategory = "all" | "current" | "exam" | "gia";
type ManagerTab = "bank" | "builder" | "gia" | "sessions" | "archive";
type GiaManagementView = "banks" | "generation" | "variants";
type ExamCatalogSection = "preExam" | "legacy";
type ExamSessionSection = "preExam" | "legacy";
type SessionTargetDraft = {
  groupCode: string;
  faculty: string;
  specialty: string;
  discipline: string;
  semester: string;
};

export function TestingPage({
  initialCategory,
  analysisSessionId,
}: { initialCategory?: CatalogCategory; analysisSessionId?: bigint } = {}) {
  const user = useUserProvider((state) => state.user);
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { t: testingText } = useTestingLanguage();
  const categoryParam = searchParams.get("category");
  const catalogCategory: CatalogCategory =
    initialCategory ??
    (categoryParam === "current" || categoryParam === "exam" || categoryParam === "gia"
      ? categoryParam
      : "all");
  const isStudent =
    user?.roles.includes(UserRole.STUDENT) === true &&
    (initialCategory === "all" ||
      (!user.permissions.some((p) =>
        ["test.manage", "test.current_manage", "test.exam_manage", "test.results_approve"].includes(
          p,
        ),
      ) &&
        !user.admin));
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
  const visibleStudentSessions = useMemo(
    () =>
      studentSessions.filter((item) => {
        const session = item.session;
        if (!session) return false;
        if (catalogCategory === "current") return session.type === TestType.CURRENT;
        if (catalogCategory === "gia")
          return session.type === TestType.EXAM && session.examKind === ExamKind.GIA;
        if (catalogCategory === "exam")
          return session.type === TestType.EXAM && session.examKind !== ExamKind.GIA;
        return true;
      }),
    [catalogCategory, studentSessions],
  );
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const defaultBuilderCategory: TestCategory =
    canManageCurrent && (!canManageExam || catalogCategory !== "exam")
      ? { type: TestType.CURRENT, examKind: ExamKind.UNSPECIFIED }
      : { type: TestType.EXAM, examKind: ExamKind.GIA };
  const [managerTab, setManagerTab] = useState<ManagerTab>(
    analysisSessionId ? "sessions" : catalogCategory === "gia" && canManageExam ? "gia" : "bank",
  );
  const [giaView, setGiaView] = useState<GiaManagementView>("banks");
  useEffect(() => {
    if (!analysisSessionId && !isStudent && catalogCategory === "gia")
      setManagerTab(canManageExam ? "gia" : "sessions");
  }, [analysisSessionId, canManageExam, catalogCategory, isStudent]);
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
  const archivedSessions = useMemo(
    () => sessions.filter((session) => session.archived),
    [sessions],
  );

  const reload = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      if (canManage) {
        const [catalog, issued] = await Promise.all([
          canManageBank ? listTests() : Promise.resolve([]),
          listTestSessions(),
        ]);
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

  useEffect(() => {
    void reload();
  }, [reload]);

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
      setBuildingCategory({ type: test.type, examKind: test.examKind });
      setViewingTest(null);
      setIssuingTest(null);
      setManagerTab("builder");
    } catch (cause) {
      setActionError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }, []);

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
      await reload();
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
      await issueTestSession({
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
      setManagerTab("sessions");
      setNotice(
        targetScope === SessionScope.STUDENT
          ? `Сессия тестирования выдана ${studentRecordBooks.length} студент${studentRecordBooks.length === 1 ? "у" : "ам"}.`
          : targetScope === SessionScope.COURSE
            ? "Сессия тестирования выдана всему курсу."
            : `Сессия тестирования выдана ${targets.length} групп${targets.length === 1 ? "е" : "ам"}.`,
      );
      await reload();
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
      await reload();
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
        await reload();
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
        await reload();
      } catch (cause) {
        setActionError(errorMessage(cause));
      } finally {
        setBusy(false);
      }
    },
    [reload],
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
        await reload();
      } catch (cause) {
        setActionError(errorMessage(cause));
      } finally {
        setBusy(false);
      }
    },
    [reload],
  );

  const handleStatistics = useCallback(
    (session: TestSession) => {
      const path = ROUTER.TEST_SESSION_ANALYSIS.replace(":sessionId", session.id.toString());
      window.open(`${path}?category=${catalogCategory}`, "_blank", "noopener,noreferrer");
    },
    [catalogCategory],
  );

  const handleSessionTestAction = useCallback(
    async (session: TestSession, action: "view" | "edit") => {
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
    [],
  );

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

  const handleSubmitAttempt = async (
    attempt: Attempt,
    answers: { questionId: bigint; optionId: bigint }[],
    autoSubmitted: boolean,
  ) => {
    setBusy(true);
    setActionError("");
    try {
      const resultSession = visibleStudentSessions.find(
        (item) => item.session?.id === attempt.sessionId,
      )?.session;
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
      setActiveAttempt(null);
      setNotice(
        resultSession?.type === TestType.CURRENT
          ? "Тестирование завершено."
          : showExamResult
            ? "Тест завершён. Результат опубликован в личном кабинете."
            : "Тест завершён. Результат появится в личном кабинете после подтверждения отделом тестирования.",
      );
      await reload();
    } catch (cause) {
      if (isAttemptExpired(cause) || remainingSeconds(attempt) === 0) {
        setActiveAttempt(null);
        setNotice("Время вышло. Попытка завершена.");
        await reload();
      } else if (isAttemptTimeRemaining(cause) && autoSubmitted) {
        window.setTimeout(() => void handleSubmitAttempt(attempt, answers, true), 1000);
      } else {
        setActionError(errorMessage(cause));
      }
    } finally {
      setBusy(false);
    }
  };

  const activeAttemptSession = activeAttempt
    ? visibleStudentSessions.find((item) => item.session?.id === activeAttempt.sessionId)?.session
    : undefined;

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
              className="flex w-fit flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1"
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
            <Card className="border border-red-200 p-5">
              <p className="m-0 text-sm text-red-700">{error}</p>
              <Button className="mt-3" variant="outline" size="sm" onClick={() => void reload()}>
                Повторить
              </Button>
            </Card>
          ) : loading ? (
            <Card className="p-6">
              <p className="m-0 text-sm text-slate-500">Загружаю тесты…</p>
            </Card>
          ) : canManage ? (
            analysisSessionId ? (
              <SessionAnalysisPage
                key={`${analysisSessionId}:${analysisReloadKey}`}
                sessionId={analysisSessionId}
                onBack={() => navigate(categoryPath(catalogCategory))}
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
                reviewOnly={!canManageBank}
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
              sessions={visibleStudentSessions}
              historySessions={studentSessions}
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

export function PublicExamTestPage() {
  const { language, setLanguage, t } = useTestingLanguage();
  const [searchParams] = useSearchParams();
  const studentCategory: CatalogCategory =
    searchParams.get("category") === "gia"
      ? "gia"
      : searchParams.get("category") === "exam"
        ? "exam"
        : "all";
  const filterPublicSessions = (items: StudentSession[]) =>
    items.filter((item) => {
      const session = item.session;
      return (
        session?.type === TestType.EXAM &&
        session.examKind !== ExamKind.PRE_EXAM &&
        (studentCategory === "all" ||
          (studentCategory === "gia"
            ? session.examKind === ExamKind.GIA
            : session.examKind !== ExamKind.GIA))
      );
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

  const finishAttempt = async (
    attempt: Attempt,
    answers: { questionId: bigint; optionId: bigint }[],
    autoSubmitted: boolean,
  ) => {
    setBusy(true);
    setError("");
    try {
      const resultSession = sessions.find(
        (item) => item.session?.id === attempt.sessionId,
      )?.session;
      const result = await submitPublicExamAttempt({
        recordBook,
        attemptId: attempt.id,
        answers,
        autoSubmitted,
      });
      if (
        resultSession?.type === TestType.EXAM &&
        resultSession.showResult &&
        resultSession.resultsApproved
      ) {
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
    } catch (cause) {
      if (isAttemptExpired(cause) || remainingSeconds(attempt) === 0) {
        setActiveAttempt(null);
        setError("Время вышло. Попытка завершена.");
        try {
          const refreshed = await listPublicExamSessions(recordBook);
          setSessions(filterPublicSessions(refreshed.sessions));
          setStudentProfile(refreshed.student);
        } catch {
          // Keep the expired attempt closed even if refreshing the public list fails.
        }
      } else if (isAttemptTimeRemaining(cause) && autoSubmitted) {
        window.setTimeout(() => void finishAttempt(attempt, answers, true), 1000);
      } else {
        setError(publicExamError(cause));
      }
    } finally {
      setBusy(false);
    }
  };

  const activeAttemptSession = activeAttempt
    ? sessions.find((item) => item.session?.id === activeAttempt.sessionId)?.session
    : undefined;

  return (
    <CommonWrapper>
      {!activeAttempt && (
        <div className="mb-2 flex justify-end">
          <TestingLanguageSelect language={language} setLanguage={setLanguage} />
        </div>
      )}
      <CommonWrapperTitle
        title={
          studentCategory === "gia"
            ? t("giaByRecordBook")
            : studentCategory === "all"
              ? t("examsAndGiaByRecordBook")
              : t("examByRecordBook")
        }
      />
      {error && (
        <Notice tone="error" onClose={() => setError("")}>
          {error}
        </Notice>
      )}
      {activeAttempt ? (
        <>
          <PublicStudentIdentity student={studentProfile} />
          <AttemptRunner
            key={activeAttempt.id.toString()}
            attempt={activeAttempt}
            title={activeAttemptSession?.testTitle ?? "Тестирование"}
            singleAnswer={testRequiresSingleAnswer(
              activeAttemptSession?.type,
              activeAttemptSession?.examKind,
            )}
            busy={busy}
            onSaveAnswer={(questionId, optionIds) =>
              savePublicExamAttemptAnswer({
                recordBook,
                attemptId: activeAttempt.id,
                questionId,
                optionIds,
              })
            }
            onSubmit={finishAttempt}
          />
        </>
      ) : (
        <>
          <Card className="max-w-3xl gap-4 p-4 sm:p-5">
            <form className="flex flex-col gap-3 sm:flex-row sm:items-end" onSubmit={search}>
              <label className="min-w-0 flex-1 space-y-1.5 text-sm font-medium text-slate-700">
                {t("recordBook")}
                <input
                  autoComplete="off"
                  className={inputClass}
                  inputMode="numeric"
                  maxLength={7}
                  onChange={(event) => {
                    setRecordBook(event.target.value.replace(/\D/g, "").slice(0, 7));
                    setSearched(false);
                    setSessions([]);
                    setStudentProfile(undefined);
                    setLastResult(null);
                  }}
                  pattern="[0-9]{7}"
                  placeholder={t("sevenDigits")}
                  required
                  value={recordBook}
                />
              </label>
              <Button
                className="shrink-0 bg-blue-700 text-white hover:bg-blue-800"
                disabled={loading || recordBook.length !== 7}
                type="submit"
              >
                {loading ? t("searching") : t("findTests")}
              </Button>
            </form>
          </Card>
          {searched && studentProfile && <PublicStudentIdentity student={studentProfile} />}
          {searched && (
            <StudentSessions
              category={studentCategory}
              sessions={sessions}
              busy={busy}
              result={lastResult}
              gradeLabel={lastResultGrade}
              onStart={(sessionId) => void beginAttempt(sessionId)}
            />
          )}
        </>
      )}
    </CommonWrapper>
  );
}

function publicExamError(cause: unknown) {
  const message = errorMessage(cause);
  if (message.includes("active student profile is required"))
    return "Не найден активный студенческий профиль с таким номером зачётной книжки.";
  if (message.includes("record book number must contain"))
    return "Введите номер зачётной книжки из 7 цифр.";
  return message;
}

function PublicStudentIdentity({ student }: { student?: PublicStudentProfile }) {
  const { t } = useTestingLanguage();
  if (!student) return null;
  const details = [
    t("recordBook") + " " + student.recordBook,
    student.groupCode ? t("groupName") + " " + student.groupCode : "",
    student.faculty,
    educationCourseTitle(student.course),
    student.educationForm,
    student.admissionYear ? student.admissionYear : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <Card className="mt-3 max-w-3xl gap-1 border-emerald-200 bg-emerald-50 p-4 shadow-none">
      <p className="m-0 text-xs font-medium uppercase tracking-wide text-emerald-700">
        {t("student")}
      </p>
      <h2 className="m-0 text-base font-semibold text-emerald-950">{student.fullName}</h2>
      <p className="m-0 break-words text-sm text-emerald-900">{details}</p>
    </Card>
  );
}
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
  useEffect(() => setSelectedExamSection(null), [category]);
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
                <h2 className="m-0 text-lg font-semibold text-slate-900">Экзаменационные тесты</h2>
                <p className="mb-0 mt-1 text-sm text-slate-500">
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

function GiaVariantsPage({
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
      <header className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <h2 className="m-0 text-lg font-semibold text-slate-900">ГИА</h2>
        <p className="mb-0 mt-1 text-sm text-slate-500">
          Управляйте банками, формируйте варианты и выдавайте их студентам.
        </p>
        <div
          aria-label="Разделы ГИА"
          className="mt-4 flex w-fit flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1"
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
const MemoTestCatalog = memo(TestCatalog);

function ArchiveManager({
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
          <h2 className="m-0 text-lg font-semibold text-slate-900">Архив</h2>
          <p className="mb-0 mt-1 text-sm text-slate-500">
            Архивированные материалы можно восстановить.
          </p>
        </div>
        <div
          aria-label="Содержимое архива"
          className="flex w-fit gap-1 rounded-xl border border-slate-200 bg-white p-1"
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
                  <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-violet-50 text-violet-700">
                    <ArchiveIcon aria-hidden="true" className="size-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <h3 className="m-0 break-words text-sm font-semibold text-slate-900">
                      {test.title}
                    </h3>
                    <p className="mb-0 mt-1 text-xs text-slate-500">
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
                <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-slate-100 text-slate-600">
                  <ArchiveIcon aria-hidden="true" className="size-4" />
                </span>
                <div className="min-w-0">
                  <h3 className="m-0 break-words text-sm font-semibold text-slate-900">
                    {session.testTitle}
                  </h3>
                  <p className="mb-0 mt-1 text-xs text-slate-500">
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

function ExamSectionCard({
  title,
  description,
  count,
  countLabel = "тестов",
  onClick,
}: {
  title: string;
  description: string;
  count: number;
  countLabel?: "тестов" | "сессий";
  onClick: () => void;
}) {
  return (
    <button
      className="group flex min-h-20 items-center gap-2.5 rounded-xl border border-slate-200 bg-white p-3 text-left transition hover:border-violet-300 hover:bg-violet-50/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-600"
      onClick={onClick}
      type="button"
    >
      <ClipboardCheck aria-hidden="true" className="size-4 shrink-0 text-violet-700" />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold text-slate-900">{title}</span>
        <span className="mt-0.5 block text-xs text-slate-500">{description}</span>
      </span>
      <span className="shrink-0 text-xs text-slate-500">
        {countLabel === "сессий" ? sessionCountTitle(count) : `${count} тестов`}
      </span>
      <ChevronRight
        aria-hidden="true"
        className="size-4 shrink-0 text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-violet-700"
      />
    </button>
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
          <h3 className="m-0 flex items-center gap-2 text-base font-semibold text-slate-900">
            <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-violet-500" />
            {title}
          </h3>
          <p className="mb-0 mt-1 text-sm text-slate-500">{description}</p>
        </div>
        {onCreate && (
          <Button className="h-9 shrink-0 gap-2 px-3 text-sm" onClick={onCreate}>
            <Plus aria-hidden="true" className="size-4" />
            Создать тест
          </Button>
        )}
      </div>
      {headerTools && <div className="border-t border-slate-100 pt-3">{headerTools}</div>}
    </header>
  );
  const testCards =
    tests.length === 0 ? (
      <p className="m-0 px-1 py-2 text-sm text-slate-500">В этом блоке пока нет тестов.</p>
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
      <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4">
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
  const [sourceTestId, setSourceTestId] = useState("");
  const [sourceTest, setSourceTest] = useState<Test | null>(null);
  const [loadError, setLoadError] = useState("");
  const [variantCount, setVariantCount] = useState(1);
  const [quotas, setQuotas] = useState<{ section: string; questionCount: number }[]>([]);
  const [sectionPage, setSectionPage] = useState(1);
  const [sectionPageSize, setSectionPageSize] = useState(10);
  const sourceIdsKey = sourceTests.map((test) => test.id.toString()).join(",");
  const sectionPools = sourceTest ? sectionQuestionPools(sourceTest) : [];
  const poolKey = sectionPools.map((pool) => `${pool.section}:${pool.available}`).join("\u0000");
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
  const selectedSummary = sourceTests.find((test) => test.id.toString() === sourceTestId);

  useEffect(() => {
    setSourceTestId((current) =>
      sourceTests.some((test) => test.id.toString() === current)
        ? current
        : (sourceTests[0]?.id.toString() ?? ""),
    );
  }, [sourceIdsKey]);

  useEffect(() => {
    let cancelled = false;
    setSourceTest(null);
    setLoadError("");
    if (!selectedSummary)
      return () => {
        cancelled = true;
      };
    void fetchTest(selectedSummary.id)
      .then((test) => {
        if (!cancelled) setSourceTest(test);
      })
      .catch((cause) => {
        if (!cancelled) setLoadError(errorMessage(cause));
      });
    return () => {
      cancelled = true;
    };
  }, [sourceTestId, sourceIdsKey]);

  useEffect(() => {
    setSectionPage(1);
    if (!sourceTest) {
      setQuotas([]);
      return;
    }
    setQuotas(initialSectionQuotaValues(sectionPools, undefined, totalAvailable));
  }, [sourceTest?.id, poolKey]);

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
    <Card className="gap-3 border border-violet-200 bg-white p-3.5 shadow-sm sm:p-4">
      <header>
        <h3 className="m-0 flex items-center gap-2 text-base font-semibold text-slate-900">
          <Shuffle aria-hidden="true" className="size-4 text-violet-700" />
          Формирование вариантов ГИА
        </h3>
        <p className="mb-0 mt-1 text-sm text-slate-500">
          Сначала сохраните варианты с выбранными разделами и числом вопросов. Затем выдайте каждый
          вариант отдельной сессией.
        </p>
      </header>
      {sourceTests.length === 0 ? (
        <p className="m-0 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600">
          Сначала создайте банк вопросов ГИА.
        </p>
      ) : (
        <form className="space-y-3" onSubmit={submit}>
          <div className="grid items-end gap-3 sm:grid-cols-[minmax(16rem,1fr)_10rem]">
            <Field label="Банк вопросов">
              <select
                className={inputClass}
                value={sourceTestId}
                onChange={(event) => setSourceTestId(event.target.value)}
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
            <p className="m-0 text-sm text-red-700" role="alert">
              {loadError}
            </p>
          )}
          {!loadError && !sourceTest && (
            <p className="m-0 text-sm text-slate-500">Загружаю банк вопросов…</p>
          )}
          {sourceTest && !hasCompleteSections && (
            <p className="m-0 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
              Перед формированием укажите раздел для каждого вопроса в банке.
            </p>
          )}
          {sourceTest && hasCompleteSections && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h4 className="m-0 text-sm font-semibold text-slate-800">
                  Вопросы из разделов на каждый вариант
                </h4>
                <span className="text-xs font-medium text-slate-600">
                  {totalQuestions} из {totalAvailable} вопросов
                </span>
              </div>
              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full min-w-[28rem] border-collapse text-left text-sm">
                  <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-600">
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
                        <tr className="border-t border-slate-100" key={pool.section}>
                          <th className="px-3 py-2 font-medium text-slate-800" scope="row">
                            {pool.label}
                          </th>
                          <td className="px-3 py-2 text-right text-slate-500">{pool.available}</td>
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
          <div className="flex justify-end border-t border-slate-100 pt-3">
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
    <Card className="gap-2.5 rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm">
      <header className="flex min-w-0 items-center gap-2.5">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-violet-50 text-violet-700">
          <ClipboardCheck aria-hidden="true" className="size-4" />
        </span>
        <h4 className="m-0 min-w-0 flex-1 break-words text-base font-semibold leading-5 text-slate-900">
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
        <span className={`${metadataChipClass} border-violet-200 bg-violet-50/80 text-violet-900`}>
          <span className="min-w-0 break-words">
            {disciplineTitle(test.discipline, test.subject)}
          </span>
        </span>
        <span className={`${metadataChipClass} border-blue-200 bg-blue-50/80 text-blue-900`}>
          {educationCourseTitle(test.course)}
        </span>
        {test.examKind !== ExamKind.GIA && (
          <span
            className={`${metadataChipClass} border-emerald-200 bg-emerald-50/80 text-emerald-950`}
          >
            <span className="min-w-0 break-words">
              {educationFacultyOptionLabels[test.faculty] ?? "Факультет не указан"}
            </span>
          </span>
        )}
      </div>
      <footer>
        <span className="inline-flex rounded-md bg-slate-100 px-2 py-1 text-xs font-medium text-slate-600">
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
  onEdit: () => void;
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
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-violet-50 text-violet-700">
            <ClipboardCheck aria-hidden="true" className="size-4" />
          </span>
          <div className="min-w-0">
            <span className="text-[10px] font-semibold uppercase tracking-wide text-violet-700">
              {testCategoryTitle(test.type, test.examKind)}
            </span>
            <h2 className="m-0 mt-0.5 break-words text-lg font-semibold leading-5 text-slate-900">
              {test.title}
            </h2>
            <p className="mb-0 mt-0.5 text-xs text-slate-500">
              Банк тестов · {questionCountTitle(test.questions.length)}
            </p>
          </div>
        </div>
        <CommonPopover
          items={[
            {
              label: "К банку",
              icon: <ArrowLeft aria-hidden="true" className="size-4" />,
              onClick: onBack,
            },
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
          ]}
        />
      </header>
      {exportError && (
        <p className="m-0 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
          {exportError}
        </p>
      )}

      <section
        className="flex flex-wrap items-baseline gap-x-4 gap-y-1 border-y border-slate-100 py-2 text-xs"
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
        <h3 className="m-0 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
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
          <h3 className="m-0 text-sm font-semibold text-slate-900">Вопросы</h3>
          <span className="shrink-0 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-slate-600">
            {questionCountTitle(test.questions.length)}
          </span>
        </div>
        <div className="space-y-2">
          {test.questions.map((question, index) => (
            <article
              key={question.id.toString()}
              className="border-b border-slate-100 py-2.5 last:border-0"
            >
              <div className="flex min-w-0 items-start gap-2">
                <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-violet-100 text-xs font-semibold text-violet-800 ring-1 ring-inset ring-violet-200">
                  {questionNumber(index, test.examKind === ExamKind.GIA)}
                </span>
                <div className="min-w-0 flex-1">
                  <h4 className="m-0 break-words pt-0.5 text-sm font-semibold leading-5 text-slate-900">
                    {question.prompt}
                  </h4>
                  {question.section.trim() && (
                    <span className="mt-1 inline-flex rounded-full bg-violet-50 px-2 py-0.5 text-[10px] font-medium text-violet-700">
                      {question.section}
                    </span>
                  )}
                </div>
              </div>
              <ul className="mb-0 mt-2 grid list-none gap-1 pl-0 sm:grid-cols-2">
                {question.options.map((option, optionIndex) => (
                  <li
                    key={option.id.toString()}
                    className={`flex min-h-9 min-w-0 items-center gap-2 rounded-lg px-2 py-1 text-sm ${option.isCorrect ? "bg-emerald-50/70 text-emerald-900" : "bg-slate-50 text-slate-700"}`}
                  >
                    <span
                      className={`grid size-6 shrink-0 place-items-center rounded-md text-[10px] font-semibold ${option.isCorrect ? "bg-white text-emerald-700" : "bg-slate-100 text-slate-500"}`}
                    >
                      {optionIndex + 1}
                    </span>
                    <span className="min-w-0 flex-1 break-words">{option.text}</span>
                    {option.isCorrect && (
                      <span className="ml-auto inline-flex shrink-0 items-center gap-1 rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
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
const MemoTestDetails = memo(TestDetails);

function TestDetailChip({ label, value }: { label: string; value: string }) {
  return (
    <p className="m-0 min-w-0 break-words text-xs">
      <span className="text-slate-500">{label}:</span>{" "}
      <span className="font-medium text-slate-800">{value}</span>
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
    emerald: "text-emerald-700",
    blue: "text-blue-700",
    amber: "text-amber-700",
  };
  return (
    <span className={`text-xs font-medium ${styles[tone]}`}>
      {label} от {value}%
    </span>
  );
}

function testRequiresSingleAnswer(type?: TestType, examKind?: ExamKind) {
  return type === TestType.EXAM && (examKind === ExamKind.GIA || examKind === ExamKind.PRE_EXAM);
}

function TestBuilder({
  category,
  initialTest,
  busy,
  onCancel,
  onCreate,
}: {
  category: TestCategory;
  initialTest?: Test;
  busy: boolean;
  onCancel: () => void;
  onCreate: (input: TestDraft) => Promise<void>;
}) {
  const isGia = category.type === TestType.EXAM && category.examKind === ExamKind.GIA;
  const singleCorrectAnswer = testRequiresSingleAnswer(category.type, category.examKind);
  const [title, setTitle] = useState(() => initialTest?.title ?? "");
  const [subject, setSubject] = useState(
    () =>
      initialTest?.subject ||
      disciplineTitle(initialTest?.discipline ?? TestDiscipline.UNSPECIFIED),
  );
  const [faculty, setFaculty] = useState<UserStudentFaculty | "">(() => initialTest?.faculty ?? "");
  const [course, setCourse] = useState<UserStudentCourse | "">(() => initialTest?.course ?? "");
  const selectedSpecialty = educationSpecialtyOptions.find((item) => item.facultyCode === faculty);
  const [excellentFromPercent, setExcellentFromPercent] = useState(
    () => initialTest?.excellentFromPercent ?? 90,
  );
  const [goodFromPercent, setGoodFromPercent] = useState(() => initialTest?.goodFromPercent ?? 80);
  const [satisfactoryFromPercent, setSatisfactoryFromPercent] = useState(
    () => initialTest?.satisfactoryFromPercent ?? 70,
  );
  const [gradeError, setGradeError] = useState("");
  const [importBusy, setImportBusy] = useState(false);
  const [importError, setImportError] = useState("");
  const [importWarnings, setImportWarnings] = useState<string[]>([]);
  const [importedQuestionCount, setImportedQuestionCount] = useState<number | null>(null);
  const [sectionError, setSectionError] = useState("");
  const [sectionNameError, setSectionNameError] = useState("");
  const [activeSectionId, setActiveSectionId] = useState<string | null>(null);
  const [builderTab, setBuilderTab] = useState<"sections" | "questions">("sections");
  const [sectionPage, setSectionPage] = useState(1);
  const [sectionPageSize, setSectionPageSize] = useState(25);
  const [questionPage, setQuestionPage] = useState(1);
  const [questionPageSize, setQuestionPageSize] = useState(10);
  const [sections, setSections] = useState(() => initialBuilderSections(initialTest));
  const [questions, setQuestions] = useState(() => initialBuilderQuestions(initialTest));
  const sectionImportInputRef = useRef<HTMLInputElement | null>(null);
  const nextDraftId = useRef(0);
  const createDraftId = useCallback(
    (kind: "section" | "question") => `new-${kind}-${nextDraftId.current++}`,
    [],
  );
  const disciplineOptionSet = new Set(
    educationDisciplineCatalog
      .filter(
        (entry) =>
          faculty !== "" &&
          course !== "" &&
          entry.facultyCode === faculty &&
          entry.course === course,
      )
      .map((entry) => entry.subject),
  );
  if (category.type === TestType.CURRENT && course === UserStudentCourse.FIRST)
    disciplineOptionSet.add("Анатомия");
  const disciplineOptions = [...disciplineOptionSet].sort((a, b) => a.localeCompare(b, "ru"));
  if (
    initialTest &&
    subject === initialTest.subject &&
    faculty === initialTest.faculty &&
    course === initialTest.course &&
    !disciplineOptions.includes(subject)
  )
    disciplineOptions.unshift(subject);

  const handleImportDocument = async (
    event: ChangeEvent<HTMLInputElement>,
    targetSectionId?: string,
  ) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setImportError("");
    setImportWarnings([]);
    setImportedQuestionCount(null);
    if (file.size > 20 * 1024 * 1024) {
      setImportError("Размер документа не должен превышать 20 МБ.");
      return;
    }
    setImportBusy(true);
    try {
      const imported = await importTestDocument(
        file.name,
        new Uint8Array(await file.arrayBuffer()),
        category.type,
      );
      const skippedEmpty =
        imported.questions.length -
        imported.questions.filter(
          (question) =>
            question.prompt.trim() &&
            question.options.filter((option) => option.text.trim()).length >= 2 &&
            question.options.some((option) => option.isCorrect && option.text.trim()),
        ).length;
      const importedQuestions = imported.questions.flatMap((question) => {
        const prompt = question.prompt.trim();
        const options = question.options
          .filter((option) => option.text.trim())
          .map((option) => ({ text: option.text.trim(), isCorrect: option.isCorrect }));
        if (!prompt || options.length < 2 || !options.some((option) => option.isCorrect)) return [];
        return [{ ...question, prompt, options, section: question.section.trim() || "Раздел 1" }];
      });
      if (!importedQuestions.length) {
        setImportError(
          "В документе не найдено вопросов с текстом, двумя ответами и отмеченным правильным ответом.",
        );
        return;
      }
      if (targetSectionId) {
        setQuestionPage(1);
        const importedQuestionDrafts = importedQuestions.map((question) => ({
          id: createDraftId("question"),
          prompt: question.prompt,
          sectionId: targetSectionId,
          imageFileIds: question.imageFileIds,
          imagePreviews: question.previewImages.map((image) =>
            bytesToDataURL(image.mimeType, image.content),
          ),
          options: question.options.map((option) => ({
            text: option.text,
            isCorrect: option.isCorrect,
          })),
        }));
        setQuestions((current) => [
          ...current.filter((question) => !isBlankQuestionDraft(question)),
          ...importedQuestionDrafts,
        ]);
        setActiveSectionId(targetSectionId);
      } else {
        setSectionPage(1);
        setQuestionPage(1);
        const sectionEntries = normalizeBuilderSectionNames(
          importedQuestions.map((question) => question.section),
        );
        const importSections = sectionEntries.map((section, index) => ({
          id: `import-section-${index}`,
          title: section.title,
        }));
        const sectionIds = new Map(
          sectionEntries.flatMap((section, index) =>
            section.sources.map((source) => [source, importSections[index].id] as const),
          ),
        );
        setSections(importSections);
        setQuestions(
          importedQuestions.map((question) => ({
            id: createDraftId("question"),
            prompt: question.prompt,
            sectionId: sectionIds.get(question.section.trim()) ?? importSections[0].id,
            imageFileIds: question.imageFileIds,
            imagePreviews: question.previewImages.map((image) =>
              bytesToDataURL(image.mimeType, image.content),
            ),
            options: question.options.map((option) => ({
              text: option.text,
              isCorrect: option.isCorrect,
            })),
          })),
        );
        setActiveSectionId(null);
      }
      setSectionError("");
      setImportedQuestionCount(importedQuestions.length);
      setImportWarnings(
        skippedEmpty
          ? [...imported.warnings, `Пропущено пустых или неполных вопросов: ${skippedEmpty}.`]
          : imported.warnings,
      );
      setTitle((current) => (current.trim() ? current : file.name.replace(/\.[^.]+$/, "")));
    } catch (cause) {
      setImportError(errorMessage(cause));
    } finally {
      setImportBusy(false);
    }
  };

  const addSection = () => {
    const id = createDraftId("section");
    setSections((current) => [...current, { id, title: nextBuilderSectionTitle(current) }]);
    setSectionPage(Math.max(1, Math.ceil((sections.length + 1) / sectionPageSize)));
    setQuestionPage(1);
    setActiveSectionId(id);
    setSectionError("");
    setSectionNameError("");
  };
  const removeSection = (sectionId: string) => {
    const section = sections.find((item) => item.id === sectionId);
    if (!section) return;
    const sectionQuestions = questions.filter((question) => question.sectionId === sectionId);
    const hasContent = sectionQuestions.some(
      (question) =>
        question.prompt.trim() ||
        question.imageFileIds.length > 0 ||
        question.imagePreviews.length > 0 ||
        question.options.some((option) => option.text.trim()),
    );
    if (
      hasContent &&
      !window.confirm(`Удалить раздел «${section.title.trim() || "Без названия"}» и его вопросы?`)
    )
      return;
    setSections((current) => current.filter((section) => section.id !== sectionId));
    setSectionPage((page) =>
      Math.min(page, Math.max(1, Math.ceil((sections.length - 1) / sectionPageSize))),
    );
    setQuestions((current) => current.filter((question) => question.sectionId !== sectionId));
    setActiveSectionId(null);
    setBuilderTab("sections");
    setSectionError("");
    setSectionNameError("");
  };
  const updateSectionTitle = (sectionId: string, title: string) => {
    setSections((current) =>
      current.map((section) => (section.id === sectionId ? { ...section, title } : section)),
    );
    const normalized = title.trim().toLocaleLowerCase("ru");
    setSectionNameError(
      !normalized
        ? "Название раздела не может быть пустым."
        : sections.some(
              (section) =>
                section.id !== sectionId &&
                section.title.trim().toLocaleLowerCase("ru") === normalized,
            )
          ? "Такое название уже есть у другого раздела."
          : "",
    );
  };
  const updateQuestion = useCallback(
    (questionId: string, patch: Partial<Omit<TestBuilderQuestionDraft, "id">>) =>
      setQuestions((current) =>
        current.map((question) =>
          question.id === questionId ? { ...question, ...patch } : question,
        ),
      ),
    [],
  );
  const uploadImage = useCallback(
    async (questionId: string, file: File) => {
      if (file.size > 5 * 1024 * 1024) throw new Error("Размер фото не должен превышать 5 МиБ.");
      const content = new Uint8Array(await file.arrayBuffer());
      const stored = await uploadTestImage(file.name, content, category.type);
      setQuestions((current) =>
        current.map((question) =>
          question.id === questionId
            ? {
                ...question,
                imageFileIds: [...question.imageFileIds, stored.id],
                imagePreviews: [
                  ...question.imagePreviews,
                  bytesToDataURL(stored.mimeType || file.type, content),
                ],
              }
            : question,
        ),
      );
    },
    [category.type],
  );
  const updateOption = useCallback(
    (questionId: string, optionIndex: number, text: string) =>
      setQuestions((current) =>
        current.map((question) =>
          question.id === questionId
            ? {
                ...question,
                options: question.options.map((option, j) =>
                  j === optionIndex ? { ...option, text } : option,
                ),
              }
            : question,
        ),
      ),
    [],
  );
  const shuffleSectionOptions = useCallback(
    (sectionId: string) =>
      setQuestions((current) =>
        current.map((question) => {
          if (question.sectionId !== sectionId || question.options.length < 2) return question;
          const options = [...question.options];
          for (let index = options.length - 1; index > 0; index -= 1) {
            const otherIndex = Math.floor(Math.random() * (index + 1));
            [options[index], options[otherIndex]] = [options[otherIndex], options[index]];
          }
          if (options.every((option, index) => option === question.options[index])) {
            const first = options.shift();
            if (first) options.push(first);
          }
          return { ...question, options };
        }),
      ),
    [],
  );
  const toggleCorrect = useCallback(
    (questionId: string, optionIndex: number) =>
      setQuestions((current) =>
        current.map((question) => {
          if (question.id !== questionId) return question;
          if (singleCorrectAnswer)
            return {
              ...question,
              options: question.options.map((option, j) => ({
                ...option,
                isCorrect: j === optionIndex,
              })),
            };
          if (
            question.options[optionIndex]?.isCorrect &&
            question.options.filter((option) => option.isCorrect).length === 1
          )
            return question;
          return {
            ...question,
            options: question.options.map((option, j) =>
              j === optionIndex ? { ...option, isCorrect: !option.isCorrect } : option,
            ),
          };
        }),
      ),
    [singleCorrectAnswer],
  );
  const addQuestion = useCallback(
    (sectionId: string) => {
      const sectionCount = questions.reduce(
        (count, question) => count + Number(question.sectionId === sectionId),
        0,
      );
      setQuestionPage(Math.floor(sectionCount / questionPageSize) + 1);
      const question: TestBuilderQuestionDraft = {
        id: createDraftId("question"),
        prompt: "",
        sectionId,
        imageFileIds: [],
        imagePreviews: [],
        options: [
          { text: "", isCorrect: true },
          { text: "", isCorrect: false },
        ],
      };
      setQuestions((current) => [...current, question]);
    },
    [createDraftId, questionPageSize, questions],
  );
  const openSection = (sectionId: string) => {
    setQuestionPage(1);
    setActiveSectionId(sectionId);
    setBuilderTab("questions");
    if (!questions.some((question) => question.sectionId === sectionId)) addQuestion(sectionId);
  };
  const addOption = useCallback(
    (questionId: string) =>
      setQuestions((current) =>
        current.map((question) =>
          question.id === questionId
            ? { ...question, options: [...question.options, { text: "", isCorrect: false }] }
            : question,
        ),
      ),
    [],
  );
  const removeQuestion = useCallback(
    (questionId: string) =>
      setQuestions((current) =>
        current.length > 1 ? current.filter((question) => question.id !== questionId) : current,
      ),
    [],
  );
  const removeOption = useCallback(
    (questionId: string, optionIndex: number) =>
      setQuestions((current) =>
        current.map((question) => {
          if (question.id !== questionId || question.options.length <= 2) return question;
          const removedCorrect = question.options[optionIndex]?.isCorrect;
          const options = question.options.filter((_, j) => j !== optionIndex);
          if (removedCorrect && !options.some((option) => option.isCorrect))
            options[0] = { ...options[0], isCorrect: true };
          return { ...question, options };
        }),
      ),
    [],
  );

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const testSubject = isGia ? (selectedSpecialty?.label ?? "") : subject;
    if (testSubject === "" || faculty === "" || course === "") return;
    if (excellentFromPercent <= goodFromPercent || goodFromPercent <= satisfactoryFromPercent) {
      setGradeError("Пороги должны идти по убыванию: отлично, хорошо, удовлетворительно.");
      return;
    }
    if (questions.length === 0) {
      setSectionError("Добавьте хотя бы один вопрос.");
      return;
    }
    const unnamedSection = sections.find((section) => !section.title.trim());
    if (unnamedSection) {
      setActiveSectionId(unnamedSection.id);
      setBuilderTab("questions");
      setSectionNameError("Укажите название для каждого раздела.");
      return;
    }
    const duplicateSection = sections.find((section, index) =>
      sections
        .slice(0, index)
        .some(
          (previous) =>
            previous.title.trim().toLocaleLowerCase("ru") ===
            section.title.trim().toLocaleLowerCase("ru"),
        ),
    );
    if (duplicateSection) {
      setActiveSectionId(duplicateSection.id);
      setBuilderTab("questions");
      setSectionNameError("Названия разделов должны отличаться.");
      return;
    }
    setSectionNameError("");
    const incompleteQuestion = questions.find(
      (question) =>
        !question.prompt.trim() ||
        question.options.some((option) => !option.text.trim()) ||
        !question.options.some((option) => option.isCorrect),
    );
    if (incompleteQuestion) {
      setActiveSectionId(incompleteQuestion.sectionId);
      setBuilderTab("questions");
      setSectionError(
        "Заполните текст вопроса и варианты ответа, затем отметьте правильный ответ.",
      );
      return;
    }
    setSectionError("");
    setGradeError("");
    void onCreate({
      title: title.trim(),
      subject: testSubject,
      discipline: isGia ? TestDiscipline.UNSPECIFIED : testDisciplineCode(subject),
      faculty,
      course,
      ...category,
      excellentFromPercent,
      goodFromPercent,
      satisfactoryFromPercent,
      questions: questions.map((question) => ({
        prompt: question.prompt.trim(),
        section: sections.find((section) => section.id === question.sectionId)?.title.trim() ?? "",
        imageFileIds: question.imageFileIds,
        options: question.options.map((option) => ({
          text: option.text.trim(),
          isCorrect: option.isCorrect,
        })),
      })),
    });
  };
  const activeSection = sections.find((section) => section.id === activeSectionId) ?? null;
  const activeSectionTitle =
    activeSection?.title.trim() || (sections.length === 1 ? "Раздел 1" : "Без раздела");
  const sectionQuestionCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const question of questions)
      counts.set(question.sectionId, (counts.get(question.sectionId) ?? 0) + 1);
    return counts;
  }, [questions]);
  const sectionPageCount = Math.max(1, Math.ceil(sections.length / sectionPageSize));
  const currentSectionPage = Math.min(sectionPage, sectionPageCount);
  const visibleSections = sections.slice(
    (currentSectionPage - 1) * sectionPageSize,
    currentSectionPage * sectionPageSize,
  );
  const activeSectionQuestions = useMemo(
    () =>
      activeSection ? questions.filter((question) => question.sectionId === activeSection.id) : [],
    [activeSection?.id, questions],
  );
  const questionPageCount = Math.max(
    1,
    Math.ceil(activeSectionQuestions.length / questionPageSize),
  );
  const currentQuestionPage = Math.min(questionPage, questionPageCount);
  const questionPageOffset = (currentQuestionPage - 1) * questionPageSize;
  const visibleQuestions = activeSectionQuestions.slice(
    questionPageOffset,
    questionPageOffset + questionPageSize,
  );
  const handleRemoveQuestion = (questionId: string) => {
    const removesQuestion =
      questions.length > 1 && activeSectionQuestions.some((question) => question.id === questionId);
    const remaining = activeSectionQuestions.length - Number(removesQuestion);
    const pageCount = Math.max(1, Math.ceil(remaining / questionPageSize));
    setQuestionPage((page) => Math.min(page, pageCount));
    removeQuestion(questionId);
  };
  const canRemoveActiveSection = activeSection !== null;

  return (
    <Card className="w-full p-3.5 sm:p-4">
      <form className="space-y-4" onSubmit={submit}>
        <header className="flex items-start justify-between gap-3">
          <div>
            <h2 className="m-0 text-lg font-semibold text-slate-900">
              {initialTest
                ? "Редактирование теста"
                : category.type === TestType.CURRENT
                  ? "Новый тест текущего контроля"
                  : `Новый экзаменационный тест · ${examKindTitle(category.examKind)}`}
            </h2>
          </div>
          <Button
            aria-label="Назад к выбору теста"
            className="shrink-0 gap-2"
            type="button"
            variant="outline"
            onClick={onCancel}
          >
            <ArrowLeft aria-hidden="true" className="size-4" />
            Назад
          </Button>
        </header>
        <div className={`grid gap-3 ${isGia ? "sm:grid-cols-2 lg:grid-cols-3" : "sm:grid-cols-2"}`}>
          <Field label="Название">
            <input
              className={inputClass}
              required
              maxLength={180}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder={
                isGia ? "Например, ГИА: Педиатрия" : "Например, Анатомия: контрольная работа"
              }
            />
          </Field>
          {isGia ? (
            <Field label="Специальность">
              <select
                className={inputClass}
                required
                value={faculty}
                onChange={(event) => {
                  setFaculty(
                    event.target.value === ""
                      ? ""
                      : (Number(event.target.value) as UserStudentFaculty),
                  );
                  setCourse("");
                  setSubject("");
                }}
              >
                <option value="">Выберите специальность</option>
                {educationSpecialtyOptions.map((item) => (
                  <option key={item.facultyCode} value={item.facultyCode}>
                    {item.label}
                  </option>
                ))}
              </select>
            </Field>
          ) : (
            <Field label="Факультет">
              <select
                className={inputClass}
                required
                value={faculty}
                onChange={(event) => {
                  setFaculty(
                    event.target.value === ""
                      ? ""
                      : (Number(event.target.value) as UserStudentFaculty),
                  );
                  setCourse("");
                  setSubject("");
                }}
              >
                <option value="">Выберите факультет</option>
                {educationFacultyOptions.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <Field label="Курс">
            <select
              className={inputClass}
              required
              disabled={faculty === ""}
              value={course}
              onChange={(event) => {
                const nextCourse =
                  event.target.value === ""
                    ? ""
                    : (Number(event.target.value) as UserStudentCourse);
                setCourse(nextCourse);
                if (
                  subject &&
                  !educationDisciplineCatalog.some(
                    (entry) =>
                      entry.facultyCode === faculty &&
                      entry.course === nextCourse &&
                      entry.subject === subject,
                  )
                )
                  setSubject("");
              }}
            >
              <option value="">Выберите курс</option>
              {(faculty === "" ? [] : (educationCoursesByFaculty[faculty] ?? [])).map((value) => (
                <option key={value} value={value}>
                  {educationCourseTitle(value)}
                </option>
              ))}
            </select>
          </Field>
          {!isGia && (
            <Field label="Дисциплина">
              <select
                className={inputClass}
                required
                disabled={faculty === "" || course === ""}
                value={subject}
                onChange={(event) => setSubject(event.target.value)}
              >
                <option value="">
                  {faculty === ""
                    ? "Сначала выберите факультет"
                    : course === ""
                      ? "Сначала выберите курс"
                      : "Выберите дисциплину"}
                </option>
                {disciplineOptions.map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            </Field>
          )}
        </div>
        <section className="space-y-2 border-t border-slate-100 pt-3">
          <header>
            <h3 className="m-0 text-sm font-semibold text-slate-800">Пороги оценок</h3>
            <p className="mb-0 mt-1 text-xs text-slate-500">
              Минимальный процент правильных ответов для каждой оценки.
            </p>
          </header>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Отлично, от %">
              <input
                className={inputClass}
                type="number"
                min={1}
                max={100}
                required
                value={excellentFromPercent}
                onChange={(event) => setExcellentFromPercent(Number(event.target.value))}
              />
            </Field>
            <Field label="Хорошо, от %">
              <input
                className={inputClass}
                type="number"
                min={1}
                max={100}
                required
                value={goodFromPercent}
                onChange={(event) => setGoodFromPercent(Number(event.target.value))}
              />
            </Field>
            <Field label="Удовлетворительно, от %">
              <input
                className={inputClass}
                type="number"
                min={1}
                max={100}
                required
                value={satisfactoryFromPercent}
                onChange={(event) => setSatisfactoryFromPercent(Number(event.target.value))}
              />
            </Field>
          </div>
          {gradeError && (
            <p className="m-0 text-sm text-red-700" role="alert">
              {gradeError}
            </p>
          )}
        </section>
        <section
          className="space-y-4"
          aria-label={
            builderTab === "questions" && activeSection
              ? `Вопросы раздела ${activeSectionTitle}`
              : "Разделы теста"
          }
        >
          <div
            aria-label="Разделы банка"
            className="flex w-fit flex-wrap gap-1 rounded-lg border border-slate-200 bg-white p-1"
            role="tablist"
          >
            <TabButton
              active={builderTab === "sections"}
              onClick={() => {
                setBuilderTab("sections");
                setActiveSectionId(null);
              }}
            >
              Разделы
            </TabButton>
            <TabButton
              active={builderTab === "questions"}
              disabled={!activeSectionId}
              onClick={() => {
                if (activeSectionId) openSection(activeSectionId);
              }}
            >
              Вопросы
            </TabButton>
          </div>
          {builderTab !== "questions" || !activeSection ? (
            <>
              <header className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="m-0 text-sm font-semibold text-slate-800">
                    {category.examKind === ExamKind.GIA ? "Структура ГИА" : "Разделы теста"}
                  </h3>
                  <p className="mb-0 mt-1 text-xs text-slate-500">
                    Откройте раздел, чтобы добавить в него вопросы и ответы.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button className="h-9" type="button" variant="outline" onClick={addSection}>
                    <Plus className="size-4" />
                    Добавить раздел
                  </Button>
                  <label
                    className={`inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 ${importBusy ? "pointer-events-none opacity-60" : ""}`}
                  >
                    <input
                      accept=".txt,.docx"
                      className="sr-only"
                      disabled={importBusy}
                      onChange={(event) => void handleImportDocument(event)}
                      type="file"
                    />
                    <BookOpen aria-hidden="true" className="size-4" />
                    {importBusy ? "Импортирую…" : "Импортировать документ"}
                  </label>
                </div>
              </header>
              {importError && (
                <p className="m-0 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
                  {importError}
                </p>
              )}
              {importedQuestionCount !== null && (
                <p
                  className="m-0 rounded-lg bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-800"
                  role="status"
                >
                  Документ загружен: 1 тест, {questionCountTitle(importedQuestionCount)}.
                </p>
              )}
              {importWarnings.length > 0 && (
                <div
                  className="space-y-1 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900"
                  role="status"
                >
                  {importWarnings.map((warning, index) => (
                    <p className="m-0" key={index}>
                      {warning}
                    </p>
                  ))}
                </div>
              )}
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {visibleSections.map((section) => {
                  const questionCount = sectionQuestionCounts.get(section.id) ?? 0;
                  const title =
                    section.title.trim() || (sections.length === 1 ? "Раздел 1" : "Без раздела");
                  return (
                    <button
                      className="group flex min-h-24 items-center gap-3 rounded-xl border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:border-violet-300 hover:bg-violet-50/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-600"
                      key={section.id}
                      onClick={() => openSection(section.id)}
                      type="button"
                    >
                      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-violet-50 text-violet-700">
                        <BookOpen aria-hidden="true" className="size-5" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block font-semibold text-slate-900">{title}</span>
                        <span className="mt-0.5 block text-sm text-slate-500">
                          {questionCountTitle(questionCount)}
                        </span>
                      </span>
                      <ChevronRight
                        aria-hidden="true"
                        className="size-4 shrink-0 text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-violet-700"
                      />
                    </button>
                  );
                })}
              </div>
              {sections.length > sectionPageSize && (
                <Pagination
                  page={currentSectionPage}
                  pageCount={sectionPageCount}
                  pageSize={sectionPageSize}
                  totalItems={sections.length}
                  onPageChange={setSectionPage}
                  onPageSizeChange={(size) => {
                    setSectionPageSize(size);
                    setSectionPage(1);
                  }}
                />
              )}
              {sectionError && (
                <p className="m-0 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
                  {sectionError}
                </p>
              )}
            </>
          ) : (
            <div className="space-y-4">
              <header className="flex flex-wrap items-end gap-3">
                <Button
                  className="h-10 shrink-0 gap-2 px-3 text-sm"
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setActiveSectionId(null);
                    setBuilderTab("sections");
                  }}
                >
                  <ChevronLeft aria-hidden="true" className="size-4" />К разделам
                </Button>
                <div className="min-w-[220px] flex-1 space-y-1">
                  <label
                    className="flex items-center justify-between gap-3 text-xs font-medium text-slate-600"
                    htmlFor={`section-title-${activeSection.id}`}
                  >
                    <span>Название раздела</span>
                    <span className="shrink-0 text-[11px] font-normal text-slate-500">
                      {questionCountTitle(activeSectionQuestions.length)}
                    </span>
                  </label>
                  <input
                    aria-describedby={
                      sectionNameError ? `section-title-error-${activeSection.id}` : undefined
                    }
                    aria-invalid={Boolean(sectionNameError)}
                    className={`${inputClass} h-10 w-full text-sm font-semibold`}
                    id={`section-title-${activeSection.id}`}
                    maxLength={120}
                    required
                    value={activeSection.title}
                    onChange={(event) => updateSectionTitle(activeSection.id, event.target.value)}
                  />
                </div>
                <input
                  ref={sectionImportInputRef}
                  accept=".txt,.docx"
                  className="sr-only"
                  disabled={importBusy}
                  onChange={(event) => void handleImportDocument(event, activeSection.id)}
                  type="file"
                />
                <div className="flex h-10 shrink-0 items-center">
                  <CommonPopover
                    items={[
                      {
                        label: importBusy ? "Импортирую…" : "Импорт вопросов",
                        icon: <BookOpen aria-hidden="true" className="size-4" />,
                        disabled: importBusy,
                        onClick: () => sectionImportInputRef.current?.click(),
                      },
                      {
                        label: "Добавить вопрос",
                        icon: <Plus aria-hidden="true" className="size-4" />,
                        onClick: () => addQuestion(activeSection.id),
                      },
                      {
                        label: "Перемешать ответы раздела",
                        icon: <Shuffle aria-hidden="true" className="size-4" />,
                        disabled: !activeSectionQuestions.some(
                          (question) => question.options.length > 1,
                        ),
                        onClick: () => shuffleSectionOptions(activeSection.id),
                      },
                      {
                        label: "Удалить раздел",
                        icon: <X aria-hidden="true" className="size-4" />,
                        style: "text-red-700 focus:bg-red-50 focus:text-red-800",
                        disabled: !canRemoveActiveSection,
                        onClick: () => removeSection(activeSection.id),
                      },
                    ]}
                  />
                </div>
              </header>
              {sectionNameError && (
                <p
                  className="m-0 text-sm text-red-700"
                  id={`section-title-error-${activeSection.id}`}
                  role="alert"
                >
                  {sectionNameError}
                </p>
              )}
              {importError && (
                <p className="m-0 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
                  {importError}
                </p>
              )}
              {importedQuestionCount !== null && (
                <p
                  className="m-0 rounded-lg bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-800"
                  role="status"
                >
                  Импортировано вопросов: {questionCountTitle(importedQuestionCount)}.
                </p>
              )}
              {importWarnings.length > 0 && (
                <div
                  className="space-y-1 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900"
                  role="status"
                >
                  {importWarnings.map((warning, index) => (
                    <p className="m-0" key={index}>
                      {warning}
                    </p>
                  ))}
                </div>
              )}
              {sectionError && (
                <p className="m-0 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
                  {sectionError}
                </p>
              )}
              {activeSectionQuestions.length === 0 ? (
                <p className="m-0 rounded-lg bg-white px-3 py-3 text-sm text-slate-500">
                  В этом разделе пока нет вопросов. Добавьте первый вопрос.
                </p>
              ) : (
                <div className="space-y-3">
                  {visibleQuestions.map((question, pageIndex) => (
                    <MemoTestQuestionEditor
                      key={question.id}
                      question={question}
                      number={questionNumber(questionPageOffset + pageIndex, isGia)}
                      singleAnswer={singleCorrectAnswer}
                      canRemoveQuestion={questions.length > 1}
                      onUpdateQuestion={updateQuestion}
                      onToggleCorrect={toggleCorrect}
                      onUpdateOption={updateOption}
                      onRemoveOption={removeOption}
                      onAddOption={addOption}
                      onRemoveQuestion={handleRemoveQuestion}
                      onUploadImage={uploadImage}
                      onRemoveImage={(questionId, imageIndex) =>
                        updateQuestion(questionId, {
                          imageFileIds: question.imageFileIds.filter((_, i) => i !== imageIndex),
                          imagePreviews: question.imagePreviews.filter((_, i) => i !== imageIndex),
                        })
                      }
                    />
                  ))}
                </div>
              )}
              {activeSectionQuestions.length > questionPageSize && (
                <Pagination
                  page={currentQuestionPage}
                  pageCount={questionPageCount}
                  pageSize={questionPageSize}
                  totalItems={activeSectionQuestions.length}
                  onPageChange={setQuestionPage}
                  onPageSizeChange={(size) => {
                    setQuestionPageSize(size);
                    setQuestionPage(1);
                  }}
                />
              )}
            </div>
          )}
        </section>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-4">
          <span className="text-sm text-slate-500">
            Всего вопросов: {questionCountTitle(questions.length)}
          </span>
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={onCancel}>
              Отмена
            </Button>
            <Button className="bg-blue-700 text-white hover:bg-blue-800" disabled={busy}>
              {busy ? "Сохраняю…" : initialTest ? "Сохранить изменения" : "Сохранить тест"}
            </Button>
          </div>
        </div>
      </form>
    </Card>
  );
}

const MemoTestQuestionEditor = memo(function TestQuestionEditor({
  question,
  number,
  singleAnswer,
  canRemoveQuestion,
  onUpdateQuestion,
  onToggleCorrect,
  onUpdateOption,
  onRemoveOption,
  onAddOption,
  onRemoveQuestion,
  onUploadImage,
  onRemoveImage,
}: {
  question: TestBuilderQuestionDraft;
  number: string;
  singleAnswer: boolean;
  canRemoveQuestion: boolean;
  onUpdateQuestion: (
    questionId: string,
    patch: Partial<Omit<TestBuilderQuestionDraft, "id">>,
  ) => void;
  onToggleCorrect: (questionId: string, optionIndex: number) => void;
  onUpdateOption: (questionId: string, optionIndex: number, text: string) => void;
  onRemoveOption: (questionId: string, optionIndex: number) => void;
  onAddOption: (questionId: string) => void;
  onRemoveQuestion: (questionId: string) => void;
  onUploadImage: (questionId: string, file: File) => Promise<void>;
  onRemoveImage: (questionId: string, imageIndex: number) => void;
}) {
  const [uploadingImage, setUploadingImage] = useState(false);
  const [imageError, setImageError] = useState("");
  return (
    <article className="rounded-lg border border-slate-200 bg-white p-3 sm:p-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h4 className="m-0 text-sm font-semibold text-slate-800">Вопрос {number}</h4>
        <Button
          className="h-8 px-2 text-slate-500"
          variant="ghost"
          type="button"
          onClick={() => onRemoveQuestion(question.id)}
          disabled={!canRemoveQuestion}
        >
          Удалить
        </Button>
      </div>
      <Field label="Текст вопроса">
        <textarea
          className={`${inputClass} h-auto min-h-20 resize-y py-2`}
          required
          value={question.prompt}
          onChange={(event) => onUpdateQuestion(question.id, { prompt: event.target.value })}
        />
      </Field>
      <div className="mt-3 space-y-2">
        <label className="block text-xs font-medium text-slate-600">Фото к вопросу</label>
        <input
          accept="image/jpeg,image/png,image/gif,image/webp"
          className="block w-full text-sm text-slate-600 file:mr-3 file:rounded-md file:border-0 file:bg-blue-50 file:px-3 file:py-2 file:text-xs file:font-semibold file:text-blue-700"
          disabled={uploadingImage}
          onChange={async (event) => {
            const input = event.currentTarget;
            const file = input.files?.[0];
            input.value = "";
            if (!file) return;
            setUploadingImage(true);
            setImageError("");
            try {
              await onUploadImage(question.id, file);
            } catch (cause) {
              setImageError(errorMessage(cause));
            } finally {
              setUploadingImage(false);
            }
          }}
          type="file"
        />
        {question.imageFileIds.length > 0 && (
          <p className="m-0 text-xs text-slate-500">
            Сохранено в Files: {question.imageFileIds.length} фото
          </p>
        )}
        {question.imageFileIds.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {question.imageFileIds.map((id, index) => (
              <div className="relative" key={id.toString()}>
                {question.imagePreviews[index] ? (
                  <img
                    alt={`Иллюстрация к вопросу ${number}`}
                    className="h-24 max-w-48 rounded-md border border-slate-200 object-contain"
                    src={question.imagePreviews[index]}
                  />
                ) : (
                  <div className="grid h-24 min-w-32 place-items-center rounded-md border border-slate-200 bg-slate-50 px-3 text-xs text-slate-500">
                    Фото из Files
                  </div>
                )}
                <button
                  aria-label="Удалить фото из вопроса"
                  className="absolute -right-2 -top-2 grid size-6 place-items-center rounded-full bg-white text-slate-600 shadow ring-1 ring-slate-200"
                  onClick={() => onRemoveImage(question.id, index)}
                  type="button"
                >
                  <X className="size-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
        {imageError && (
          <p className="m-0 text-xs text-red-700" role="alert">
            {imageError}
          </p>
        )}
        <p className="m-0 text-[11px] text-slate-500">
          JPEG, PNG, GIF или WebP, до 5 МиБ. Files проверит содержимое изображения.
        </p>
      </div>
      <fieldset className="mt-4 space-y-2">
        <legend className="sr-only">Варианты ответа</legend>
        {question.options.map((option, optionIndex) => (
          <div className="flex items-center gap-2" key={optionIndex}>
            <input
              aria-label={`Вариант ${optionIndex + 1} правильный`}
              checked={option.isCorrect}
              className="size-4 accent-blue-700"
              name={singleAnswer ? `correct-answer-${question.id}` : undefined}
              onChange={() => onToggleCorrect(question.id, optionIndex)}
              type={singleAnswer ? "radio" : "checkbox"}
            />
            <input
              className={`${inputClass} flex-1`}
              required
              value={option.text}
              onChange={(event) => onUpdateOption(question.id, optionIndex, event.target.value)}
              placeholder={`Вариант ${optionIndex + 1}`}
            />
            <Button
              aria-label={`Удалить вариант ${optionIndex + 1}`}
              className="size-8 p-0 text-slate-500"
              disabled={question.options.length <= 2}
              type="button"
              variant="ghost"
              onClick={() => onRemoveOption(question.id, optionIndex)}
            >
              <X className="size-4" />
            </Button>
          </div>
        ))}
        <Button
          className="h-8 px-2 text-blue-700"
          type="button"
          variant="ghost"
          onClick={() => onAddOption(question.id)}
        >
          <Plus className="size-4" />
          Добавить вариант
        </Button>
      </fieldset>
    </article>
  );
});

function normalizeBuilderSectionNames(names: string[]) {
  const uniqueNames = [...new Set(names.map((name) => name.trim()))];
  if (uniqueNames.length === 0) uniqueNames.push("");
  const usedTitles = new Set(
    uniqueNames.filter(Boolean).map((name) => name.toLocaleLowerCase("ru")),
  );
  const entries: { sources: string[]; title: string }[] = [];
  let nextNumber = 1;
  for (const source of uniqueNames) {
    if (source) {
      const existing = entries.find(
        (entry) => entry.title.toLocaleLowerCase("ru") === source.toLocaleLowerCase("ru"),
      );
      if (existing) existing.sources.push(source);
      else entries.push({ sources: [source], title: source });
      continue;
    }
    while (usedTitles.has(`раздел ${nextNumber}`)) nextNumber += 1;
    const title = `Раздел ${nextNumber++}`;
    usedTitles.add(title.toLocaleLowerCase("ru"));
    entries.push({ sources: [source], title });
  }
  return entries;
}

function isBlankQuestionDraft(question: TestBuilderQuestionDraft) {
  return (
    !question.prompt.trim() &&
    question.imageFileIds.length === 0 &&
    question.options.every((option) => !option.text.trim())
  );
}

function nextBuilderSectionTitle(sections: TestBuilderSectionDraft[]) {
  const used = new Set(sections.map((section) => section.title.trim().toLocaleLowerCase("ru")));
  let number = 1;
  while (used.has(`раздел ${number}`)) number += 1;
  return `Раздел ${number}`;
}

function initialBuilderSections(test?: Test): TestBuilderSectionDraft[] {
  return normalizeBuilderSectionNames(
    (test?.questions ?? []).map((question) => question.section),
  ).map(({ title }, index) => ({ id: `section-${index}`, title }));
}

function initialBuilderQuestions(test?: Test): TestBuilderQuestionDraft[] {
  const sectionIds = new Map(
    normalizeBuilderSectionNames(
      (test?.questions ?? []).map((question) => question.section),
    ).flatMap((section, index) =>
      section.sources.map((source) => [source, `section-${index}`] as const),
    ),
  );
  if (!test?.questions.length) return [];
  return test.questions.map((question, index) => ({
    id: `question-${index}`,
    prompt: question.prompt,
    sectionId: sectionIds.get(question.section.trim()) ?? "section-0",
    imageFileIds: question.imageFileIds,
    imagePreviews: [],
    options: question.options.map((option) => ({ text: option.text, isCorrect: option.isCorrect })),
  }));
}

function bytesToDataURL(mimeType: string, bytes: Uint8Array) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(
      ...bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length)),
    );
  }
  return `data:${mimeType || "application/octet-stream"};base64,${btoa(binary)}`;
}

function SessionIssueForm({
  test,
  initialSession,
  busy,
  onCancel,
  onIssue,
  onUpdate,
}: {
  test: TestSummary | Test;
  initialSession?: TestSession;
  busy: boolean;
  onCancel: () => void;
  onIssue: (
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
  onUpdate?: (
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
  ) => Promise<void>;
}) {
  const listStudentGroups = useUserProvider((state) => state.listStudentGroups);
  const searchStudentProfiles = useUserProvider((state) => state.searchStudentProfiles);
  const isExam = test.type === TestType.EXAM;
  const testQuestionCount = "questions" in test ? test.questions.length : test.questionCount;
  const sectionPools = sectionQuestionPools(test);
  const isGiaVariant =
    test.type === TestType.EXAM &&
    test.examKind === ExamKind.GIA &&
    "variantSourceTestId" in test &&
    test.variantSourceTestId > 0n;
  const sectionedTest =
    test.type === TestType.EXAM &&
    test.examKind === ExamKind.GIA &&
    !isGiaVariant &&
    Boolean(initialSession) &&
    sectionPools.some((pool) => pool.section !== "");
  const initialOpen = timestampDate(initialSession?.opensAt);
  const initialClose = timestampDate(initialSession?.closesAt);
  const [mode, setMode] = useState<SessionMode>(
    initialSession?.mode ?? (isExam ? SessionMode.SUPERVISED : SessionMode.SELF),
  );
  const initialHasWindow = initialSession?.mode === SessionMode.SUPERVISED;
  const [targetScope, setTargetScope] = useState<SessionScope>(
    initialSession?.targetScope ?? SessionScope.UNSPECIFIED,
  );
  const [durationMinutes, setDurationMinutes] = useState(initialSession?.durationMinutes ?? 20);
  const [questionCount, setQuestionCount] = useState(
    initialSession?.questionCount ?? testQuestionCount,
  );
  const [sectionQuotas, setSectionQuotas] = useState(() =>
    sectionedTest
      ? initialSectionQuotaValues(
          sectionPools,
          initialSession?.sectionQuotas,
          initialSession?.questionCount ?? testQuestionCount,
        )
      : [],
  );
  const sectionQuotaTotal = sectionQuotas.reduce((total, quota) => total + quota.questionCount, 0);
  const effectiveQuestionCount = sectionedTest
    ? sectionQuotaTotal
    : isGiaVariant
      ? testQuestionCount
      : questionCount;
  const sectionQuotaInputs = sectionedTest ? sectionQuotas : [];
  const [showResult, setShowResult] = useState(
    () => isExam && (initialSession?.showResult ?? true),
  );
  const [sessionDate, setSessionDate] = useState(
    initialHasWindow && initialOpen ? dateInputValue(initialOpen) : "",
  );
  const [openingTime, setOpeningTime] = useState(
    initialHasWindow && initialOpen ? timeInputValue(initialOpen) : "",
  );
  const [closingTime, setClosingTime] = useState(
    initialHasWindow && initialClose ? timeInputValue(initialClose) : "",
  );
  const [status, setStatus] = useState<SessionStatus>(initialSession?.status ?? SessionStatus.OPEN);
  const [availableGroups, setAvailableGroups] = useState<string[]>([]);
  const [selectedGroups, setSelectedGroups] = useState<string[]>(
    initialSession?.targets.map((target) => target.groupCode) ?? [],
  );
  const initialStudents = initialSession?.students.length
    ? initialSession.students
    : initialSession?.student
      ? [initialSession.student]
      : [];
  const [selectedStudents, setSelectedStudents] = useState<SessionStudentTarget[]>(initialStudents);
  const [studentSearchQuery, setStudentSearchQuery] = useState("");
  const [studentSearchGroup, setStudentSearchGroup] = useState("");
  const [studentResults, setStudentResults] = useState<SessionStudentTarget[]>([]);
  const [studentSearchBusy, setStudentSearchBusy] = useState(false);
  const [studentSearchError, setStudentSearchError] = useState("");
  const [groupsLoading, setGroupsLoading] = useState(false);
  const [groupsError, setGroupsError] = useState("");
  const hasAudience =
    targetScope === SessionScope.COURSE ||
    (targetScope === SessionScope.GROUPS && selectedGroups.length > 0) ||
    (targetScope === SessionScope.STUDENT && selectedStudents.length > 0);
  const validTargetSelection = hasAudience;
  const needsAvailabilityWindow = isExam || mode === SessionMode.SUPERVISED;
  const opensAt = needsAvailabilityWindow ? localDateTimeValue(sessionDate, openingTime) : null;
  const closesAt = needsAvailabilityWindow ? localDateTimeValue(sessionDate, closingTime) : null;
  const validWindow =
    !needsAvailabilityWindow ||
    Boolean(
      opensAt &&
      closesAt &&
      opensAt < closesAt &&
      (status === SessionStatus.CLOSED || closesAt > new Date()),
    );
  const validQuestionCount =
    Number.isInteger(effectiveQuestionCount) &&
    effectiveQuestionCount >= 1 &&
    effectiveQuestionCount <= testQuestionCount &&
    (!sectionedTest || sectionQuotaTotal === questionCount);
  const canShowOpening = validTargetSelection && needsAvailabilityWindow && Boolean(sessionDate);
  const canShowClosing = canShowOpening && Boolean(openingTime);
  const canShowAttemptSettings =
    validTargetSelection &&
    (!needsAvailabilityWindow || Boolean(sessionDate && openingTime && closingTime));

  const searchStudents = async () => {
    setStudentSearchError("");
    setStudentSearchBusy(true);
    try {
      const response = await searchStudentProfiles(
        studentSearchQuery.trim(),
        Number(test.faculty),
        studentSearchGroup,
      );
      const candidates = response.students.flatMap((profile) => {
        const student = profile.student;
        const user = profile.user;
        if (
          !student ||
          !user ||
          student.status !== UserStudentStatus.STUDYING ||
          Number(student.course) !== Number(test.course) ||
          !student.recordBook
        )
          return [];
        return [
          create(SessionStudentTargetSchema, {
            userId: student.userId,
            fullName: [user.lastName, user.firstName, user.patronymic ?? ""]
              .filter(Boolean)
              .join(" "),
            recordBook: student.recordBook,
            groupCode: student.group,
            faculty: student.faculty || educationFacultyOptionLabels[student.facultyCode] || "",
            facultyCode: student.facultyCode,
            course: student.course,
            educationForm: "",
            admissionYear: student.admissionYear,
          }),
        ];
      });
      setStudentResults(candidates);
    } catch (cause) {
      setStudentResults([]);
      setStudentSearchError(errorMessage(cause));
    } finally {
      setStudentSearchBusy(false);
    }
  };

  useEffect(() => {
    if (targetScope !== SessionScope.GROUPS && targetScope !== SessionScope.STUDENT) return;
    let cancelled = false;
    setGroupsLoading(true);
    setGroupsError("");
    setAvailableGroups([]);
    void listStudentGroups(test.faculty, test.course)
      .then((groups) => {
        if (!cancelled)
          setAvailableGroups([
            ...new Set([
              ...groups,
              ...(initialSession?.targets.map((target) => target.groupCode) ?? []),
            ]),
          ]);
      })
      .catch((cause) => {
        if (!cancelled) setGroupsError(errorMessage(cause));
      })
      .finally(() => {
        if (!cancelled) setGroupsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [targetScope, test.faculty, test.course, listStudentGroups, initialSession]);

  const changeMode = (nextMode: SessionMode) => {
    setMode(nextMode);
    setSessionDate("");
    setOpeningTime("");
    setClosingTime("");
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!validWindow || !validQuestionCount || !validTargetSelection || groupsLoading) return;
    const targets =
      targetScope === SessionScope.GROUPS
        ? selectedGroups.map((groupCode) => {
            const previous = initialSession?.targets.find(
              (target) => target.groupCode === groupCode,
            );
            return {
              groupCode,
              faculty: previous?.faculty || educationFacultyOptionLabels[test.faculty] || "",
              specialty: previous?.specialty ?? "",
              discipline: previous?.discipline || disciplineTitle(test.discipline, test.subject),
              semester: previous?.semester ?? "",
            };
          })
        : [];
    const studentRecordBooks =
      targetScope === SessionScope.STUDENT
        ? selectedStudents.map((student) => student.recordBook)
        : [];
    if (initialSession && onUpdate) {
      void onUpdate(
        initialSession.id,
        mode,
        targetScope,
        targets,
        durationMinutes,
        effectiveQuestionCount,
        opensAt,
        closesAt,
        status,
        showResult,
        studentRecordBooks,
        sectionQuotaInputs,
      );
    } else if ("questions" in test) {
      void onIssue(
        test,
        mode,
        targetScope,
        targets,
        durationMinutes,
        effectiveQuestionCount,
        opensAt,
        closesAt,
        showResult,
        studentRecordBooks,
        sectionQuotaInputs,
      );
    }
  };

  return (
    <Card className="w-full overflow-visible p-3.5 sm:p-4">
      <form className="space-y-4" onSubmit={submit}>
        <header className="flex items-start justify-between gap-3">
          <div>
            <h2 className="m-0 text-lg font-semibold text-slate-900">
              {initialSession ? "Редактировать сессию" : "Выдать тестирование"}
            </h2>
            <p className="mb-0 mt-1 text-sm text-slate-500">
              {test.title} · {disciplineTitle(test.discipline, test.subject)} ·{" "}
              {educationFacultyOptionLabels[test.faculty]} · {educationCourseTitle(test.course)}
            </p>
          </div>
          <Button
            aria-label="Назад к списку сессий"
            className="shrink-0 gap-2"
            type="button"
            variant="outline"
            onClick={onCancel}
          >
            <ArrowLeft aria-hidden="true" className="size-4" />
            Назад
          </Button>
        </header>

        <Field label="Кому назначить">
          <select
            className={inputClass}
            required
            value={targetScope}
            onChange={(event) => {
              setTargetScope(Number(event.target.value) as SessionScope);
              setSelectedGroups([]);
              setSelectedStudents([]);
              setStudentResults([]);
              setStudentSearchQuery("");
              setStudentSearchGroup("");
              setStudentSearchError("");
              setSessionDate("");
              setOpeningTime("");
              setClosingTime("");
            }}
          >
            <option value={SessionScope.UNSPECIFIED}>Выберите аудиторию</option>
            <option value={SessionScope.COURSE}>Всему курсу</option>
            <option value={SessionScope.GROUPS}>Отдельным группам</option>
            <option value={SessionScope.STUDENT}>Отдельным студентам</option>
          </select>
        </Field>

        {targetScope === SessionScope.STUDENT && (
          <section className="space-y-3 rounded-lg border border-slate-200 p-3">
            <div className="grid items-end gap-2 sm:grid-cols-[minmax(12rem,1fr)_minmax(12rem,1.3fr)_auto]">
              <Field label="Группа">
                <select
                  className={inputClass}
                  value={studentSearchGroup}
                  onChange={(event) => setStudentSearchGroup(event.target.value)}
                >
                  <option value="">Все группы курса</option>
                  {availableGroups.map((group) => (
                    <option key={group} value={group}>
                      {group}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Поиск по ФИО или зачётной книжке">
                <input
                  autoComplete="off"
                  className={inputClass}
                  onChange={(event) => setStudentSearchQuery(event.target.value)}
                  placeholder="Фамилия, имя или номер"
                  value={studentSearchQuery}
                />
              </Field>
              <Button
                className="shrink-0"
                disabled={studentSearchBusy || (!studentSearchQuery.trim() && !studentSearchGroup)}
                onClick={() => void searchStudents()}
                type="button"
                variant="outline"
              >
                {studentSearchBusy ? "Ищу…" : "Найти"}
              </Button>
            </div>
            {groupsError && (
              <p className="m-0 text-sm text-red-700" role="alert">
                {groupsError}
              </p>
            )}
            {studentSearchError && (
              <p className="m-0 text-sm text-red-700" role="alert">
                {studentSearchError}
              </p>
            )}
            {selectedStudents.length > 0 && (
              <div className="flex flex-wrap gap-1.5" aria-label="Выбранные студенты">
                {selectedStudents.map((student) => (
                  <button
                    className="rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-900 ring-1 ring-inset ring-emerald-200"
                    key={student.userId.toString()}
                    onClick={() =>
                      setSelectedStudents((current) =>
                        current.filter((item) => item.userId !== student.userId),
                      )
                    }
                    type="button"
                    title="Убрать студента из списка"
                  >
                    {student.fullName} · {student.recordBook} ×
                  </button>
                ))}
              </div>
            )}
            {studentResults.length > 0 ? (
              <div className="grid max-h-56 gap-1.5 overflow-y-auto sm:grid-cols-2">
                {studentResults.map((student) => {
                  const selected = selectedStudents.some((item) => item.userId === student.userId);
                  return (
                    <label
                      className={`flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 text-sm ${selected ? "border-emerald-200 bg-emerald-50" : "border-slate-200 bg-white"}`}
                      key={student.userId.toString()}
                    >
                      <input
                        checked={selected}
                        className="mt-0.5 size-4 shrink-0 accent-blue-700"
                        onChange={(event) =>
                          setSelectedStudents((current) =>
                            event.target.checked
                              ? current.some((item) => item.userId === student.userId)
                                ? current
                                : [...current, student]
                              : current.filter((item) => item.userId !== student.userId),
                          )
                        }
                        type="checkbox"
                      />
                      <span className="min-w-0">
                        <strong className="block font-medium text-slate-900">
                          {student.fullName}
                        </strong>
                        <span className="block text-xs text-slate-500">
                          Зачётка {student.recordBook} · группа {student.groupCode}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
            ) : (
              !studentSearchBusy &&
              (studentSearchQuery.trim() || studentSearchGroup) &&
              !studentSearchError && (
                <p className="m-0 text-sm text-slate-500">
                  По заданным условиям студенты не найдены.
                </p>
              )
            )}
            {groupsLoading && <p className="m-0 text-xs text-slate-500">Загружаю список групп…</p>}
          </section>
        )}

        {targetScope === SessionScope.GROUPS && (
          <section className="space-y-3 rounded-lg border border-slate-200 p-3">
            <header className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="m-0 text-sm font-semibold text-slate-800">Выберите группы</h3>
              <span className="rounded-full bg-white px-2.5 py-1 text-xs text-slate-600">
                Выбрано: {selectedGroups.length}
              </span>
            </header>
            {groupsLoading ? (
              <p className="m-0 text-sm text-slate-500">Загружаю группы из MDM…</p>
            ) : groupsError ? (
              <p className="m-0 text-sm text-red-700" role="alert">
                {groupsError}
              </p>
            ) : availableGroups.length === 0 ? (
              <p className="m-0 text-sm text-slate-500">
                Для этого факультета и курса группы не найдены.
              </p>
            ) : (
              <div className="grid max-h-56 gap-1.5 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
                {availableGroups.map((group) => (
                  <label
                    className="flex cursor-pointer items-center gap-2 rounded-lg bg-white px-3 py-2 text-sm text-slate-700"
                    key={group}
                  >
                    <input
                      checked={selectedGroups.includes(group)}
                      className="size-4 accent-blue-700"
                      onChange={(event) =>
                        setSelectedGroups((current) =>
                          event.target.checked
                            ? [...current, group]
                            : current.filter((item) => item !== group),
                        )
                      }
                      type="checkbox"
                    />
                    <span>{group}</span>
                  </label>
                ))}
              </div>
            )}
          </section>
        )}

        {validTargetSelection && !isExam && (
          <section className="space-y-2.5" aria-labelledby="session-mode-title">
            <div>
              <h3 className="m-0 text-sm font-semibold text-slate-800" id="session-mode-title">
                Как проходит тестирование
              </h3>
              <p className="mb-0 mt-1 text-xs text-slate-500">
                Выберите формат для студентов выбранной аудитории.
              </p>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <button
                aria-pressed={mode === SessionMode.SELF}
                className={`rounded-xl border p-3 text-left transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${mode === SessionMode.SELF ? "border-blue-500 bg-blue-50 ring-2 ring-blue-100" : "border-slate-200 bg-white hover:bg-slate-50"}`}
                onClick={() => changeMode(SessionMode.SELF)}
                type="button"
              >
                <span className="block text-sm font-semibold text-slate-900">Самостоятельно</span>
              </button>
              <button
                aria-pressed={mode === SessionMode.SUPERVISED}
                className={`rounded-xl border p-3 text-left transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${mode === SessionMode.SUPERVISED ? "border-blue-500 bg-blue-50 ring-2 ring-blue-100" : "border-slate-200 bg-white hover:bg-slate-50"}`}
                onClick={() => changeMode(SessionMode.SUPERVISED)}
                type="button"
              >
                <span className="block text-sm font-semibold text-slate-900">
                  Под контролем преподавателя
                </span>
                <span className="mt-1 block text-xs leading-5 text-slate-600">
                  Укажите дату и время, когда студентам будет разрешено начать тест.
                </span>
              </button>
            </div>
          </section>
        )}

        {validTargetSelection && needsAvailabilityWindow && (
          <div className="grid items-start gap-3 md:grid-cols-3">
            <SessionDatePicker
              label="Дата сессии"
              value={sessionDate}
              min={!initialSession ? dateInputValue(new Date()) : undefined}
              onChange={(value) => {
                setSessionDate(value);
                setOpeningTime("");
                setClosingTime("");
              }}
            />
            {canShowOpening && (
              <TimePicker
                label="Время открытия"
                value={openingTime}
                onChange={(value) => {
                  setOpeningTime(value);
                  setClosingTime("");
                }}
              />
            )}
            {canShowClosing && (
              <TimePicker label="Время закрытия" value={closingTime} onChange={setClosingTime} />
            )}
          </div>
        )}

        {canShowAttemptSettings && needsAvailabilityWindow && !validWindow && (
          <p className="m-0 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
            Время закрытия должно быть позже времени открытия и не должно быть в прошлом.
          </p>
        )}

        {canShowAttemptSettings && isGiaVariant && (
          <p className="m-0 rounded-lg bg-violet-50 px-3 py-2 text-sm text-violet-800">
            Вариант содержит фиксированный набор из {questionCountTitle(testQuestionCount)}. Для
            сессии будет выдан весь вариант.
          </p>
        )}
        {canShowAttemptSettings && (
          <div
            className={`grid items-start gap-3 ${isGiaVariant ? "sm:grid-cols-1" : "sm:grid-cols-2"}`}
          >
            <div className="space-y-1.5">
              <label
                className="block h-5 text-xs font-medium leading-5 text-slate-600"
                htmlFor="session-duration"
              >
                Время на попытку, минут
              </label>
              <input
                className={inputClass}
                id="session-duration"
                type="number"
                min={1}
                max={600}
                required
                value={durationMinutes}
                onChange={(event) => setDurationMinutes(Number(event.target.value))}
              />
            </div>
            {!isGiaVariant && (
              <div className="space-y-1.5">
                <div className="flex h-5 items-center justify-between gap-2 text-xs font-medium leading-5 text-slate-600">
                  <label htmlFor="session-question-count">
                    {sectionedTest ? "Максимум вопросов в варианте" : "Вопросов в одной попытке"}
                  </label>
                  <span className="h-5 rounded-full bg-slate-100 px-2 text-[10px] leading-5 text-slate-500">
                    Всего в тесте: {questionCountTitle(testQuestionCount)}
                  </span>
                </div>
                <input
                  aria-invalid={!validQuestionCount}
                  className={inputClass}
                  id="session-question-count"
                  type="number"
                  min={1}
                  max={testQuestionCount}
                  required
                  value={questionCount}
                  onChange={(event) => {
                    const nextCount = Math.max(
                      0,
                      Math.min(testQuestionCount, Number(event.target.value) || 0),
                    );
                    setQuestionCount(nextCount);
                    if (sectionedTest)
                      setSectionQuotas((current) =>
                        initialSectionQuotaValues(sectionPools, current, nextCount),
                      );
                  }}
                />
              </div>
            )}
          </div>
        )}
        {canShowAttemptSettings && sectionedTest && (
          <section
            className="space-y-3 rounded-lg border border-slate-200 p-3"
            aria-label="Формирование варианта"
          >
            <header className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="m-0 text-sm font-semibold text-slate-800">Формирование варианта</h3>
                <p className="mb-0 mt-0.5 text-xs text-slate-500">
                  Выберите, сколько вопросов включить из каждого раздела. Вариант сформируется
                  случайно.
                </p>
              </div>
              <span className="rounded-full bg-white px-2.5 py-1 text-xs font-medium text-slate-600">
                Выбрано {questionCountTitle(sectionQuotaTotal)} из{" "}
                {questionCountTitle(questionCount)}
              </span>
            </header>
            <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
              <table className="w-full min-w-[34rem] border-collapse text-left text-sm">
                <thead className="bg-slate-100 text-xs font-semibold uppercase tracking-wide text-slate-600">
                  <tr>
                    <th className="px-3 py-2" scope="col">
                      Раздел
                    </th>
                    <th className="px-3 py-2 text-right" scope="col">
                      В тесте
                    </th>
                    <th className="w-40 px-3 py-2" scope="col">
                      В вариант
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {sectionPools.map((pool, index) => (
                    <tr className="border-t border-slate-100" key={pool.section || "unassigned"}>
                      <th className="px-3 py-2 text-left font-medium text-slate-800" scope="row">
                        {pool.label}
                      </th>
                      <td className="px-3 py-2 text-right text-slate-500">{pool.available}</td>
                      <td className="px-3 py-2">
                        <input
                          aria-label={`Число вопросов из раздела ${pool.label}`}
                          className={`${inputClass} h-9 !w-32 px-2.5 text-sm`}
                          type="number"
                          min={0}
                          max={pool.available}
                          step={1}
                          value={sectionQuotas[index]?.questionCount ?? 0}
                          onChange={(event) => {
                            const nextCount = Math.max(
                              0,
                              Math.min(pool.available, Number(event.target.value) || 0),
                            );
                            const nextQuotas = sectionQuotas.map((quota, quotaIndex) =>
                              quotaIndex === index ? { ...quota, questionCount: nextCount } : quota,
                            );
                            setSectionQuotas(nextQuotas);
                            setQuestionCount(
                              nextQuotas.reduce((total, quota) => total + quota.questionCount, 0),
                            );
                          }}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {canShowAttemptSettings && isExam && (
          <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-700">
            <input
              checked={showResult}
              className="mt-0.5 size-4 shrink-0 accent-blue-700"
              onChange={(event) => setShowResult(event.target.checked)}
              type="checkbox"
            />
            <span>
              <strong className="block font-medium text-slate-800">
                Показывать результат в личном кабинете
              </strong>
              <span className="mt-0.5 block text-xs text-slate-500">
                Завершённый экзаменационный тест появится в кабинете после подтверждения отделом
                тестирования.
              </span>
            </span>
          </label>
        )}
        {canShowAttemptSettings && initialSession && (
          <Field label="Статус сессии">
            <select
              className={inputClass}
              value={status}
              onChange={(event) => setStatus(Number(event.target.value) as SessionStatus)}
            >
              <option value={SessionStatus.OPEN}>Открыта</option>
              <option value={SessionStatus.CLOSED}>Закрыта</option>
            </select>
          </Field>
        )}
        {canShowAttemptSettings && (
          <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
            <Button type="button" variant="outline" onClick={onCancel}>
              Отмена
            </Button>
            <Button
              className="bg-blue-700 text-white hover:bg-blue-800"
              disabled={
                busy ||
                !validWindow ||
                !validQuestionCount ||
                !validTargetSelection ||
                groupsLoading
              }
            >
              {busy ? "Сохраняю…" : initialSession ? "Сохранить сессию" : "Выдать сессию"}
            </Button>
          </div>
        )}
      </form>
    </Card>
  );
}

type SectionQuestionPool = { section: string; label: string; available: number };

function sectionQuestionPools(test: TestSummary | Test): SectionQuestionPool[] {
  if (!("questions" in test)) return [];
  const grouped = new Map<string, { section: string; available: number }>();
  for (const question of test.questions) {
    const section = question.section.trim();
    const key = section.toLocaleLowerCase("ru");
    const current = grouped.get(key);
    if (current) current.available += 1;
    else grouped.set(key, { section, available: 1 });
  }
  const pools = [...grouped.values()].map((item) => ({
    ...item,
    label: item.section || "Без раздела",
  }));
  return pools.some((pool) => pool.section !== "") ? pools : [];
}

function initialSectionQuotaValues(
  pools: SectionQuestionPool[],
  saved: { section: string; questionCount: number }[] | undefined,
  targetCount: number,
) {
  const savedCounts = new Map(
    (saved ?? []).map((quota) => [
      quota.section.trim().toLocaleLowerCase("ru"),
      quota.questionCount,
    ]),
  );
  const quotas = pools.map((pool) => ({
    section: pool.section,
    questionCount: Math.max(
      0,
      Math.min(pool.available, savedCounts.get(pool.section.toLocaleLowerCase("ru")) ?? 0),
    ),
  }));
  let total = quotas.reduce((sum, quota) => sum + quota.questionCount, 0);
  while (total > targetCount) {
    let changed = false;
    for (let index = quotas.length - 1; index >= 0 && total > targetCount; index -= 1) {
      if (quotas[index].questionCount > 0) {
        quotas[index].questionCount -= 1;
        total -= 1;
        changed = true;
      }
    }
    if (!changed) break;
  }
  while (total < targetCount) {
    let changed = false;
    for (let index = 0; index < pools.length && total < targetCount; index += 1) {
      if (quotas[index].questionCount < pools[index].available) {
        quotas[index].questionCount += 1;
        total += 1;
        changed = true;
      }
    }
    if (!changed) break;
  }
  return quotas;
}

type DatePreset = "all" | "today" | "tomorrow" | "week" | "custom";

function ManagerSessions({
  category,
  sessions,
  busy,
  reviewOnly,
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
  reviewOnly: boolean;
  onClose: (session: TestSession) => void;
  onStatistics: (session: TestSession) => void;
  onEditSession: (session: TestSession) => void;
  onViewTest: (session: TestSession) => void;
  onEditTest: (session: TestSession) => void;
  onArchive: (session: TestSession) => void;
}) {
  const [datePreset, setDatePreset] = useState<DatePreset>("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [facultyFilter, setFacultyFilter] = useState("all");
  const [courseFilter, setCourseFilter] = useState("all");
  const [createdSort, setCreatedSort] = useState<"newest" | "oldest">("newest");
  const [selectedExamSection, setSelectedExamSection] = useState<ExamSessionSection | null>(null);
  useEffect(() => setSelectedExamSection(null), [category]);
  const categorySessions = sessions.filter((session) => {
    if (category === "current") return session.type === TestType.CURRENT;
    if (category === "gia")
      return session.type === TestType.EXAM && session.examKind === ExamKind.GIA;
    if (category === "exam")
      return session.type === TestType.EXAM && session.examKind !== ExamKind.GIA;
    return session.type !== TestType.EXAM || session.examKind !== ExamKind.GIA;
  });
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
      {category === "exam" && selectedExamSection === null ? (
        <section aria-label="Разделы экзаменационных сессий" className="space-y-3">
          <header>
            <h2 className="m-0 text-lg font-semibold text-slate-900">
              Сессии и результаты экзаменационных тестов
            </h2>
            <p className="mb-0 mt-1 text-sm text-slate-500">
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
                  ? "space-y-3 rounded-xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4"
                  : "space-y-2"
              }
            >
              {focusedExamSection && (
                <header>
                  <h2 className="m-0 flex items-center gap-2 text-base font-semibold text-slate-900">
                    <span
                      aria-hidden="true"
                      className="size-2 shrink-0 rounded-full bg-violet-500"
                    />
                    {focusedExamTitle}
                  </h2>
                  <p className="mb-0 mt-1 text-sm text-slate-500">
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
                    ? "border-t border-slate-100 pt-3"
                    : "flex flex-col gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                }
              >
                {!focusedExamSection && (
                  <h2 className="m-0 shrink-0 text-sm font-semibold text-slate-900">
                    Период сессий
                  </h2>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <label className="w-40 space-y-1.5 text-xs font-medium text-slate-600">
                    Даты
                    <select
                      aria-label="Период сессий"
                      className={`${inputClass} h-9 !w-full px-2.5 text-xs`}
                      value={datePreset}
                      onChange={(event) => setDatePreset(event.target.value as DatePreset)}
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
                      <label className="flex items-center gap-1 text-xs text-slate-500">
                        С{" "}
                        <input
                          aria-label="Дата начала периода"
                          className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700"
                          max={dateTo || undefined}
                          type="date"
                          value={dateFrom}
                          onChange={(event) => setDateFrom(event.target.value)}
                        />
                      </label>
                      <label className="flex items-center gap-1 text-xs text-slate-500">
                        По{" "}
                        <input
                          aria-label="Дата окончания периода"
                          className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700"
                          min={dateFrom || undefined}
                          type="date"
                          value={dateTo}
                          onChange={(event) => setDateTo(event.target.value)}
                        />
                      </label>
                    </>
                  )}
                  <EducationFilterSelects
                    faculty={facultyFilter}
                    course={courseFilter}
                    onFacultyChange={(value) => {
                      setFacultyFilter(value);
                      setCourseFilter("all");
                    }}
                    onCourseChange={setCourseFilter}
                  />
                  <label className="space-y-1.5 text-xs font-medium text-slate-600">
                    Порядок
                    <select
                      aria-label="Порядок сессий по дате"
                      className={inputClass}
                      value={createdSort}
                      onChange={(event) =>
                        setCreatedSort(event.target.value as "newest" | "oldest")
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
                    <h2 className="m-0 text-base font-semibold capitalize text-slate-900">
                      {group.date ? formatSessionDate(group.date) : "Дата не указана"}
                    </h2>
                    <span className="rounded-full bg-violet-50 px-2.5 py-1 text-xs font-medium text-violet-700">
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
                          ? "bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200"
                          : windowState === "scheduled"
                            ? "bg-blue-50 text-blue-700 ring-1 ring-inset ring-blue-200"
                            : "bg-slate-100 text-slate-600 ring-1 ring-inset ring-slate-200";
                      const targetCount =
                        session.targetScope === SessionScope.STUDENT
                          ? Math.max(session.students.length, session.student ? 1 : 0)
                          : session.targets.length;
                      return (
                        <Card
                          key={session.id.toString()}
                          className="gap-2 p-3 shadow-none sm:p-3.5"
                        >
                          <header className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <h3 className="m-0 break-words text-base font-semibold leading-5 text-slate-900">
                                {session.testTitle}
                              </h3>
                              <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                                <span
                                  className={`rounded-full px-2.5 py-1 font-semibold ring-1 ring-inset ${session.type === TestType.CURRENT ? "bg-blue-50 text-blue-800 ring-blue-200" : session.examKind === ExamKind.GIA ? "bg-fuchsia-50 text-fuchsia-800 ring-fuchsia-200" : "bg-violet-50 text-violet-800 ring-violet-200"}`}
                                >
                                  {testCategoryTitle(session.type, session.examKind)}
                                </span>
                                <span className="rounded-full bg-cyan-50 px-2.5 py-1 font-medium text-cyan-800 ring-1 ring-inset ring-cyan-200">
                                  {session.mode === SessionMode.SUPERVISED
                                    ? "Под контролем"
                                    : "Самостоятельно"}
                                </span>
                                <span className="rounded-full bg-indigo-50 px-2.5 py-1 font-medium text-indigo-800 ring-1 ring-inset ring-indigo-200">
                                  {questionCountTitle(session.questionCount)}
                                </span>
                                <span className="rounded-full bg-amber-50 px-2.5 py-1 font-medium text-amber-800 ring-1 ring-inset ring-amber-200">
                                  {session.durationMinutes} мин. на попытку
                                </span>
                                <span className="rounded-full bg-emerald-50 px-2.5 py-1 font-medium text-emerald-800 ring-1 ring-inset ring-emerald-200">
                                  {session.targetScope === SessionScope.COURSE
                                    ? "Весь курс"
                                    : session.targetScope === SessionScope.STUDENT
                                      ? `${targetCount} ${targetCount === 1 ? "студент" : "студентов"}`
                                      : groupCountTitle(targetCount)}
                                </span>
                                {session.type === TestType.EXAM && (
                                  <span
                                    className={`rounded-full px-2.5 py-1 font-medium ring-1 ring-inset ${!session.showResult ? "bg-slate-100 text-slate-600 ring-slate-200" : session.resultsApproved ? "bg-emerald-50 text-emerald-800 ring-emerald-200" : "bg-amber-50 text-amber-800 ring-amber-200"}`}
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
                                  reviewOnly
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
                                          label: "Просмотр теста",
                                          icon: <Eye aria-hidden="true" className="size-4" />,
                                          disabled: busy,
                                          onClick: () => onViewTest(session),
                                        },
                                        {
                                          label: "Редактировать тест",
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
                                                  "text-red-700 focus:bg-red-50 focus:text-red-800",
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
                              <span className="font-medium text-slate-500">Разделы:</span>
                              {session.sectionQuotas
                                .filter((quota) => quota.questionCount > 0)
                                .map((quota, index) => (
                                  <span
                                    className={`rounded-full px-2 py-0.5 font-medium ring-1 ring-inset ${["bg-fuchsia-50 text-fuchsia-800 ring-fuchsia-200", "bg-violet-50 text-violet-800 ring-violet-200", "bg-blue-50 text-blue-800 ring-blue-200"][index % 3]}`}
                                    key={quota.section || "unassigned"}
                                  >
                                    {quota.section || "Без раздела"} · {quota.questionCount}
                                  </span>
                                ))}
                            </div>
                          )}

                          <div
                            className={`mt-2.5 grid gap-2.5 border-t border-slate-100 pt-2.5 ${session.mode === SessionMode.SUPERVISED ? "sm:grid-cols-[minmax(14rem,0.75fr)_minmax(0,1.25fr)]" : ""}`}
                          >
                            {session.mode === SessionMode.SUPERVISED && (
                              <section className="min-w-0">
                                <h4 className="mb-1 mt-0 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                                  Окно прохождения
                                </h4>
                                <div className="grid grid-cols-2 gap-1.5">
                                  <div className="min-w-0 rounded-lg bg-blue-50 px-3 py-2">
                                    <span className="block text-[10px] font-semibold uppercase tracking-wide text-blue-700">
                                      Открытие
                                    </span>
                                    <strong className="mt-1 block text-sm font-semibold tabular-nums text-slate-900">
                                      {formatSessionClock(session.opensAt)}
                                    </strong>
                                  </div>
                                  <div className="min-w-0 rounded-lg bg-blue-50 px-3 py-2">
                                    <span className="block text-[10px] font-semibold uppercase tracking-wide text-blue-700">
                                      Закрытие
                                    </span>
                                    <strong className="mt-1 block text-sm font-semibold tabular-nums text-slate-900">
                                      {formatSessionClock(session.closesAt)}
                                    </strong>
                                  </div>
                                </div>
                              </section>
                            )}

                            <section className="min-w-0">
                              <h4 className="mb-1 mt-0 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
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
const MemoManagerSessions = memo(ManagerSessions);

function TestListFilters({
  faculty,
  course,
  sort,
  datePreset,
  dateFrom,
  dateTo,
  onFacultyChange,
  onCourseChange,
  onSortChange,
  onDatePresetChange,
  onDateFromChange,
  onDateToChange,
}: {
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
  return (
    <section aria-label="Фильтры тестов" className="flex flex-wrap items-end gap-2">
      <EducationFilterSelects
        faculty={faculty}
        course={course}
        onFacultyChange={(value) => {
          onFacultyChange(value);
          onCourseChange("all");
        }}
        onCourseChange={onCourseChange}
      />
      <DateRangeControl
        preset={datePreset}
        dateFrom={dateFrom}
        dateTo={dateTo}
        onPresetChange={onDatePresetChange}
        onDateFromChange={onDateFromChange}
        onDateToChange={onDateToChange}
        label="Дата создания"
      />
      <label className="w-36 space-y-1.5 text-xs font-medium text-slate-600">
        Порядок
        <select
          aria-label="Сортировка по дате создания"
          className={`${inputClass} h-9 !w-full px-2.5 text-xs`}
          value={sort}
          onChange={(event) => onSortChange(event.target.value as "newest" | "oldest")}
        >
          <option value="newest">Сначала новые</option>
          <option value="oldest">Сначала старые</option>
        </select>
      </label>
    </section>
  );
}

function EducationFilterSelects({
  faculty,
  course,
  onFacultyChange,
  onCourseChange,
}: {
  faculty: string;
  course: string;
  onFacultyChange: (value: string) => void;
  onCourseChange: (value: string) => void;
}) {
  const availableCourses =
    faculty === "all"
      ? [...new Set(Object.values(educationCoursesByFaculty).flatMap((values) => values ?? []))]
      : (educationCoursesByFaculty[Number(faculty) as UserStudentFaculty] ?? []);
  return (
    <>
      <label className="w-56 space-y-1.5 text-xs font-medium text-slate-600">
        Факультет
        <select
          aria-label="Фильтр по факультету"
          className={`${inputClass} h-9 !w-full px-2.5 text-xs`}
          value={faculty}
          onChange={(event) => onFacultyChange(event.target.value)}
        >
          <option value="all">Все факультеты</option>
          {educationFacultyOptions.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
      <label className="w-32 space-y-1.5 text-xs font-medium text-slate-600">
        Курс
        <select
          aria-label="Фильтр по курсу"
          className={`${inputClass} h-9 !w-full px-2.5 text-xs`}
          value={course}
          onChange={(event) => onCourseChange(event.target.value)}
        >
          <option value="all">Все курсы</option>
          {availableCourses.map((value) => (
            <option key={value} value={value}>
              {educationCourseTitle(value)}
            </option>
          ))}
        </select>
      </label>
    </>
  );
}

function DateRangeControl({
  preset,
  dateFrom,
  dateTo,
  onPresetChange,
  onDateFromChange,
  onDateToChange,
  label,
}: {
  preset: DatePreset;
  dateFrom: string;
  dateTo: string;
  onPresetChange: (value: DatePreset) => void;
  onDateFromChange: (value: string) => void;
  onDateToChange: (value: string) => void;
  label: string;
}) {
  return (
    <fieldset className="m-0 min-w-0 border-0 p-0">
      <legend className="mb-1.5 text-xs font-medium text-slate-600">{label}</legend>
      <div className="flex flex-wrap items-end gap-1.5">
        <select
          aria-label={label}
          className={`${inputClass} h-9 !w-40 px-2.5 text-xs`}
          value={preset}
          onChange={(event) => onPresetChange(event.target.value as DatePreset)}
        >
          <option value="all">Весь период</option>
          <option value="today">Сегодня</option>
          <option value="tomorrow">Завтра</option>
          <option value="week">7 дней</option>
          <option value="custom">Свои даты</option>
        </select>
        {preset === "custom" && (
          <>
            <label className="flex h-9 items-center gap-1 text-xs text-slate-500">
              С{" "}
              <input
                aria-label="Дата начала периода"
                className="h-9 w-32 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700"
                max={dateTo || undefined}
                type="date"
                value={dateFrom}
                onChange={(event) => onDateFromChange(event.target.value)}
              />
            </label>
            <label className="flex h-9 items-center gap-1 text-xs text-slate-500">
              По{" "}
              <input
                aria-label="Дата окончания периода"
                className="h-9 w-32 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700"
                min={dateFrom || undefined}
                type="date"
                value={dateTo}
                onChange={(event) => onDateToChange(event.target.value)}
              />
            </label>
          </>
        )}
      </div>
    </fieldset>
  );
}
function SessionTimeBlock({
  label,
  value,
  compact = false,
}: {
  label: string;
  value: string;
  compact?: boolean;
}) {
  return (
    <div
      className={`flex min-w-0 items-baseline justify-between gap-2 border-b border-slate-100 py-1 last:border-0 ${compact ? "text-xs" : "text-sm"}`}
    >
      <span className="shrink-0 text-slate-500">{label}</span>
      <strong className="min-w-0 break-words text-right font-medium text-slate-900">{value}</strong>
    </div>
  );
}

function SessionAudience({ session }: { session: TestSession }) {
  if (session.targetScope === SessionScope.COURSE) {
    return (
      <div className="flex flex-wrap gap-2">
        <span className="inline-flex max-w-full items-center rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium leading-5 text-emerald-900">
          Весь курс · {educationFacultyOptionLabels[session.faculty] ?? "Факультет не указан"} ·{" "}
          {educationCourseTitle(session.course)}
        </span>
      </div>
    );
  }
  if (session.targetScope === SessionScope.STUDENT && session.student) {
    const students = session.students.length > 0 ? session.students : [session.student];
    return (
      <div className="flex flex-wrap gap-2">
        {students.map((student) => (
          <div
            className="min-w-0 max-w-full rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2"
            key={student.userId.toString()}
          >
            <strong className="block text-xs font-semibold text-emerald-950">
              {student.fullName || "Студент"}
            </strong>
            <span className="mt-0.5 block break-words text-[11px] leading-4 text-emerald-900">
              Зачётная книжка {student.recordBook} · группа {student.groupCode || "—"} ·{" "}
              {student.faculty || "Факультет не указан"} · {educationCourseTitle(student.course)}
            </span>
          </div>
        ))}
      </div>
    );
  }
  const targets = session.targets;
  if (targets.length === 0) return <p className="m-0 text-xs text-slate-500">Группы не указаны</p>;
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
        <p className="m-0 text-xs leading-5 text-slate-500">{targetDetails[0]}</p>
      )}
      <div className="flex flex-wrap gap-1.5">
        {targets.map((target) => (
          <span
            className="rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-900"
            key={target.id.toString()}
          >
            Группа {target.groupCode}
          </span>
        ))}
      </div>
      {targetDetails.length > 1 && (
        <details className="text-xs text-slate-500">
          <summary className="w-fit cursor-pointer select-none font-medium text-blue-700">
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
function saveStoredFile(file: { fileName: string; mimeType: string }, content: Uint8Array) {
  const buffer = content.buffer.slice(
    content.byteOffset,
    content.byteOffset + content.byteLength,
  ) as ArrayBuffer;
  const url = URL.createObjectURL(
    new Blob([buffer], { type: file.mimeType || "application/octet-stream" }),
  );
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = file.fileName || "document.docx";
  anchor.click();
  URL.revokeObjectURL(url);
}
type SessionAttempt = SessionStatistics["attempts"][number];
type SessionLearner = {
  userId: bigint;
  fullName: string;
  recordBook?: string;
  groupCode: string;
  attempt?: SessionAttempt;
};

function SessionAnalysisPage({ sessionId, onBack }: { sessionId: bigint; onBack: () => void }) {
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

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    setRosterError("");
    try {
      const nextStatistics = await fetchSessionStatistics(sessionId);
      setStatistics(nextStatistics);
      const session = nextStatistics.session;
      if (!session) throw new Error("Сервис тестирования не вернул сессию");
      if (session.targetScope === SessionScope.STUDENT) {
        const targets =
          session.students.length > 0 ? session.students : session.student ? [session.student] : [];
        setStudents(
          targets.map((student) => ({
            userId: student.userId,
            fullName: student.fullName,
            recordBook: student.recordBook,
            groupCode: student.groupCode,
          })),
        );
      } else {
        const groupCodes =
          session.targetScope === SessionScope.GROUPS
            ? session.targets.map((target) => target.groupCode)
            : [];
        try {
          setStudents(
            await listStudentGroupMembers(
              Number(session.faculty),
              Number(session.course),
              groupCodes,
            ),
          );
        } catch (cause) {
          setStudents([]);
          setRosterError(errorMessage(cause));
        }
      }
    } catch (cause) {
      setError(errorMessage(cause));
      setStatistics(null);
      setStudents([]);
    } finally {
      setLoading(false);
    }
  }, [listStudentGroupMembers, sessionId]);

  useEffect(() => {
    void load();
  }, [load]);

  const rows = new Map<string, SessionLearner>();
  for (const student of students) rows.set(student.userId.toString(), { ...student });
  for (const attempt of statistics?.attempts ?? []) {
    const key = attempt.userId.toString();
    const row = rows.get(key);
    if (row) row.attempt = attempt;
    else
      rows.set(key, {
        userId: attempt.userId,
        fullName: `Студент · ID ${key}`,
        groupCode: attempt.groupCode,
        attempt,
      });
  }
  const learners = [...rows.values()].sort(
    (a, b) =>
      a.groupCode.localeCompare(b.groupCode, "ru") || a.fullName.localeCompare(b.fullName, "ru"),
  );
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
      await load();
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
      await load();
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
              <span className="rounded-full bg-violet-50 px-2.5 py-1 font-medium text-violet-800">
                {session ? testCategoryTitle(session.type, session.examKind) : "Сессия"}
              </span>
              {session && (
                <span className="rounded-full bg-slate-100 px-2.5 py-1 font-medium text-slate-600">
                  {session.mode === SessionMode.SUPERVISED ? "Под контролем" : "Самостоятельно"}
                </span>
              )}
            </div>
            <h2 className="mb-0 mt-1 text-lg font-semibold text-slate-900">
              {session?.testTitle ?? "Анализ сессии"}
            </h2>
            {session && (
              <p className="mb-0 mt-0.5 text-sm text-slate-500">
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
          <p role="alert" className="m-0 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
            {exportError}
          </p>
        )}
        {session && (
          <div className="flex flex-wrap gap-1.5 border-t border-slate-100 pt-2 text-xs">
            <span className="rounded-lg bg-blue-50 px-2.5 py-1.5 font-medium text-blue-800">
              Окно: {formatSessionClock(session.opensAt)} — {formatSessionClock(session.closesAt)}
            </span>
            <span className="rounded-lg bg-violet-50 px-2.5 py-1.5 font-medium text-violet-800">
              {questionCountTitle(session.questionCount)}
            </span>
            <span className="rounded-lg bg-violet-50 px-2.5 py-1.5 font-medium text-violet-800">
              {session.durationMinutes} мин. на попытку
            </span>
            <SessionAudience session={session} />
            {session.type === TestType.EXAM && (
              <span
                className={`rounded-lg px-2.5 py-1.5 font-medium ${session.resultsApproved ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-800"}`}
              >
                {session.resultsApproved
                  ? session.showResult
                    ? "Результаты опубликованы"
                    : "Результаты подтверждены, показ отключён"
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
          <p className="m-0 text-sm text-slate-500">Загружаю студентов и результаты…</p>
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
              <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-4 py-3 sm:px-5">
                <div>
                  <h3 className="m-0 text-base font-semibold text-slate-900">Студенты и попытки</h3>
                  <p className="mb-0 mt-0.5 text-xs text-slate-500">
                    {canManageSession
                      ? "Завершённую попытку можно сбросить, чтобы студент прошёл сессию повторно."
                      : "Результаты студентов станут доступны после подтверждения."}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-500">
                    Группа
                    <select
                      aria-label="Фильтр по группе"
                      className="h-9 min-w-36 rounded-lg border border-slate-200 bg-white px-2.5 text-sm font-medium text-slate-700"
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
                  <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600">
                    {filteredLearners.length}/{learners.length}
                  </span>
                </div>
              </header>
              {learners.length ? (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[900px] text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-100 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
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
                            className="border-b border-slate-50 last:border-0"
                            key={learner.userId.toString()}
                          >
                            <td className="px-4 py-3 sm:px-5">
                              <span className="block font-medium text-slate-900">
                                {learner.fullName}
                              </span>
                              <span className="block text-xs text-slate-500">Студент</span>
                            </td>
                            <td className="px-4 py-3 text-slate-600">
                              {learner.recordBook || "—"}
                            </td>
                            <td className="px-4 py-3 text-slate-600">{learner.groupCode || "—"}</td>
                            <td className="px-4 py-3">
                              <span
                                className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium ${status.className}`}
                              >
                                {status.title}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-slate-600">
                              {completed && learner.attempt ? (
                                <>
                                  <strong className="text-slate-800">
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
                                      style: "text-red-700 focus:bg-red-50 focus:text-red-800",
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
                          <td className="px-4 py-8 text-center text-sm text-slate-500" colSpan={6}>
                            В этой группе нет записей.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="m-0 px-4 py-6 text-sm text-slate-500 sm:px-5">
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

function StudentSessions({
  category,
  sessions,
  historySessions = sessions,
  busy,
  result,
  gradeLabel,
  onStart,
}: {
  category: CatalogCategory;
  sessions: StudentSession[];
  historySessions?: StudentSession[];
  busy: boolean;
  result: AttemptResult | null;
  gradeLabel: string;
  onStart: (sessionId: bigint) => void;
}) {
  const { language, setLanguage, t } = useTestingLanguage();
  const [now, setNow] = useState(() => new Date());
  const [pendingSession, setPendingSession] = useState<TestSession | null>(null);
  const [rulesAccepted, setRulesAccepted] = useState(false);
  const [showFullHistory, setShowFullHistory] = useState(false);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(timer);
  }, []);
  const requestStart = (session: TestSession) => {
    setPendingSession(session);
    setRulesAccepted(false);
  };
  const confirmStart = () => {
    if (!pendingSession || !rulesAccepted || busy) return;
    onStart(pendingSession.id);
    setPendingSession(null);
  };
  const visible = sessions.filter((item) => {
    const session = item.session;
    if (!session) return false;
    if (category === "current") return session.type === TestType.CURRENT;
    if (category === "gia")
      return session.type === TestType.EXAM && session.examKind === ExamKind.GIA;
    if (category === "exam")
      return session.type === TestType.EXAM && session.examKind !== ExamKind.GIA;
    return true;
  });
  const available = visible.filter((item) => studentSessionShouldDisplay(item, now));
  const completedExam = historySessions
    .filter(
      (item) =>
        item.session?.type === TestType.EXAM &&
        item.session.examKind !== ExamKind.GIA &&
        item.attemptStatus === AttemptStatus.COMPLETED,
    )
    .sort(
      (a, b) =>
        (timestampDate(b.completedAt)?.getTime() ?? 0) -
        (timestampDate(a.completedAt)?.getTime() ?? 0),
    );
  const completedGia = historySessions
    .filter(
      (item) =>
        item.session?.type === TestType.EXAM &&
        item.session.examKind === ExamKind.GIA &&
        item.attemptStatus === AttemptStatus.COMPLETED,
    )
    .sort(
      (a, b) =>
        (timestampDate(b.completedAt)?.getTime() ?? 0) -
        (timestampDate(a.completedAt)?.getTime() ?? 0),
    );
  const completed =
    category === "gia"
      ? completedGia
      : category === "exam"
        ? completedExam
        : category === "all"
          ? [...completedExam, ...completedGia].sort(
              (a, b) =>
                (timestampDate(b.completedAt)?.getTime() ?? 0) -
                (timestampDate(a.completedAt)?.getTime() ?? 0),
            )
          : [];
  const current = available.filter((item) => item.session?.type === TestType.CURRENT);
  const exam = available.filter(
    (item) => item.session?.type === TestType.EXAM && item.session.examKind !== ExamKind.GIA,
  );
  const gia = available.filter(
    (item) => item.session?.type === TestType.EXAM && item.session.examKind === ExamKind.GIA,
  );
  const historyTitle =
    category === "gia" ? t("giaHistory") : category === "exam" ? t("examHistory") : t("allHistory");
  const emptyDescription =
    category === "current"
      ? t("currentEmpty")
      : category === "gia"
        ? t("giaEmpty")
        : category === "exam"
          ? t("examEmpty")
          : t("allExamEmpty");
  const resultTitle =
    category === "current"
      ? t("currentCompleted")
      : category === "gia"
        ? t("giaCompleted")
        : t("examCompleted");

  return (
    <div className="space-y-5">
      <div className="flex justify-end">
        <TestingLanguageSelect language={language} setLanguage={setLanguage} />
      </div>
      {result && (
        <div
          className="flex items-center gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3"
          role="status"
        >
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-white text-emerald-700">
            <CheckCircle2 aria-hidden="true" className="size-5" />
          </span>
          <div>
            <p className="m-0 text-sm font-semibold text-emerald-900">
              {resultTitle} · {t("resultPublished")}
            </p>
            <p className="mb-0 mt-0.5 text-sm text-emerald-800">
              {t("resultScore")
                .replace("{correct}", String(result.correctCount))
                .replace("{total}", String(result.totalCount))
                .replace("{score}", String(Math.round(result.scorePercent)))}
              {gradeLabel ? " · " + t("grade") + ": " + gradeLabel : ""}
            </p>
          </div>
        </div>
      )}
      {showFullHistory ? (
        <section className="space-y-3" aria-label={historyTitle}>
          <header className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="m-0 text-xl font-semibold text-slate-900">{historyTitle}</h2>
              <p className="mb-0 mt-1 text-sm text-slate-500">
                {category === "gia"
                  ? t("finishedGia")
                  : category === "exam"
                    ? t("finishedExams")
                    : t("finishedExamsAndGia")}
              </p>
            </div>
            <Button
              className="shrink-0 gap-2"
              type="button"
              variant="outline"
              onClick={() => setShowFullHistory(false)}
            >
              <ArrowLeft aria-hidden="true" className="size-4" />
              {t("backToTests")}
            </Button>
          </header>
          {completed.length ? (
            <StudentHistoryJournal sessions={completed} />
          ) : (
            <EmptyPanel
              title={t("noHistory")}
              description={category === "gia" ? t("noFinishedGia") : t("noFinishedExams")}
            />
          )}
        </section>
      ) : (
        <>
          {category !== "current" && completedExam.length > 0 && (
            <StudentExamOverview
              title={t("myExams")}
              sessions={completedExam}
              onViewHistory={() => setShowFullHistory(true)}
            />
          )}
          {category !== "current" && completedGia.length > 0 && (
            <StudentExamOverview
              title={t("myGiaResults")}
              sessions={completedGia}
              onViewHistory={() => setShowFullHistory(true)}
            />
          )}
          {available.length === 0 && completed.length === 0 ? (
            <EmptyPanel title={t("noAvailable")} description={emptyDescription} />
          ) : (
            <>
              {gia.length > 0 && (
                <StudentSessionGroup
                  title={t("gia")}
                  sessions={gia}
                  busy={busy}
                  now={now}
                  onStart={requestStart}
                />
              )}
              {exam.length > 0 && (
                <StudentSessionGroup
                  title={t("exams")}
                  sessions={exam}
                  busy={busy}
                  now={now}
                  onStart={requestStart}
                />
              )}
              {current.length > 0 && (
                <StudentSessionGroup
                  title={t("current")}
                  sessions={current}
                  busy={busy}
                  now={now}
                  onStart={requestStart}
                />
              )}
            </>
          )}
        </>
      )}
      {pendingSession && (
        <div
          className="fixed inset-0 z-50 overflow-y-auto bg-slate-950/50 p-3 backdrop-blur-[2px] sm:grid sm:place-items-center sm:p-6"
          role="presentation"
        >
          <section
            aria-labelledby="test-rules-title"
            aria-modal="true"
            className="mx-auto my-0 flex max-h-[calc(100dvh-1.5rem)] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-white/60 bg-white shadow-[0_24px_80px_-24px_rgba(15,23,42,0.55)] sm:my-auto sm:max-h-[calc(100dvh-3rem)]"
            role="dialog"
          >
            <div
              aria-hidden="true"
              className="h-1 shrink-0 bg-gradient-to-r from-blue-700 via-indigo-500 to-violet-500"
            />
            <header className="shrink-0 border-b border-slate-100 bg-gradient-to-b from-slate-50/80 to-white px-5 py-5 sm:px-7 sm:py-6">
              <p className="m-0 text-xs font-semibold uppercase tracking-[0.14em] text-blue-700">
                {t("beforeStart")}
              </p>
              <h2
                className="mb-0 mt-1.5 text-2xl font-semibold tracking-tight text-slate-950"
                id="test-rules-title"
              >
                {t("rules")}
              </h2>
              <p className="mb-0 mt-1.5 text-sm font-medium text-slate-500">
                {pendingSession.testTitle}
              </p>
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-7 sm:py-6">
              <ul className="m-0 list-none space-y-3 p-0">
                <li className="flex items-start gap-3 rounded-2xl border border-blue-100 bg-blue-50/70 px-4 py-3.5 text-sm font-medium leading-6 text-slate-700">
                  <span
                    aria-hidden="true"
                    className="mt-2 size-2 shrink-0 rounded-full bg-blue-600"
                  />
                  <span>
                    {t("testDuration")}{" "}
                    <strong className="font-semibold text-slate-950">
                      {pendingSession.durationMinutes}
                    </strong>{" "}
                    {t("minutes")}
                  </span>
                </li>
                <li className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 text-sm leading-6 text-slate-700 sm:p-5">
                  <p className="m-0 border-l-2 border-amber-400 pl-3.5">{t("rulesInstruction")}</p>
                </li>
              </ul>
              <label
                className={
                  "mt-4 flex cursor-pointer items-center gap-4 rounded-2xl border px-4 py-4 transition-colors " +
                  (rulesAccepted
                    ? "border-blue-300 bg-blue-50 shadow-sm"
                    : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50")
                }
              >
                <span className="min-w-0 flex-1 text-sm font-medium leading-6 text-slate-800">
                  {t("rulesAgree")}
                </span>
                <input
                  aria-checked={rulesAccepted}
                  checked={rulesAccepted}
                  className="peer sr-only"
                  onChange={(event) => setRulesAccepted(event.target.checked)}
                  role="switch"
                  type="checkbox"
                />
                <span
                  aria-hidden="true"
                  className={
                    "relative h-6 w-11 shrink-0 rounded-full transition-colors after:absolute after:left-0.5 after:top-0.5 after:size-5 after:rounded-full after:bg-white after:shadow after:transition-transform peer-focus-visible:ring-2 peer-focus-visible:ring-blue-500 peer-focus-visible:ring-offset-2 " +
                    (rulesAccepted ? "bg-blue-700 after:translate-x-5" : "bg-slate-300")
                  }
                />
              </label>
            </div>
            <div className="flex shrink-0 flex-col gap-2 border-t border-slate-100 bg-slate-50/70 px-5 py-4 sm:flex-row sm:justify-end sm:px-7">
              <Button
                className="h-11 rounded-xl px-5"
                disabled={busy}
                onClick={() => setPendingSession(null)}
                type="button"
                variant="outline"
              >
                {t("cancel")}
              </Button>
              <Button
                className="h-11 rounded-xl bg-blue-700 px-5 text-white shadow-sm hover:bg-blue-800"
                disabled={!rulesAccepted || busy}
                onClick={confirmStart}
                type="button"
              >
                {busy ? t("starting") : t("start")}
              </Button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

function StudentHistoryJournal({ sessions }: { sessions: StudentSession[] }) {
  const { language, t } = useTestingLanguage();
  const rows = sessions.flatMap((item) => (item.session ? [{ item, session: item.session }] : []));
  const resultLabel = (item: StudentSession, session: TestSession) =>
    item.result
      ? Math.round(item.result.scorePercent) +
        "% · " +
        gradeTitle(item.result.scorePercent, session)
      : session.showResult
        ? t("waitApproval")
        : t("completed");
  const resultClass = (item: StudentSession) =>
    item.result
      ? "bg-emerald-50 text-emerald-800"
      : item.session?.showResult
        ? "bg-amber-50 text-amber-800"
        : "bg-slate-100 text-slate-600";
  return (
    <Card className="overflow-hidden p-0">
      <div className="hidden overflow-x-auto sm:block">
        <table aria-label={t("testHistory")} className="w-full min-w-[680px] text-left text-sm">
          <thead>
            <tr className="border-b border-slate-100 bg-slate-50 text-xs font-semibold text-slate-500">
              <th className="px-4 py-3">{t("date")}</th>
              <th className="px-4 py-3">{t("testName")}</th>
              <th className="px-4 py-3">{t("testing")}</th>
              <th className="px-4 py-3">{t("status")}</th>
              <th className="px-4 py-3">{t("score")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ item, session }) => (
              <tr className="border-b border-slate-50 last:border-0" key={session.id.toString()}>
                <td className="whitespace-nowrap px-4 py-3 text-slate-600">
                  {localizedDateTime(timestampDate(item.completedAt), language)}
                </td>
                <td className="px-4 py-3 font-medium text-slate-900">{session.testTitle}</td>
                <td className="px-4 py-3">
                  <span
                    className={
                      "inline-flex rounded-full px-2.5 py-1 text-xs font-medium " +
                      (session.examKind === ExamKind.GIA
                        ? "bg-violet-50 text-violet-800"
                        : "bg-blue-50 text-blue-800")
                    }
                  >
                    {session.examKind === ExamKind.GIA ? t("gia") : t("exams")}
                  </span>
                </td>
                <td className="px-4 py-3">
                  <span
                    className={
                      "inline-flex rounded-full px-2.5 py-1 text-xs font-medium " +
                      resultClass(item)
                    }
                  >
                    {item.result
                      ? t("resultPublished")
                      : item.session?.showResult
                        ? t("waitApproval")
                        : t("completed")}
                  </span>
                </td>
                <td className="px-4 py-3 font-semibold tabular-nums text-slate-800">
                  {resultLabel(item, session)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="space-y-2 p-3 sm:hidden">
        {rows.map(({ item, session }) => (
          <article
            className="rounded-xl border border-slate-200 bg-white p-3"
            key={session.id.toString()}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="m-0 break-words text-sm font-semibold text-slate-900">
                  {session.testTitle}
                </h3>
                <p className="mb-0 mt-1 text-xs text-slate-500">
                  {localizedDateTime(timestampDate(item.completedAt), language)}
                </p>
              </div>
              <span
                className={
                  "shrink-0 rounded-full px-2 py-1 text-[11px] font-medium " +
                  (session.examKind === ExamKind.GIA
                    ? "bg-violet-50 text-violet-800"
                    : "bg-blue-50 text-blue-800")
                }
              >
                {session.examKind === ExamKind.GIA ? t("gia") : t("exams")}
              </span>
            </div>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2">
              <span
                className={"rounded-full px-2 py-1 text-[11px] font-medium " + resultClass(item)}
              >
                {item.result
                  ? t("resultPublished")
                  : item.session?.showResult
                    ? t("waitApproval")
                    : t("completed")}
              </span>
              <strong className="text-sm text-slate-800">{resultLabel(item, session)}</strong>
            </div>
          </article>
        ))}
      </div>
    </Card>
  );
}

function StudentExamOverview({
  title,
  sessions,
  onViewHistory,
}: {
  title: string;
  sessions: StudentSession[];
  onViewHistory: () => void;
}) {
  const { language, t } = useTestingLanguage();
  const published = sessions.flatMap((item) => (item.result ? [item.result] : []));
  const average = published.length
    ? Math.round(published.reduce((total, item) => total + item.scorePercent, 0) / published.length)
    : null;
  return (
    <Card className="gap-3 p-3.5 sm:p-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="m-0 text-lg font-semibold text-slate-900">{title}</h2>
          <p className="mb-0 mt-0.5 text-sm text-slate-500">{t("finishedExamsAndGia")}</p>
        </div>
        <Button className="shrink-0 gap-2" type="button" variant="outline" onClick={onViewHistory}>
          {t("allHistoryButton")}
          <ChevronRight aria-hidden="true" className="size-4" />
        </Button>
      </header>
      <div className="grid gap-x-6 gap-y-2 border-y border-slate-100 py-2 sm:grid-cols-3">
        <p className="m-0 text-xs text-slate-500">
          {t("completedTests")}{" "}
          <strong className="ml-1 text-sm text-slate-900">{sessions.length}</strong>
        </p>
        <p className="m-0 text-xs text-slate-500">
          {t("publishedResults")}{" "}
          <strong className="ml-1 text-sm text-slate-900">{published.length}</strong>
        </p>
        <p className="m-0 text-xs text-slate-500">
          {t("averageResult")}{" "}
          <strong className="ml-1 text-sm text-slate-900">
            {average === null ? "—" : average + "%"}
          </strong>
        </p>
      </div>
      <div className="space-y-1.5" aria-label={t("recentTests")}>
        {sessions.slice(0, 2).map((item) => {
          const session = item.session;
          if (!session) return null;
          return (
            <div
              className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-slate-100 py-2 last:border-0"
              key={session.id.toString()}
            >
              <div className="min-w-0">
                <p className="m-0 truncate text-sm font-medium text-slate-900">
                  {session.testTitle}
                </p>
                <p className="mb-0 mt-0.5 text-xs text-slate-500">
                  {session.examKind === ExamKind.GIA ? t("gia") : t("exams")}
                  {timestampDate(item.completedAt)
                    ? " · " + localizedDateTime(timestampDate(item.completedAt), language)
                    : ""}
                </p>
              </div>
              <span
                className={
                  "shrink-0 rounded-full px-2.5 py-1 text-xs font-medium " +
                  (item.result ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-800")
                }
              >
                {item.result
                  ? Math.round(item.result.scorePercent) +
                    "% · " +
                    gradeTitle(item.result.scorePercent, session)
                  : session.showResult
                    ? t("resultWaiting")
                    : t("noPublishedResult")}
              </span>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

function StudentSessionGroup({
  title,
  sessions,
  busy,
  now,
  onStart,
}: {
  title: string;
  sessions: StudentSession[];
  busy: boolean;
  now: Date;
  onStart: (session: TestSession) => void;
}) {
  const { language, t } = useTestingLanguage();
  return (
    <section aria-label={title} className="space-y-2.5">
      <h2 className="m-0 text-lg font-semibold text-slate-900">{title}</h2>
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {sessions.map((item) => {
          const session = item.session;
          if (!session) return null;
          const completed = item.attemptStatus === AttemptStatus.COMPLETED;
          const expired = item.attemptStatus === AttemptStatus.EXPIRED;
          const inProgress = item.attemptStatus === AttemptStatus.IN_PROGRESS;
          const availability = sessionWindowState(session, now);
          const completedTitle =
            session.type === TestType.CURRENT
              ? t("currentCompleted")
              : session.examKind === ExamKind.GIA
                ? t("giaCompleted")
                : t("examCompleted");
          return (
            <Card className="gap-2.5 p-3 shadow-none sm:p-3.5" key={session.id.toString()}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="m-0 break-words text-sm font-semibold text-slate-900">
                    {session.testTitle}
                  </h3>
                  <p className="mb-0 mt-1 text-xs text-slate-500">
                    {disciplineTitle(session.discipline, session.subject)} ·{" "}
                    {educationCourseTitle(session.course)}
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap justify-end gap-1">
                  <span className="rounded-full bg-blue-50 px-2 py-1 text-[11px] text-blue-700">
                    {session.mode === SessionMode.SUPERVISED ? t("supervised") : t("independent")}
                  </span>
                  {completed && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-800">
                      <CheckCircle2 aria-hidden="true" className="size-3.5" />
                      {session.examKind === ExamKind.GIA ? t("passedGia") : t("passedExam")}
                    </span>
                  )}
                </div>
              </div>
              {session.mode === SessionMode.SUPERVISED && (
                <div className="grid grid-cols-2 gap-1.5">
                  <SessionTimeBlock
                    label={t("opens")}
                    value={localizedDateTime(timestampDate(session.opensAt), language)}
                  />
                  <SessionTimeBlock
                    label={t("closes")}
                    value={localizedDateTime(timestampDate(session.closesAt), language)}
                  />
                </div>
              )}
              <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-500">
                <span>{localizedQuestionCount(session.questionCount, language)}</span>
                <span>
                  {session.durationMinutes} {t("minutesPerAttempt")}
                </span>
                {session.type === TestType.EXAM && <span>{t("oneAttempt")}</span>}
              </div>
              {completed ? (
                <div
                  className={
                    "flex items-start gap-2.5 rounded-xl border px-3 py-2.5 " +
                    (item.result
                      ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                      : "border-blue-200 bg-blue-50 text-blue-900")
                  }
                >
                  <CheckCircle2
                    aria-hidden="true"
                    className={
                      "mt-0.5 size-4 shrink-0 " +
                      (item.result ? "text-emerald-700" : "text-blue-700")
                    }
                  />
                  <div className="min-w-0">
                    <p className="m-0 text-sm font-semibold">{completedTitle}</p>
                    {item.result ? (
                      <p className="mb-0 mt-0.5 text-xs">
                        {t("result")}: {item.result.correctCount} {t("of")} {item.result.totalCount}{" "}
                        · {Math.round(item.result.scorePercent)}% · {t("grade")}:{" "}
                        {gradeTitle(item.result.scorePercent, session)}
                      </p>
                    ) : session.showResult ? (
                      <p className="mb-0 mt-0.5 text-xs">{t("resultWaiting")}</p>
                    ) : (
                      <p className="mb-0 mt-0.5 text-xs">{t("resultHidden")}</p>
                    )}
                  </div>
                </div>
              ) : expired ? (
                <p className="m-0 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
                  {t("attemptExpired")}
                </p>
              ) : inProgress ? (
                <Button
                  className="w-full bg-blue-700 text-white hover:bg-blue-800"
                  disabled={busy}
                  onClick={() => onStart(session)}
                >
                  {t("continue")}
                </Button>
              ) : availability === "scheduled" ? (
                <p className="m-0 rounded-lg bg-blue-50 px-3 py-2 text-xs text-blue-800">
                  {t("opens")} {localizedDateTime(timestampDate(session.opensAt), language)}
                </p>
              ) : availability === "finished" || availability === "closed" ? (
                <p className="m-0 rounded-lg bg-slate-100 px-3 py-2 text-xs text-slate-600">
                  {t("windowClosed")}
                </p>
              ) : (
                <Button
                  className="w-full bg-blue-700 text-white hover:bg-blue-800"
                  disabled={busy}
                  onClick={() => onStart(session)}
                >
                  {t("start")}
                </Button>
              )}
            </Card>
          );
        })}
      </div>
    </section>
  );
}
function AttemptRunner({
  attempt,
  title,
  singleAnswer,
  autoSubmitOnLeave = false,
  busy,
  onSaveAnswer,
  onSubmit,
}: {
  attempt: Attempt;
  title: string;
  singleAnswer: boolean;
  autoSubmitOnLeave?: boolean;
  busy: boolean;
  onSaveAnswer: (questionId: bigint, optionIds: bigint[]) => Promise<void>;
  onSubmit: (
    attempt: Attempt,
    answers: { questionId: bigint; optionId: bigint }[],
    autoSubmitted: boolean,
  ) => Promise<void>;
}) {
  const { language, setLanguage, t } = useTestingLanguage();
  const [answers, setAnswers] = useState<Record<string, bigint[]>>(() =>
    attempt.answers.reduce<Record<string, bigint[]>>((current, answer) => {
      const key = answer.questionId.toString();
      return { ...current, [key]: [...(current[key] ?? []), answer.optionId] };
    }, {}),
  );
  const [answerSaveErrors, setAnswerSaveErrors] = useState<Record<string, string>>({});
  const answerSaveQueues = useRef(new Map<string, Promise<boolean>>());
  const answerSaveVersions = useRef(new Map<string, number>());
  const failedQuestionIds = useRef(new Set<string>());
  const pendingQuestionIds = useRef(new Set<string>());
  const submitting = useRef(false);
  const leaveHandled = useRef(false);
  const leaveTimer = useRef<number | null>(null);
  const screenshotHandled = useRef(false);
  const answersRef = useRef(answers);
  answersRef.current = answers;
  const [currentIndex, setCurrentIndex] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState(() => remainingSeconds(attempt));
  const [timeoutSubmitting, setTimeoutSubmitting] = useState(false);
  const [submissionInProgress, setSubmissionInProgress] = useState(false);
  const [savingCount, setSavingCount] = useState(0);
  const [submitError, setSubmitError] = useState("");
  const timeoutHandled = useRef(false);
  const serverOffsetMs = useMemo(() => {
    const serverTime = attempt.serverTime;
    return serverTime
      ? Number(serverTime.seconds) * 1000 + serverTime.nanos / 1_000_000 - Date.now()
      : 0;
  }, [attempt.serverTime]);
  const questions = attempt.questions;
  const totalQuestions = questions.length;
  const currentQuestion = questions[currentIndex];
  const currentImageUrls = useMemo(
    () =>
      (currentQuestion?.images ?? []).map((image) => bytesToDataURL(image.mimeType, image.content)),
    [currentQuestion],
  );
  const answeredCount = questions.filter(
    (question) => (answers[question.id.toString()]?.length ?? 0) > 0,
  ).length;
  const persistAnswer = useCallback(
    (questionId: bigint, optionIds: bigint[]) => {
      const key = questionId.toString();
      const version = (answerSaveVersions.current.get(key) ?? 0) + 1;
      answerSaveVersions.current.set(key, version);
      pendingQuestionIds.current.add(key);
      setSavingCount(pendingQuestionIds.current.size);
      const previous = answerSaveQueues.current.get(key) ?? Promise.resolve(true);
      const saving = previous.catch(() => false).then(() => onSaveAnswer(questionId, optionIds));
      const completed = saving.then(
        () => {
          if (answerSaveVersions.current.get(key) === version) {
            failedQuestionIds.current.delete(key);
            pendingQuestionIds.current.delete(key);
            setSavingCount(pendingQuestionIds.current.size);
            setAnswerSaveErrors((current) => {
              const next = { ...current };
              delete next[key];
              return next;
            });
          }
          return true;
        },
        (cause) => {
          if (answerSaveVersions.current.get(key) === version) {
            failedQuestionIds.current.add(key);
            pendingQuestionIds.current.delete(key);
            setSavingCount(pendingQuestionIds.current.size);
            setAnswerSaveErrors((current) => ({ ...current, [key]: errorMessage(cause) }));
          }
          return false;
        },
      );
      answerSaveQueues.current.set(key, completed);
      return completed;
    },
    [onSaveAnswer],
  );
  const progressPercent = totalQuestions
    ? Math.round(((currentIndex + 1) / totalQuestions) * 100)
    : 0;

  useEffect(() => {
    const update = () => setSecondsLeft(remainingSeconds(attempt, serverOffsetMs));
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [attempt, serverOffsetMs]);

  const submitAnswers = useCallback(
    async (autoSubmitted = false) => {
      if (submitting.current || busy) return;
      submitting.current = true;
      setSubmissionInProgress(true);
      setSubmitError("");
      try {
        await Promise.all([...answerSaveQueues.current.values()]);
        const failed = [...failedQuestionIds.current];
        const retryResults = await Promise.all(
          failed.map(async (questionId) => {
            const question = attempt.questions.find((item) => item.id.toString() === questionId);
            if (!question) return { questionId, error: t("questionMissing") };
            try {
              await onSaveAnswer(question.id, answersRef.current[questionId] ?? []);
              failedQuestionIds.current.delete(questionId);
              setAnswerSaveErrors((current) => {
                const next = { ...current };
                delete next[questionId];
                return next;
              });
              return { questionId, error: "" };
            } catch (cause) {
              const message = errorMessage(cause);
              setAnswerSaveErrors((current) => ({ ...current, [questionId]: message }));
              return { questionId, error: message };
            }
          }),
        );
        const failedRetries = retryResults.filter((item) => item.error);
        if (failedRetries.length && !autoSubmitted) {
          setSubmitError(
            "Не удалось сохранить часть ответов. Проверьте соединение и повторите завершение.",
          );
          return;
        }
        const selected = attempt.questions.flatMap((question) =>
          (answersRef.current[question.id.toString()] ?? []).map((optionId) => ({
            questionId: question.id,
            optionId,
          })),
        );
        await onSubmit(attempt, selected, autoSubmitted);
      } finally {
        submitting.current = false;
        setSubmissionInProgress(false);
      }
    },
    [attempt, busy, onSaveAnswer, onSubmit, t],
  );

  const submit = (event: FormEvent) => {
    event.preventDefault();
    finishTest();
  };

  const finishTest = () => {
    if (answeredCount < totalQuestions || busy || timeoutSubmitting || submitting.current) return;
    if (window.confirm(t("confirmFinish"))) void submitAnswers(false);
  };

  useEffect(() => {
    if (!autoSubmitOnLeave) return;
    const cancelLeaveTimer = () => {
      if (leaveTimer.current !== null) {
        window.clearTimeout(leaveTimer.current);
        leaveTimer.current = null;
      }
    };
    const scheduleLeaveSubmit = () => {
      if (leaveHandled.current || leaveTimer.current !== null) return;
      leaveTimer.current = window.setTimeout(() => {
        leaveTimer.current = null;
        if (document.visibilityState === "visible" && document.hasFocus()) return;
        if (!leaveHandled.current) {
          leaveHandled.current = true;
          void submitAnswers(true);
        }
      }, 3000);
    };
    const handleVisibility = () =>
      document.visibilityState === "hidden" ? scheduleLeaveSubmit() : cancelLeaveTimer();
    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("blur", scheduleLeaveSubmit);
    window.addEventListener("focus", cancelLeaveTimer);
    return () => {
      cancelLeaveTimer();
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("blur", scheduleLeaveSubmit);
      window.removeEventListener("focus", cancelLeaveTimer);
    };
  }, [autoSubmitOnLeave, submitAnswers]);

  useEffect(() => {
    const preventRestrictedAction = (event: Event) => event.preventDefault();
    const preventShortcuts = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      const isAppleDevice = /Mac|iPhone|iPad/.test(window.navigator.platform);
      const screenshotShortcut =
        event.key === "PrintScreen" ||
        (event.shiftKey &&
          event.metaKey &&
          (isAppleDevice ? ["3", "4", "5"].includes(key) : key === "s"));
      if (screenshotShortcut) {
        event.preventDefault();
        if (!screenshotHandled.current) {
          screenshotHandled.current = true;
          void submitAnswers(true);
        }
        return;
      }
      if ((event.ctrlKey || event.metaKey) && ["c", "x", "a", "p", "s"].includes(key))
        event.preventDefault();
    };
    document.addEventListener("copy", preventRestrictedAction);
    document.addEventListener("cut", preventRestrictedAction);
    document.addEventListener("contextmenu", preventRestrictedAction);
    document.addEventListener("dragstart", preventRestrictedAction);
    window.addEventListener("keydown", preventShortcuts, true);
    return () => {
      document.removeEventListener("copy", preventRestrictedAction);
      document.removeEventListener("cut", preventRestrictedAction);
      document.removeEventListener("contextmenu", preventRestrictedAction);
      document.removeEventListener("dragstart", preventRestrictedAction);
      window.removeEventListener("keydown", preventShortcuts, true);
    };
  }, [submitAnswers]);

  const advanceOnEnter = (event: ReactKeyboardEvent<HTMLFormElement>) => {
    if (
      event.key !== "Enter" ||
      !(event.target instanceof HTMLInputElement) ||
      (event.target.type !== "checkbox" && event.target.type !== "radio")
    )
      return;
    event.preventDefault();
    if (!busy && !timeoutSubmitting && currentIndex < totalQuestions - 1) {
      setCurrentIndex((index) => Math.min(totalQuestions - 1, index + 1));
    }
  };

  useEffect(() => {
    if (secondsLeft > 0 || timeoutHandled.current) return;
    timeoutHandled.current = true;
    setTimeoutSubmitting(true);
    void submitAnswers(true);
  }, [secondsLeft, submitAnswers]);

  return (
    <Card className="select-none p-3.5 sm:p-5">
      <form
        className="select-none space-y-4"
        onCopy={(event) => event.preventDefault()}
        onCut={(event) => event.preventDefault()}
        onContextMenu={(event) => event.preventDefault()}
        onDragStart={(event) => event.preventDefault()}
        onKeyDown={advanceOnEnter}
        onSubmit={submit}
      >
        <header className="space-y-3 border-b border-slate-100 pb-3">
          <div className="flex justify-end">
            <TestingLanguageSelect language={language} setLanguage={setLanguage} />
          </div>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="m-0 text-xs font-semibold uppercase tracking-wide text-blue-700">
                {t("testing")}
              </p>
              <h1 className="mt-1 break-words text-xl font-semibold text-slate-900">{title}</h1>
            </div>
            <span
              className={`inline-flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold tabular-nums ${secondsLeft < 60 ? "bg-red-50 text-red-700" : "bg-blue-50 text-blue-700"}`}
            >
              <Clock3 aria-hidden="true" className="size-4" />
              {formatRemaining(secondsLeft)}
            </span>
          </div>
          <div className="space-y-1.5" aria-label={t("navigation")}>
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="font-medium text-slate-700">
                {t("question")} {totalQuestions ? currentIndex + 1 : 0} {t("of")} {totalQuestions}
              </span>
              <span className="text-slate-500">
                {t("answered")} {answeredCount} {t("of")} {totalQuestions}
              </span>
            </div>
            <div
              aria-valuemax={100}
              aria-valuemin={0}
              aria-valuenow={progressPercent}
              className="h-2 overflow-hidden rounded-full bg-slate-100"
              role="progressbar"
            >
              <div
                className="h-full rounded-full bg-blue-700 transition-[width] duration-300 ease-out"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          </div>
        </header>

        {currentQuestion ? (
          <div className="space-y-2.5">
            <aside aria-label={t("navigation")} className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h2 className="m-0 text-sm font-semibold text-slate-900">{t("questions")}</h2>
                <span className="text-xs text-slate-500">
                  {answeredCount}/{totalQuestions}
                </span>
              </div>
              <div className="grid w-full grid-cols-[repeat(auto-fill,minmax(2rem,2rem))] gap-1">
                {questions.map((question, index) => {
                  const answered = (answers[question.id.toString()]?.length ?? 0) > 0;
                  const current = index === currentIndex;
                  return (
                    <button
                      aria-current={current ? "step" : undefined}
                      aria-label={`Вопрос ${index + 1}${answered ? ", отвечен" : ", без ответа"}`}
                      className={`flex size-8 shrink-0 items-center justify-center gap-0.5 rounded-md border text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 ${current ? "border-blue-700 bg-blue-700 text-white" : answered ? "border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100" : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"}`}
                      key={question.id.toString()}
                      disabled={busy || timeoutSubmitting}
                      onClick={() => setCurrentIndex(index)}
                      type="button"
                    >
                      {index + 1}
                      {answered && !current && (
                        <CheckCircle2
                          aria-hidden="true"
                          className="size-3 shrink-0 text-emerald-600"
                        />
                      )}
                    </button>
                  );
                })}
              </div>
              <div className="flex flex-wrap gap-x-3 gap-y-1 border-t border-slate-100 pt-2 text-xs text-slate-500">
                <span className="inline-flex items-center gap-1.5">
                  <span className="size-2 rounded-full bg-blue-700" />
                  {t("currentLabel")}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="size-2 rounded-full bg-emerald-500" />
                  {t("answeredLabel")}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="size-2 rounded-full bg-slate-300" />
                  {t("noAnswerLabel")}
                </span>
              </div>
            </aside>

            <section
              aria-label={`Вопрос ${currentIndex + 1}`}
              className="min-w-0 border-t border-slate-100 pt-3"
            >
              <div className="mb-3 flex items-start gap-2.5">
                <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-blue-50 text-sm font-semibold text-blue-700">
                  {currentIndex + 1}
                </span>
                <h2 className="m-0 whitespace-pre-wrap break-words pt-1 text-base font-semibold leading-6 text-slate-900 sm:text-lg">
                  {currentQuestion.prompt}
                </h2>
              </div>
              {currentImageUrls.length > 0 && (
                <div className="mb-4 flex flex-wrap gap-3">
                  {currentImageUrls.map((src, index) => (
                    <img
                      alt={`Иллюстрация к вопросу ${currentIndex + 1}`}
                      className="max-h-96 max-w-full rounded-lg border border-slate-200 object-contain"
                      key={index}
                      src={src}
                    />
                  ))}
                </div>
              )}
              <fieldset className="min-w-0 space-y-1.5">
                <legend className="sr-only">{t("options")}</legend>
                {currentQuestion.options.map((option, optionIndex) => {
                  const selected =
                    answers[currentQuestion.id.toString()]?.includes(option.id) ?? false;
                  return (
                    <label
                      className={`flex min-h-10 cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-sm transition-colors ${selected ? "border-blue-300 bg-blue-50 text-slate-900 ring-1 ring-blue-100" : "border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50"}`}
                      key={option.id.toString()}
                    >
                      <input
                        checked={selected}
                        className="size-4 shrink-0 accent-blue-700"
                        disabled={busy || timeoutSubmitting}
                        name={singleAnswer ? `answer-${currentQuestion.id}` : undefined}
                        onChange={(event) => {
                          const key = currentQuestion.id.toString();
                          const selectedOptions = answers[key] ?? [];
                          const nextOptions = singleAnswer
                            ? [option.id]
                            : event.target.checked
                              ? [...selectedOptions, option.id]
                              : selectedOptions.filter((id) => id !== option.id);
                          setAnswers((current) => ({ ...current, [key]: nextOptions }));
                          void persistAnswer(currentQuestion.id, nextOptions);
                        }}
                        type={singleAnswer ? "radio" : "checkbox"}
                      />
                      <span className="min-w-0 whitespace-pre-wrap break-words">{option.text}</span>
                      <span className="ml-auto shrink-0 text-xs text-slate-400">
                        {String.fromCharCode(65 + optionIndex)}
                      </span>
                    </label>
                  );
                })}
              </fieldset>
            </section>
            {savingCount > 0 && (
              <p className="m-0 text-xs text-slate-500" role="status">
                {t("save")}
              </p>
            )}
            {Object.entries(answerSaveErrors).map(([questionId, error]) => (
              <p
                className="m-0 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700"
                key={questionId}
                role="alert"
              >
                {t("saveError")}: {error}
              </p>
            ))}
            {submitError && (
              <p
                className="m-0 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800"
                role="alert"
              >
                {submitError}
              </p>
            )}
          </div>
        ) : (
          <p className="m-0 rounded-xl bg-amber-50 p-4 text-sm text-amber-800">
            {t("emptyAttempt")}
          </p>
        )}

        <footer className="flex flex-wrap items-center justify-between gap-2.5 border-t border-slate-100 pt-3">
          <Button
            disabled={
              busy ||
              submissionInProgress ||
              timeoutSubmitting ||
              currentIndex === 0 ||
              !currentQuestion
            }
            type="button"
            variant="outline"
            onClick={() => setCurrentIndex((index) => Math.max(0, index - 1))}
          >
            <ChevronLeft aria-hidden="true" className="mr-1 size-4" />
            {t("back")}
          </Button>
          <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
            {currentIndex < totalQuestions - 1 && (
              <Button
                className="bg-blue-700 text-white hover:bg-blue-800"
                disabled={busy || submissionInProgress || timeoutSubmitting || !currentQuestion}
                type="button"
                onClick={() => setCurrentIndex((index) => Math.min(totalQuestions - 1, index + 1))}
              >
                {t("next")}
                <ChevronRight aria-hidden="true" className="ml-1 size-4" />
              </Button>
            )}
            {totalQuestions > 0 && answeredCount === totalQuestions && (
              <Button
                className="bg-blue-700 text-white hover:bg-blue-800"
                disabled={busy || submissionInProgress || timeoutSubmitting || !currentQuestion}
                onClick={finishTest}
                type="button"
              >
                {busy || submissionInProgress ? t("sending") : t("finish")}
              </Button>
            )}
          </div>
        </footer>
        {answeredCount < totalQuestions && (
          <p className="m-0 text-right text-xs text-amber-700">{t("answerAll")}</p>
        )}
        {timeoutSubmitting && (
          <p className="m-0 text-right text-xs font-medium text-red-700">{t("timeUp")}</p>
        )}
      </form>
    </Card>
  );
}

function TabButton({
  active,
  children,
  onClick,
  disabled = false,
}: {
  active: boolean;
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      aria-selected={active}
      className={`rounded-lg px-3 py-2 text-sm font-medium transition ${active ? "bg-blue-50 text-blue-700" : "text-slate-600 hover:bg-slate-50"} ${disabled ? "cursor-not-allowed opacity-50" : ""}`}
      disabled={disabled}
      onClick={onClick}
      role="tab"
      type="button"
    >
      {children}
    </button>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1.5 block text-xs font-medium text-slate-600">{label}</span>
      {children}
    </label>
  );
}

function TimePicker({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const hourListRef = useRef<HTMLDivElement>(null);
  const minuteListRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const selectedHour = value ? Number(value.slice(0, 2)) : null;
  const selectedMinute = value ? Number(value.slice(3, 5)) : null;
  const initialHour = selectedHour ?? new Date().getHours();
  const initialMinute = selectedMinute ?? 0;
  const hours = Array.from({ length: 24 }, (_, index) => index);
  const minutes = Array.from({ length: 60 }, (_, index) => index);

  useEffect(() => {
    if (!open) return;
    const closeOnOutsideClick = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    const frame = requestAnimationFrame(() => {
      const center = (list: HTMLDivElement | null, index: number) => {
        if (!list) return;
        const rowHeight = 36;
        list.scrollTop = Math.max(0, index * rowHeight - (list.clientHeight - rowHeight) / 2);
      };
      center(hourListRef.current, initialHour);
      center(minuteListRef.current, initialMinute);
    });
    document.addEventListener("mousedown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("mousedown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open, initialHour, initialMinute]);

  const selectHour = (hour: number) =>
    onChange(`${String(hour).padStart(2, "0")}:${String(selectedMinute ?? 0).padStart(2, "0")}`);
  const selectMinute = (minute: number) =>
    onChange(
      `${String(selectedHour ?? initialHour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`,
    );
  const optionClass = (selected: boolean) =>
    `flex h-9 w-full shrink-0 items-center justify-center rounded-md text-sm tabular-nums transition ${selected ? "bg-blue-700 font-semibold text-white" : "text-slate-700 hover:bg-blue-50"}`;

  return (
    <div className="relative min-w-0" ref={rootRef}>
      <span className="mb-1.5 block text-xs font-medium text-slate-600">{label}</span>
      <button
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={`${label}${value ? `: ${value}` : ": выберите время"}`}
        className={`${inputClass} flex items-center justify-between text-left`}
        type="button"
        onClick={() => setOpen((current) => !current)}
      >
        <span className={value ? "text-slate-800 tabular-nums" : "text-slate-500"}>
          {value || "Выберите время"}
        </span>
        <span aria-hidden="true" className="ml-3 text-slate-400">
          ▾
        </span>
      </button>
      {open && (
        <div
          aria-label={`${label}: выбор времени`}
          className="absolute left-0 top-[calc(100%+0.5rem)] z-50 w-[min(18rem,calc(100vw-2rem))] rounded-xl border border-slate-200 bg-white p-3 shadow-lg"
          role="dialog"
        >
          <div className="mb-2 grid grid-cols-2 gap-2 text-center text-xs font-medium text-slate-500">
            <span>Часы</span>
            <span>Минуты</span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div
              aria-label="Часы"
              className="h-40 snap-y overflow-y-auto rounded-lg bg-slate-50 p-1"
              ref={hourListRef}
              role="listbox"
            >
              {hours.map((hour) => (
                <button
                  aria-label={`${String(hour).padStart(2, "0")} часов`}
                  aria-selected={selectedHour === hour}
                  className={optionClass((selectedHour ?? initialHour) === hour)}
                  key={hour}
                  role="option"
                  type="button"
                  onClick={() => selectHour(hour)}
                >
                  {String(hour).padStart(2, "0")}
                </button>
              ))}
            </div>
            <div
              aria-label="Минуты"
              className="h-40 snap-y overflow-y-auto rounded-lg bg-slate-50 p-1"
              ref={minuteListRef}
              role="listbox"
            >
              {minutes.map((minute) => (
                <button
                  aria-label={`${String(minute).padStart(2, "0")} минут`}
                  aria-selected={selectedMinute === minute}
                  className={optionClass((selectedMinute ?? initialMinute) === minute)}
                  key={minute}
                  role="option"
                  type="button"
                  onClick={() => selectMinute(minute)}
                >
                  {String(minute).padStart(2, "0")}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
function SessionDatePicker({
  label,
  value,
  min,
  onChange,
}: {
  label: string;
  value: string;
  min?: string;
  onChange: (value: string) => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(() =>
    startOfCalendarMonth(parseCalendarDate(value) ?? parseCalendarDate(min) ?? new Date()),
  );
  const today = dateInputValue(new Date());
  const tomorrowDate = new Date();
  tomorrowDate.setDate(tomorrowDate.getDate() + 1);
  const tomorrow = dateInputValue(tomorrowDate);
  const firstDay = new Date(month.getFullYear(), month.getMonth(), 1);
  const leadingDays = (firstDay.getDay() + 6) % 7;
  const daysInMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const calendarDays = Array.from({ length: leadingDays + daysInMonth }, (_, index) =>
    index < leadingDays
      ? null
      : new Date(month.getFullYear(), month.getMonth(), index - leadingDays + 1),
  );
  const monthLabel = new Intl.DateTimeFormat("ru-RU", { month: "long", year: "numeric" }).format(
    month,
  );
  const currentMonthKey = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, "0")}`;
  const minMonthKey = min?.slice(0, 7);

  useEffect(() => {
    if (!open) return;
    const closeOnOutsideClick = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("mousedown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  const selectDate = (date: Date) => {
    onChange(dateInputValue(date));
    setMonth(startOfCalendarMonth(date));
    setOpen(false);
  };

  return (
    <Field label={label}>
      <div className="relative" ref={rootRef}>
        <Button
          aria-expanded={open}
          aria-haspopup="dialog"
          className={`${inputClass} justify-start gap-2 text-left font-normal`}
          type="button"
          variant="outline"
          onClick={() => setOpen((current) => !current)}
        >
          <CalendarDays aria-hidden="true" className="size-4 shrink-0 text-slate-500" />
          <span className={value ? "truncate text-slate-800" : "truncate text-slate-500"}>
            {value ? formatSessionDate(parseCalendarDate(value) ?? new Date()) : "Выберите дату"}
          </span>
        </Button>
        {open && (
          <div
            aria-label="Выбор даты сессии"
            className="absolute left-0 top-[calc(100%+0.5rem)] z-40 w-[min(20rem,calc(100vw-2.5rem))] rounded-xl border border-slate-200 bg-white p-3 shadow-lg"
            role="dialog"
          >
            <div className="mb-3 flex gap-2">
              <Button
                className={`h-8 flex-1 ${value === today ? "border-blue-200 bg-blue-50 text-blue-700" : "text-slate-700"}`}
                size="sm"
                type="button"
                variant="outline"
                onClick={() => selectDate(parseCalendarDate(today) ?? new Date())}
              >
                Сегодня
              </Button>
              <Button
                className={`h-8 flex-1 ${value === tomorrow ? "border-blue-200 bg-blue-50 text-blue-700" : "text-slate-700"}`}
                size="sm"
                type="button"
                variant="outline"
                onClick={() => selectDate(parseCalendarDate(tomorrow) ?? tomorrowDate)}
              >
                Завтра
              </Button>
            </div>
            <div className="mb-2 flex items-center justify-between gap-2">
              <Button
                aria-label="Предыдущий месяц"
                className="size-8"
                disabled={Boolean(minMonthKey && currentMonthKey <= minMonthKey)}
                size="icon-sm"
                type="button"
                variant="ghost"
                onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}
              >
                <ChevronLeft aria-hidden="true" className="size-4" />
              </Button>
              <h4 className="m-0 text-sm font-semibold capitalize text-slate-800">{monthLabel}</h4>
              <Button
                aria-label="Следующий месяц"
                className="size-8"
                size="icon-sm"
                type="button"
                variant="ghost"
                onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}
              >
                <ChevronRight aria-hidden="true" className="size-4" />
              </Button>
            </div>
            <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-medium text-slate-500">
              {["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"].map((weekday) => (
                <span className="py-1" key={weekday}>
                  {weekday}
                </span>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-1">
              {calendarDays.map((date, index) => {
                if (!date)
                  return <span aria-hidden="true" className="h-9" key={`blank-${index}`} />;
                const key = dateInputValue(date);
                const selected = key === value;
                return (
                  <button
                    aria-pressed={selected}
                    className={`grid h-9 place-items-center rounded-lg text-sm transition focus-visible:outline-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:text-slate-300 ${selected ? "bg-blue-700 font-semibold text-white" : "text-slate-700 hover:bg-blue-50"}`}
                    disabled={Boolean(min && key < min)}
                    key={key}
                    onClick={() => selectDate(date)}
                    type="button"
                  >
                    {date.getDate()}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </Field>
  );
}

function parseCalendarDate(value?: string) {
  if (!value) return null;
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day);
}
function startOfCalendarMonth(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), 1);
}
function KPI({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-white px-3 py-2">
      <span className="block text-xs text-slate-500">{label}</span>
      <strong className="mt-1 block text-base text-slate-900">{value}</strong>
    </div>
  );
}

function EmptyPanel({ title, description }: { title: string; description: string }) {
  return (
    <div className="rounded-xl bg-white px-4 py-6 text-center">
      <h2 className="m-0 text-sm font-semibold text-slate-900">{title}</h2>
      <p className="mb-0 mt-1 text-xs text-slate-500">{description}</p>
    </div>
  );
}

function questionNumber(index: number, padded: boolean) {
  const value = String(index + 1);
  return padded ? value.padStart(3, "0") : value;
}

function Notice({
  tone,
  children,
  onClose,
}: {
  tone: "success" | "error";
  children: string;
  onClose: () => void;
}) {
  return (
    <div
      className={`flex items-start justify-between gap-3 rounded-xl border px-4 py-3 text-sm ${tone === "success" ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-red-200 bg-red-50 text-red-800"}`}
      role="status"
    >
      <span>{children}</span>
      <button
        aria-label="Закрыть сообщение"
        className="opacity-70 hover:opacity-100"
        onClick={onClose}
        type="button"
      >
        <X className="size-4" />
      </button>
    </div>
  );
}

const inputClass =
  "h-10 w-full min-w-0 rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-800 outline-none transition focus:border-blue-600 focus:ring-2 focus:ring-blue-100 disabled:opacity-50";

type SessionWindowState = "scheduled" | "open" | "finished" | "closed";
function timestampDate(value?: { seconds: bigint; nanos: number }) {
  return value ? new Date(Number(value.seconds) * 1000 + value.nanos / 1_000_000) : null;
}
function sessionDate(session: TestSession) {
  return timestampDate(session.opensAt) ?? timestampDate(session.createdAt);
}
function localDateKey(value: Date) {
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
}
function groupSessionsByDate(sessions: TestSession[], createdSort: "newest" | "oldest" = "newest") {
  const groups = new Map<string, { key: string; date: Date | null; sessions: TestSession[] }>();
  const createdTime = (session: TestSession) => timestampDate(session.createdAt)?.getTime() ?? 0;
  const createdDifference = (a: TestSession, b: TestSession) =>
    createdSort === "newest" ? createdTime(b) - createdTime(a) : createdTime(a) - createdTime(b);
  const dateTime = (session: TestSession) => sessionDate(session)?.getTime() ?? 0;
  const ordered = [...sessions].sort((a, b) => {
    const difference = dateTime(a) - dateTime(b);
    return difference === 0
      ? createdDifference(a, b)
      : createdSort === "newest"
        ? -difference
        : difference;
  });
  for (const session of ordered) {
    const date = sessionDate(session);
    const key = date ? localDateKey(date) : "undated";
    const group = groups.get(key) ?? { key, date, sessions: [] };
    group.sessions.push(session);
    groups.set(key, group);
  }
  return [...groups.values()]
    .map((group) => ({
      ...group,
      sessions: [...group.sessions].sort(createdDifference),
    }))
    .sort((a, b) => {
      if (!a.date) return b.date ? 1 : 0;
      if (!b.date) return -1;
      return createdSort === "newest"
        ? b.date.getTime() - a.date.getTime()
        : a.date.getTime() - b.date.getTime();
    });
}
function dateMatchesRange(
  date: Date | null,
  preset: DatePreset,
  dateFrom: string,
  dateTo: string,
  now = new Date(),
) {
  if (preset === "all") return true;
  if (!date) return false;
  let from: Date | null = null;
  let until: Date | null = null;
  if (preset === "today" || preset === "tomorrow" || preset === "week") {
    const offset = preset === "tomorrow" ? 1 : 0;
    from = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() + offset - (preset === "week" ? 6 : 0),
    );
    until = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset + 1);
  } else {
    from = dateFrom ? new Date(`${dateFrom}T00:00:00`) : null;
    until = dateTo ? new Date(`${dateTo}T00:00:00`) : null;
    if (until) until.setDate(until.getDate() + 1);
    if (!from && !until) return true;
  }
  return (!from || date >= from) && (!until || date < until);
}
function formatSessionDate(value: Date) {
  return value.toLocaleDateString("ru-RU", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}
function formatSessionClock(value?: { seconds: bigint; nanos: number }) {
  const date = timestampDate(value);
  return date ? date.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }) : "—";
}
function formatSessionDateTime(value?: { seconds: bigint; nanos: number }) {
  const date = timestampDate(value);
  return date
    ? date.toLocaleString("ru-RU", {
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "—";
}
function sessionWindowState(session: TestSession, now = new Date()): SessionWindowState {
  if (session.status === SessionStatus.CLOSED) return "closed";
  const opensAt = timestampDate(session.opensAt);
  const closesAt = timestampDate(session.closesAt);
  if (opensAt && now < opensAt) return "scheduled";
  if (closesAt && now >= closesAt) return "finished";
  return "open";
}
function studentSessionShouldDisplay(item: StudentSession, now = new Date()) {
  const session = item.session;
  if (
    !session ||
    item.attemptStatus === AttemptStatus.COMPLETED ||
    item.attemptStatus === AttemptStatus.EXPIRED
  )
    return false;
  if (item.attemptStatus === AttemptStatus.IN_PROGRESS) {
    const startedAt = timestampDate(item.startedAt);
    return Boolean(
      startedAt && now.getTime() < startedAt.getTime() + session.durationMinutes * 60_000,
    );
  }
  return true;
}
function sessionCountTitle(count: number) {
  const n = Math.abs(count) % 100;
  const last = n % 10;
  return `${count} ${n > 10 && n < 20 ? "сессий" : last === 1 ? "сессия" : last >= 2 && last <= 4 ? "сессии" : "сессий"}`;
}
function groupCountTitle(count: number) {
  const n = Math.abs(count) % 100;
  const last = n % 10;
  return `${count} ${n > 10 && n < 20 ? "групп" : last === 1 ? "группа" : last >= 2 && last <= 4 ? "группы" : "групп"}`;
}

function examKindTitle(kind: ExamKind) {
  if (kind === ExamKind.GIA) return "ГИА";
  if (kind === ExamKind.PRE_EXAM) return "Предэкзаменационное тестирование";
  return "Вид экзамена не указан";
}
function disciplineTitle(value: TestDiscipline, fallback = "") {
  if (value === TestDiscipline.ANATOMY) return "Анатомия";
  if (value === TestDiscipline.PATHOPHYSIOLOGY) return "Патофизиология";
  if (value === TestDiscipline.PHYSIOLOGY) return "Физиология";
  if (value === TestDiscipline.PEDAGOGY) return "Педагогика и методика преподавания";
  return fallback || "Дисциплина не указана";
}
function testDisciplineCode(subject: string): TestDiscipline {
  const normalized = subject.trim().toLocaleLowerCase("ru");
  if (normalized === "анатомия") return TestDiscipline.ANATOMY;
  if (normalized === "патофизиология") return TestDiscipline.PATHOPHYSIOLOGY;
  if (normalized === "физиология") return TestDiscipline.PHYSIOLOGY;
  if (normalized === "педагогика и методика преподавания") return TestDiscipline.PEDAGOGY;
  return TestDiscipline.UNSPECIFIED;
}
function testCategoryTitle(type: TestType, examKind: ExamKind) {
  return type === TestType.EXAM ? examKindTitle(examKind) : "Текущий контроль";
}
function questionCountTitle(count: number) {
  const lastTwoDigits = count % 100;
  const lastDigit = count % 10;
  const noun =
    lastTwoDigits >= 11 && lastTwoDigits <= 14
      ? "вопросов"
      : lastDigit === 1
        ? "вопрос"
        : lastDigit >= 2 && lastDigit <= 4
          ? "вопроса"
          : "вопросов";
  return `${count} ${noun}`;
}
function gradeTitle(
  scorePercent: number,
  thresholds?: Pick<
    TestSession,
    "excellentFromPercent" | "goodFromPercent" | "satisfactoryFromPercent"
  >,
) {
  if (!thresholds) return "";
  if (scorePercent >= thresholds.excellentFromPercent) return "Отлично";
  if (scorePercent >= thresholds.goodFromPercent) return "Хорошо";
  if (scorePercent >= thresholds.satisfactoryFromPercent) return "Удовлетворительно";
  return "Неудовлетворительно";
}
function categoryPath(category: CatalogCategory) {
  if (category === "exam") return ROUTER.EXAM_TEST;
  if (category === "gia") return ROUTER.TESTING + "?category=gia";
  if (category === "current") return ROUTER.TESTING + "?category=current";
  return ROUTER.TESTING;
}

function attemptStatusPresentation(status?: AttemptStatus) {
  if (status === AttemptStatus.IN_PROGRESS)
    return { title: "Проходит", className: "bg-blue-50 text-blue-700" };
  if (status === AttemptStatus.COMPLETED)
    return { title: "Завершил", className: "bg-emerald-50 text-emerald-700" };
  if (status === AttemptStatus.EXPIRED)
    return { title: "Время истекло", className: "bg-amber-50 text-amber-800" };
  return { title: "Не начинал", className: "bg-slate-100 text-slate-600" };
}

function durationTitle(seconds: number) {
  const safeSeconds = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(safeSeconds / 60);
  const rest = safeSeconds % 60;
  return minutes ? `${minutes} мин. ${rest} сек.` : `${rest} сек.`;
}

function errorMessage(cause: unknown) {
  return cause instanceof Error
    ? cause.message
    : "Не удалось выполнить запрос к сервису тестирования.";
}
function isAttemptExpired(cause: unknown) {
  return errorMessage(cause).toLowerCase().includes("test attempt time has expired");
}
function isAttemptTimeRemaining(cause: unknown) {
  return errorMessage(cause)
    .toLowerCase()
    .includes("test attempt cannot be submitted before the timer ends");
}
function remainingSeconds(attempt: Attempt, serverOffsetMs = 0) {
  const deadline = attempt.deadlineAt;
  if (deadline) {
    const deadlineMs = Number(deadline.seconds) * 1000 + deadline.nanos / 1_000_000;
    return Math.max(0, Math.ceil((deadlineMs - (Date.now() + serverOffsetMs)) / 1000));
  }
  const start = attempt.startedAt;
  if (!start) return attempt.durationSeconds;
  const startedAtMs = Number(start.seconds) * 1000 + start.nanos / 1_000_000;
  return Math.max(
    0,
    Math.ceil(
      (startedAtMs + attempt.durationSeconds * 1000 - (Date.now() + serverOffsetMs)) / 1000,
    ),
  );
}
function formatRemaining(seconds: number) {
  return `${Math.floor(seconds / 60)
    .toString()
    .padStart(2, "0")}:${(seconds % 60).toString().padStart(2, "0")}`;
}
function dateInputValue(value: Date) {
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
}
function timeInputValue(value: Date) {
  return `${String(value.getHours()).padStart(2, "0")}:${String(value.getMinutes()).padStart(2, "0")}`;
}
function localDateTimeValue(date: string, time: string) {
  if (!date || !time) return null;
  const value = new Date(`${date}T${time}:00`);
  return Number.isNaN(value.getTime()) ? null : value;
}
