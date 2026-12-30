import { lazy, Suspense, useEffect, useState, type FormEvent } from "react";
import { Eye, EyeOff, FileText, KeyRound, LoaderCircle, RefreshCw } from "lucide-react";
import { Navigate, Outlet, Route, Routes, useParams } from "react-router";
import { NotificationHistory } from "@/widgets/notifications";
import { ROUTER } from "@/shared/config/path";
import { hasServiceAccess, SERVICE_ACCESS, useUserProvider, type ServiceAccessRule } from "@/widgets/session";
import { changeMyPasswordRequest } from "@/widgets/auth/auth.api";
import { PurchasePage } from "./purchase.page";
import { AnalyticsPage } from "./analytics.page";
import { DeanEducationPage } from "./dean";
import { DormitoryPage } from "./dormitory.page";
import { EmployeeDutyAccessRequest } from "@/widgets/dormitory";
import { UsersPage } from "./users.page";
import { Button } from "@/shared/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader } from "@/shared/ui/card";
import { UserRole } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { userPermissionLabel, userRoleLabel } from "@/widgets/users/users.utils";
import { useFetchState } from "@/shared/lib/fetch-state.fn";
import type { UserFull } from "@fesmu/contract/mdm/entity/user.entity_pb";
import { UserDormitoryBuilding, UserEmployeeStatus, UserStatus as MDMUserStatus, UserStudentAbsenceReason, UserStudentAttendanceStatus, UserStudentEducationForm, UserStudentStatus } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { CommonControlState, CommonEmpty, CommonError, CommonSkeleton } from "@/shared/components/state";
import { CommonPopover } from "@/shared/components/menu";
import { CommonModal } from "@/shared/components/modal";
import { FilterBar, type FilterField } from "@/shared/components/filter";
import { DocumentType } from "@fesmu/contract/file/enum/file.enum_pb";
import type { File as StoredFile } from "@fesmu/contract/file/entity/file.entity_pb";
import { DocumentsPage } from "./documents.page";
import { DeanCertificatesPage } from "./dean";
import { MyDocumentRequestsPage } from "./my-document-requests.page";
import HomeOverviewPage from "./home-overview.page";
import { TaskAccessGate, TaskAccessProvider } from "@/features/tasks/TaskAccessProvider";
import FacilitiesPage from "./facilities.page";
import InventoryPage from "./inventory.page";
import InfrastructurePage from "./infrastructure.page";
import { QuickTaskDraftProvider } from "@/features/tasks/quick-task-request";
import "./tasks/tasks-theme.css";
const SchedulaPage = lazy(() => import("./schedula.page").then(({ SchedulaPage: page }) => ({ default: page })));
const SchedulaPlannerPage = lazy(() => import("./schedula.page").then(({ SchedulaPlannerPage: page }) => ({ default: page })));
const SchedulaWorkloadPage = lazy(() => import("./schedula.page").then(({ SchedulaWorkloadPage: page }) => ({ default: page })));
const SchedulaTermsPage = lazy(() => import("./schedula.page").then(({ SchedulaTermsPage: page }) => ({ default: page })));
const SchedulaFeedbackPage = lazy(() => import("./schedula.page").then(({ SchedulaFeedbackPage: page }) => ({ default: page })));

const TestingPage = lazy(() => import("./test.page").then(({ TestingPage: page }) => ({ default: page })));
const TasksCatalogPage = lazy(() => import("./tasks.page").then(({ default: page }) => ({ default: page })));
const MyTasksPage = lazy(() => import("./tasks/MyTasks").then(({ default: page }) => ({ default: page })));
const MyTaskPage = lazy(() => import("./tasks/MyTask").then(({ default: page }) => ({ default: page })));
const AssignedTasksPage = lazy(() => import("./tasks/AssignedTasks").then(({ default: page }) => ({ default: page })));
const AssignedTaskPage = lazy(() => import("./tasks/AssignedTask").then(({ default: page }) => ({ default: page })));
const TaskReviewPage = lazy(() => import("./tasks/TaskReview").then(({ default: page }) => ({ default: page })));
const WorkQueuesPage = lazy(() => import("./tasks/WorkQueues").then(({ default: page }) => ({ default: page })));
const TaskWorkspace = lazy(() => import("./tasks/TaskWorkspace").then(m => ({ default: m.TaskWorkspace })));
const WorkspaceList = lazy(() => import("./tasks/WorkspaceList").then(m => ({ default: m.WorkspaceList })));
const TaskArchive = lazy(() => import("./tasks/TaskArchive").then(m => ({ default: m.TaskArchive })));
const TaskSlaReportPage = lazy(() => import("./tasks/TaskSlaReport").then(({ default: page }) => ({ default: page })));
const TaskDictionariesPage = lazy(() => import("./tasks/Dictionaries").then(({ default: page }) => ({ default: page })));
const TaskServiceEditorPage = lazy(() => import("./tasks/ServiceEditor").then(({ default: page }) => ({ default: page })));
const Payslips = lazy(() => import("./payslips/ServerPayslipsPage"));
const Payroll = lazy(() => import("./payroll-analytics/ServerPayrollPage"));
const PayrollPermissions = lazy(() => import("./payroll-analytics/PayrollPermissionsPage"));

export function PageRoutes() {
  return (
    <Routes>
      <Route path={ROUTER.INDEX} element={<HomeOverviewPage />} />
      <Route element={<div className="tasks-theme"><Outlet /></div>}>
        <Route path={ROUTER.PAYSLIPS} element={<Suspense fallback={<SectionPage title="Загружаем расчётные листки…" />}><Payslips /></Suspense>} />
        <Route path={ROUTER.PAYROLL} element={<Suspense fallback={<SectionPage title="Загружаем аналитику…" />}><Payroll /></Suspense>} />
        <Route path={ROUTER.PAYROLL_ACCESS} element={<Suspense fallback={<SectionPage title="Загружаем права доступа…" />}><PayrollPermissions /></Suspense>} />
      </Route>
      <Route path={ROUTER.PROFILE} element={<ProfilePage />} />
      <Route path={ROUTER.NOTIFICATIONS} element={<NotificationHistory />} />
      <Route path={ROUTER.USERS} element={<UsersPage />} />
      <Route path={ROUTER.PURCHASE} element={<PurchasePage />} />
      <Route element={<ServiceAccess policy={SERVICE_ACCESS.facilities} deniedTitle="Нет доступа к кабинетам" />}>
        <Route path={ROUTER.FACILITIES} element={<FacilitiesPage />} />
        <Route path={ROUTER.FACILITIES_MAP} element={<InfrastructurePage />} />
      </Route>
      <Route element={<ServiceAccess policy={SERVICE_ACCESS.inventory} deniedTitle="Нет доступа к инвентаризации" />}>
        <Route path={ROUTER.INVENTORY} element={<InventoryPage />} />
      </Route>
      <Route element={<ServiceAccess policy={SERVICE_ACCESS.tasks} deniedTitle="Нет доступа к заявкам" />}>
        <Route element={<TasksModuleLayout />}>
          <Route path={ROUTER.TASKS} element={<Suspense fallback={<SectionPage title="Загружаем услуги…" />}><TasksCatalogPage /></Suspense>} />
          <Route element={<Suspense fallback={<SectionPage title="Загружаем заявки…" />}><TaskWorkspace /></Suspense>}>
            <Route path={ROUTER.TASK_WORK} element={null} />
          <Route path={ROUTER.MY_TASKS} element={<Suspense fallback={<SectionPage title="Загружаем заявки…" />}><MyTasksPage /></Suspense>} />
          <Route path={ROUTER.MY_TASK} element={<Suspense fallback={<SectionPage title="Загружаем заявку…" />}><MyTaskPage /></Suspense>} />
          <Route element={<TaskAccessGate requires="canDispatch" />}>
            <Route path={ROUTER.TASK_DISPATCH} element={<Suspense fallback={<SectionPage title="Загружаем заявки…" />}><WorkspaceList /></Suspense>} />
          </Route>
          <Route element={<TaskAccessGate requires="canViewRegistry" />}>
            <Route path={ROUTER.TASK_REGISTRY} element={<Suspense fallback={<SectionPage title="Загружаем реестр…" />}><WorkspaceList registry /></Suspense>} />
          </Route>
          <Route path={ROUTER.TASK_ARCHIVE} element={<Suspense fallback={<SectionPage title="Загружаем архив…" />}><TaskArchive /></Suspense>} />
          <Route element={<TaskAccessGate requires="canExecute" />}>
            <Route path={ROUTER.ASSIGNED_TASKS} element={<Suspense fallback={<SectionPage title="Загружаем назначенные заявки…" />}><AssignedTasksPage /></Suspense>} />
            <Route path={ROUTER.ASSIGNED_TASK} element={<Suspense fallback={<SectionPage title="Загружаем заявку…" />}><AssignedTaskPage /></Suspense>} />
          </Route>
          <Route path={ROUTER.TASK_REVIEW} element={<Suspense fallback={<SectionPage title="Загружаем проверку…" />}><TaskReviewPage /></Suspense>} />
          <Route element={<TaskAccessGate requires="canViewQueues" />}>
            <Route path={ROUTER.WORK_QUEUES} element={<Suspense fallback={<SectionPage title="Загружаем очереди…" />}><WorkQueuesPage /></Suspense>} />
            <Route path={ROUTER.QUEUE_TASK} element={<Suspense fallback={<SectionPage title="Загружаем очередь…" />}><WorkQueuesPage /></Suspense>} />
          </Route>
          <Route element={<TaskAccessGate requires="canViewAnalytics" />}>
            <Route path={ROUTER.TASK_SLA_REPORT} element={<Suspense fallback={<SectionPage title="Загружаем аналитику заявок…" />}><TaskSlaReportPage /></Suspense>} />
          </Route>
          <Route element={<ServiceAccess policy={SERVICE_ACCESS.users} deniedTitle="Нет доступа к настройке заявок" />}>
            <Route path={ROUTER.TASK_DICTIONARIES} element={<Suspense fallback={<SectionPage title="Загружаем справочники…" />}><TaskDictionariesPage /></Suspense>} />
            <Route path={ROUTER.TASK_SERVICE_NEW} element={<Suspense fallback={<SectionPage title="Загружаем услугу…" />}><TaskServiceEditorPage /></Suspense>} />
            <Route path={ROUTER.TASK_SERVICE_EDIT} element={<Suspense fallback={<SectionPage title="Загружаем услугу…" />}><TaskServiceEditorPage /></Suspense>} />
          </Route>
          </Route>
        </Route>
      </Route>
      <Route path={ROUTER.SCHEDULA} element={<Suspense fallback={<SectionPage title="Загружаю расписание…" />}><SchedulaPage /></Suspense>} />
      <Route path={ROUTER.SCHEDULA_PLANNER} element={<Suspense fallback={<SectionPage title="Загружаю планировщик…" />}><SchedulaPlannerPage /></Suspense>} />
      <Route path={ROUTER.SCHEDULA_WORKLOAD} element={<Suspense fallback={<SectionPage title="Загружаю нагрузку…" />}><SchedulaWorkloadPage /></Suspense>} />
      <Route path={ROUTER.SCHEDULA_SUBJECTS} element={<Suspense fallback={<SectionPage title="Загружаю нагрузку…" />}><SchedulaWorkloadPage /></Suspense>} />
      <Route path={ROUTER.SCHEDULA_TERMS} element={<Suspense fallback={<SectionPage title="Загружаю справочники…" />}><SchedulaTermsPage /></Suspense>} />
      <Route path={ROUTER.SCHEDULA_FEEDBACK} element={<Suspense fallback={<SectionPage title="Загружаю отзывы…" />}><SchedulaFeedbackPage /></Suspense>} />
      <Route path={ROUTER.ANALYTICS} element={<AnalyticsPage />} />
      <Route path={ROUTER.TESTING} element={<ServiceAccess policy={SERVICE_ACCESS.testing} deniedTitle="Нет доступа к тестированию"><Suspense fallback={<SectionPage title="Загружаю тестирование…" />}><TestingPage key="current-testing" /></Suspense></ServiceAccess>} />
      <Route path={ROUTER.TEST_SESSION_ANALYSIS} element={<ServiceAccess policy={SERVICE_ACCESS.testing} deniedTitle="Нет доступа к тестированию"><SessionAnalysisRoute /></ServiceAccess>} />
      <Route path={ROUTER.DORMITORY} element={<DormitoryPage />} />
      <Route path={ROUTER.DEAN_CERTIFICATES} element={<ServiceAccess policy={SERVICE_ACCESS.dean} deniedTitle="Нет доступа к разделу деканата"><DeanCertificatesPage /></ServiceAccess>} />
      <Route path={ROUTER.DEAN_STUDENTS} element={<ServiceAccess policy={SERVICE_ACCESS.dean} deniedTitle="Нет доступа к разделу деканата"><DeanStudentsPage /></ServiceAccess>} />
      <Route path={ROUTER.DEAN_EDUCATION} element={<ServiceAccess policy={SERVICE_ACCESS.dean} deniedTitle="Нет доступа к разделу деканата"><DeanEducationPage /></ServiceAccess>} />
      <Route path={ROUTER.MY_DOCUMENT_REQUESTS} element={<MyDocumentRequestsPage />} />
      <Route path={ROUTER.EDUCATION} element={<Navigate to={ROUTER.DEAN_EDUCATION} replace />} />
      <Route path={ROUTER.DOCUMENTS} element={<DocumentsPage />} />
      <Route path={ROUTER.DOCUMENTS_LEGACY} element={<DocumentsPage />} />
      <Route path={ROUTER.NOT_FOUND} element={<SectionPage title="Страница не найдена" />} />
    </Routes>
  );
}

function SessionAnalysisRoute() {
  const { sessionId } = useParams();
  if (!sessionId || !/^[1-9]\d*$/.test(sessionId)) return <SectionPage title="Сессия не найдена" />;
  return <Suspense fallback={<SectionPage title="Загружаю анализ сессии…" />}><TestingPage analysisSessionId={BigInt(sessionId)} /></Suspense>;
}

function ServiceAccess({
  children,
  policy,
  deniedTitle,
}: {
  children?: React.ReactNode;
  policy: ServiceAccessRule;
  deniedTitle: string;
}) {
  const user = useUserProvider((state) => state.user);
  return hasServiceAccess(user, policy) ? (children ?? <Outlet />) : <SectionPage title={deniedTitle} />;
}

function TasksModuleLayout() {
  const userId = useUserProvider((state) => state.userId);
  return <TaskAccessProvider key={userId?.toString() ?? "tasks-guest"}><QuickTaskDraftProvider><div className="tasks-theme"><Outlet /></div></QuickTaskDraftProvider></TaskAccessProvider>;
}

function DeanStudentsPage() {
  const searchStudents = useUserProvider((state) => state.searchStudentProfiles);
  const { list, loading, error, setList, setLoading, setError } = useFetchState<UserFull>();
  const [groups, setGroups] = useState<string[]>([]);
  const [faculties, setFaculties] = useState<{ code: number; name: string }[]>([]);
  const [errorDetails, setErrorDetails] = useState("");
  const load = async (query = "", facultyCode = 0, group = "") => {
    setLoading(true);
    setError(false);
    setErrorDetails("");
    try {
      const directory = await searchStudents(query.trim(), facultyCode, group);
      setList(directory.students);
      setFaculties(directory.faculties);
      setGroups(directory.groups);
    }
    catch (cause) {
      setError(true);
      setErrorDetails(cause instanceof Error ? cause.message : "Неизвестная ошибка запроса MDM");
    }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []);

  const filterFields: FilterField[] = [
    { name: "name", label: "Поиск по имени", type: "text", placeholder: "Введите ФИО или почту" },
    { name: "group", label: "Учебная группа", type: "select", placeholder: "Все группы", options: groups.map((group) => ({ value: group, label: group })) },
    { name: "faculty", label: "Факультет", type: "select", placeholder: "Все факультеты", options: faculties.map((faculty) => ({ value: faculty.code, label: faculty.name })) },
  ];

  return (
    <main className="min-h-screen bg-slate-100 px-3 py-5 text-slate-800 sm:px-6 sm:py-10">
      <Card className="mx-auto w-full max-w-6xl" size="lg">
        <CardHeader className="border-b border-slate-100">
          <div><h1 className="text-2xl font-semibold text-slate-900">Студенты</h1><CardDescription>Студенческие профили из MDM</CardDescription></div>
          <CardAction><span className="rounded-full bg-slate-100 px-3 py-1.5 text-xs text-slate-600">Найдено: {list.length}</span></CardAction>
        </CardHeader>
        <CardContent className="space-y-5">
          <FilterBar fields={filterFields} disabled={loading} onApply={(values) => { void load(String(values.name ?? ""), Number(values.faculty ?? 0), String(values.group ?? "")); }} onReset={() => { void load(); }} />
          <CommonControlState isLoading={loading} isError={error} isEmpty={!loading && !error && list.length === 0} loading={<CommonSkeleton />} error={<CommonError title="Не удалось загрузить студентов" description={errorDetails || "Проверьте подключение и попробуйте снова."} onRetry={() => void load()} />} empty={<CommonEmpty />}>
            <div className="overflow-x-auto"><table className="w-full min-w-[1050px] text-left text-sm"><thead><tr className="border-b border-slate-200 text-xs text-slate-500"><th className="px-3 py-3 font-medium">Студент</th><th className="px-3 py-3 font-medium">Группа</th><th className="px-3 py-3 font-medium">Курс</th><th className="px-3 py-3 font-medium">Зачётная книжка</th><th className="px-3 py-3 font-medium">Форма обучения</th><th className="px-3 py-3 font-medium">Статус</th><th className="w-28 px-3 py-3 text-center font-medium">Действия</th></tr></thead><tbody>{list.map((profile) => <tr className="border-b border-slate-100 last:border-0" key={profile.user?.id.toString()}><td className="px-3 py-3"><div className="font-medium text-slate-900">{[profile.user?.lastName, profile.user?.firstName, profile.user?.patronymic].filter(Boolean).join(" ")}</div><div className="mt-0.5 text-xs text-slate-500">{profile.user?.email || "Почта не указана"}</div></td><td className="px-3 py-3">{profile.student?.group || "—"}</td><td className="px-3 py-3">{profile.student?.course ? `${profile.student.course} курс` : "—"}</td><td className="px-3 py-3">{profile.student?.recordBook || "—"}</td><td className="px-3 py-3">{educationFormLabel(profile.student?.educationForm)}</td><td className="px-3 py-3">{studentStatusLabel(profile.student?.status)}</td><td className="w-28 px-3 py-3"><div className="flex justify-center"><StudentDocumentsCell userId={profile.user?.id} /></div></td></tr>)}</tbody></table></div>
          </CommonControlState>
        </CardContent>
      </Card>
    </main>
  );
}

function StudentDocumentsCell({ userId }: { userId?: bigint }) {
  const generate = useUserProvider((state) => state.generateStudentDocument);
  const download = useUserProvider((state) => state.downloadUserDocument);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  async function downloadFile(file: StoredFile) {
    if (!userId) return;
    setBusy(`download-${file.id}`); setError("");
    try {
      const bytes = await download(file.id);
      const blob = new Blob([bytes.slice().buffer as ArrayBuffer], { type: file.mimeType || "application/octet-stream" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a"); link.href = url; link.download = file.fileName; link.click(); URL.revokeObjectURL(url);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Не удалось скачать документ"); }
    finally { setBusy(""); }
  }

  async function createDocument(type: DocumentType) {
    if (!userId) return;
    setBusy(`create-${type}`); setError("");
    try {
      const created = await generate(userId, type);
      await downloadFile(created);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Не удалось создать справку"); }
    finally { setBusy(""); }
  }

  return <div className="min-w-8 space-y-2">
    <div className="flex justify-center">
      <CommonPopover items={[
        { label: busy === `create-${DocumentType.STUDY_CERTIFICATE}` ? "Создаю справку…" : "Сформировать справку", icon: busy === `create-${DocumentType.STUDY_CERTIFICATE}` ? <LoaderCircle className="size-4 animate-spin" /> : <FileText className="size-4" />, disabled: Boolean(busy), onClick: () => void createDocument(DocumentType.STUDY_CERTIFICATE) },
        { label: busy === `create-${DocumentType.ENROLLMENT_APPLICATION}` ? "Создаю заявление…" : "Сформировать заявление", icon: busy === `create-${DocumentType.ENROLLMENT_APPLICATION}` ? <LoaderCircle className="size-4 animate-spin" /> : <FileText className="size-4" />, disabled: Boolean(busy), onClick: () => void createDocument(DocumentType.ENROLLMENT_APPLICATION) },
      ]} />
    </div>
    {error && <p className="m-0 max-w-xs text-xs text-red-700" role="alert">{error}</p>}
  </div>;
}

function educationFormLabel(value?: UserStudentEducationForm) { return ({ [UserStudentEducationForm.BUDGET]: "Бюджет", [UserStudentEducationForm.TARGET]: "Целевое", [UserStudentEducationForm.CONTRACT]: "Договор", [UserStudentEducationForm.SPECIAL_QUOTA]: "Особая квота" } as Record<number, string>)[value ?? 0] ?? "Не указана"; }
function studentStatusLabel(value?: UserStudentStatus) { return ({ [UserStudentStatus.STUDYING]: "Обучается", [UserStudentStatus.EXPELLED]: "Отчислен", [UserStudentStatus.ACADEMIC_LEAVE]: "Академический отпуск", [UserStudentStatus.RESTORED]: "Восстановлен", [UserStudentStatus.GRADUATED]: "Выпустился", [UserStudentStatus.TRANSFERRED]: "Переведён" } as Record<number, string>)[value ?? 0] ?? "Не указан"; }

function ProfilePage() {
  const { status, user, availableUsers, fetchUsers, fetchById, fetchFullByID } = useUserProvider();
  const [fullProfile, setFullProfile] = useState<UserFull | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileError, setProfileError] = useState("");
  const [profileReload, setProfileReload] = useState(0);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [passwordConfirmation, setPasswordConfirmation] = useState("");
  const [passwordMessage, setPasswordMessage] = useState("");
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [passwordDialogOpen, setPasswordDialogOpen] = useState(false);
  const [visiblePasswords, setVisiblePasswords] = useState({ current: false, next: false, confirmation: false });
  const canManageUsers = user?.roles.includes(UserRole.ADMIN) ?? false;
  const canChangeLocalPassword = user?.roles.includes(UserRole.STUDENT) === true && !user.roles.includes(UserRole.EMPLOYEE);

  const student = fullProfile?.student;
  const employee = fullProfile?.employee;
  const dormitory = fullProfile?.dormitory;
  const hasStudentData = Boolean(student && (
    student.recordBook || student.group || student.faculty || student.facultyCode || Number(student.course) > 0
    || student.admissionYear > 0 || student.educationForm || student.status || student.dean || student.education.length > 0
  ));
  const hasEmployeeData = Boolean(employee);
  const hasDormitoryData = Boolean(dormitory && (
    dormitory.building || dormitory.room
  ));
  const hasProfileData = hasStudentData || hasEmployeeData || hasDormitoryData;
  const hasLinkedProfile = user?.roles.some((role) => role === UserRole.STUDENT || role === UserRole.EMPLOYEE) ?? false;

  const resetPasswordForm = () => {
    setCurrentPassword("");
    setNewPassword("");
    setPasswordConfirmation("");
    setPasswordMessage("");
    setVisiblePasswords({ current: false, next: false, confirmation: false });
  };

  const submitPasswordChange = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setPasswordMessage("");
    if (newPassword !== passwordConfirmation) { setPasswordMessage("Новые пароли не совпадают."); return; }
    setPasswordSaving(true);
    try {
      await changeMyPasswordRequest(currentPassword, newPassword);
      setCurrentPassword(""); setNewPassword(""); setPasswordConfirmation("");
      setPasswordMessage("Пароль изменён.");
    } catch (error) {
      setPasswordMessage(error instanceof Error ? error.message : "Не удалось изменить пароль.");
    } finally { setPasswordSaving(false); }
  };

  useEffect(() => {
    if (import.meta.env.DEV && canManageUsers) void fetchUsers();
  }, [canManageUsers, fetchUsers]);

  useEffect(() => {
    if (!user) {
      setFullProfile(null);
      return;
    }
    let cancelled = false;
    setFullProfile(null);
    setProfileLoading(true);
    setProfileError("");
    void fetchFullByID(user.id).then((profile) => {
      if (!cancelled) setFullProfile(profile);
    }).catch((error) => {
      if (!cancelled) setProfileError(error instanceof Error ? error.message : "Не удалось загрузить учебный профиль.");
    }).finally(() => {
      if (!cancelled) setProfileLoading(false);
    });
    return () => { cancelled = true; };
  }, [fetchFullByID, profileReload, user?.id]);

  return (
    <main className="min-h-screen bg-slate-100 px-3 py-5 text-slate-800 sm:px-6 sm:py-10">
      <Card className="mx-auto w-full max-w-5xl py-0" size="lg">
        <CardHeader className="flex flex-col gap-4 border-b border-slate-100 py-5 sm:flex-row sm:items-start sm:justify-between sm:gap-6 sm:py-6">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-3">
              {user && <span aria-hidden="true" className="grid size-12 shrink-0 place-items-center rounded-full bg-slate-900 text-sm font-semibold text-white">{profileInitials(user.firstName, user.lastName)}</span>}
              <div className="min-w-0">
                <h1 className="m-0 text-2xl font-semibold text-slate-900">Профиль</h1>
                <CardDescription className="mt-1 break-words">
                  {status === "loading" ? "Загружаю данные…" : user ? `${user.lastName} ${user.firstName} ${user.patronymic ?? ""}`.trim() : "Не удалось загрузить пользователя"}
                </CardDescription>
                {user && <div className="mt-2 flex flex-wrap gap-1.5">{user.roles.map((role) => <span key={role} className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-600">{userRoleLabel(role)}</span>)}</div>}
              </div>
            </div>
          </div>
          <CardAction className="w-full sm:w-auto">
            <div className="flex min-w-0 items-start justify-between gap-2 sm:justify-end">
              <div className="flex min-w-0 flex-col items-start gap-2 sm:items-end">
                <span className="max-w-full break-all rounded-full bg-slate-100 px-3 py-1.5 text-xs font-medium text-slate-600 sm:max-w-sm">
                  UUID: {user?.uuid ?? "—"}
                </span>
                {import.meta.env.DEV && canManageUsers && (
                  <label className="flex items-center gap-2 text-xs text-slate-500">
                    Тестовый профиль
                    <select
                      aria-label="Тестовый профиль"
                      className="max-w-44 rounded-md border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-700"
                      value={user?.id.toString() ?? ""}
                      onChange={(event) => void fetchById(BigInt(event.target.value))}
                    >
                      {availableUsers.map((candidate) => (
                        <option key={candidate.id.toString()} value={candidate.id.toString()}>
                          {candidate.firstName} {candidate.lastName} · {candidate.uuid}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
              {user && <CommonPopover items={[
                {
                  label: profileLoading ? "Обновление данных…" : "Обновить данные MDM",
                  icon: <RefreshCw aria-hidden="true" className={`size-4 ${profileLoading ? "animate-spin" : ""}`} />,
                  disabled: profileLoading,
                  onClick: () => setProfileReload((value) => value + 1),
                },
                ...(canChangeLocalPassword ? [{
                  label: "Сменить пароль",
                  icon: <KeyRound aria-hidden="true" className="size-4" />,
                  onClick: () => { resetPasswordForm(); setPasswordDialogOpen(true); },
                }] : []),
              ]} />}
            </div>
          </CardAction>
        </CardHeader>
        {user && (
          <CardContent className="space-y-4 py-5 sm:py-6">
            <div>
              <h2 className="mb-1 mt-0 text-lg font-semibold text-slate-900">Контактные данные</h2>
              <p className="m-0 text-sm text-slate-500">Сведения учётной записи, связанные с вашим профилем.</p>
            </div>
            <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <ProfileField label="Имя" value={user.firstName} />
              <ProfileField label="Фамилия" value={user.lastName} />
              <ProfileField label="Отчество" value={user.patronymic} />
              <ProfileField label="Электронная почта" value={user.email} />
              <ProfileField label="Телефон" value={user.phone} />
              <ProfileField
                label="Дата рождения"
                value={user.birthday ? new Date(Number(user.birthday.seconds) * 1000).toLocaleDateString("ru-RU") : ""}
              />
              <ProfileField label="Статус учётной записи" value={user.status ? userStatusLabel(user.status) : ""} />
              <ProfileField label="Дата создания записи" value={formatProfileTimestamp(user.createdAt)} />
              <ProfileField label="Последнее обновление" value={formatProfileTimestamp(user.updatedAt)} />
            </dl>
          </CardContent>
        )}
        {user && <CardContent className="border-t border-slate-100 py-5 sm:py-6">
          <div className="mb-4">
            <h2 className="mb-1 mt-0 text-lg font-semibold text-slate-900">Роли и права доступа</h2>
            <p className="m-0 text-sm text-slate-500">Какие разделы и действия доступны вашей учётной записи.</p>
          </div>
          <div className="grid gap-3 lg:grid-cols-2">
            <ProfileList label="Роли" values={user.roles.map(userRoleLabel)} emptyText="Роли не назначены." />
            <ProfileList label="Итоговые права" values={(user.permission?.permissions ?? []).map(userPermissionLabel)} emptyText="Права не назначены." />
            <ProfileList label="Права, назначенные напрямую" values={(user.permission?.directPermissions ?? []).map(userPermissionLabel)} emptyText="Прямых назначений нет." />
            <ProfileList label="Группы прав" values={(user.permission?.groups ?? []).map((group) => group.name)} emptyText="Группы не назначены." />
          </div>
        </CardContent>}
        {(user?.roles.includes(UserRole.EMPLOYEE) || Boolean(employee)) && <EmployeeDutyAccessRequest />}
        {user && (profileLoading || profileError || hasProfileData || hasLinkedProfile) && <CardContent className="space-y-4 border-t border-slate-100 py-5 sm:py-6">
          <div>
            <h2 className="mb-1 mt-0 text-lg font-semibold text-slate-900">Сведения из профиля ДВГМУ</h2>
            <p className="m-0 text-sm text-slate-500">Данные студента, сотрудника и общежития собраны по типу профиля.</p>
          </div>
          {profileLoading && <p className="m-0 text-sm text-slate-500" role="status">Загружаю сведения из MDM…</p>}
          {profileError && <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3" role="alert"><p className="m-0 text-sm text-slate-700">{profileError}</p><Button type="button" size="sm" variant="outline" onClick={() => setProfileReload((value) => value + 1)}>Повторить</Button></div>}
          {hasStudentData && student && <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
            <h3 className="mb-4 mt-0 text-base font-semibold text-slate-900">Данные студента</h3>
            <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <ProfileField label="ID профиля студента" value={student.id.toString()} />
              <ProfileField label="Номер зачётной книжки" value={student.recordBook} />
              <ProfileField label="Учебная группа" value={student.group} />
              <ProfileField label="Факультет" value={student.faculty || (student.facultyCode ? `Код ${student.facultyCode}` : "")} />
              <ProfileField label="Курс" value={Number(student.course) > 0 ? `${Number(student.course)} курс` : ""} />
              <ProfileField label="Год поступления" value={student.admissionYear ? String(student.admissionYear) : ""} />
              <ProfileField label="Форма обучения" value={student.educationForm ? educationFormLabel(student.educationForm) : ""} />
              <ProfileField label="Статус обучения" value={student.status ? studentStatusLabel(student.status) : ""} />
              <ProfileField label="Декан" value={student.dean} />
              <ProfileField label="Профиль создан" value={formatProfileTimestamp(student.createdAt)} />
              <ProfileField label="Профиль обновлён" value={formatProfileTimestamp(student.updatedAt)} />
            </dl>
            {student.education.length > 0 && <div className="mt-4 space-y-2">
              <h4 className="mb-3 mt-0 text-sm font-semibold text-slate-700">Дисциплины и успеваемость · {student.education.length}</h4>
              <div className="space-y-2">
                {student.education.map((record, index) => <article className="rounded-lg border border-slate-200 bg-slate-50 p-3" key={`${record.subject}-${record.semester}-${index}`}>
                  <h5 className="m-0 text-sm font-semibold text-slate-800">{record.subject || `Дисциплина ${index + 1}`}</h5>
                  <dl className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    <ProfileField label="Преподаватель" value={record.teacher} />
                    <ProfileField label="Семестр" value={record.semester} />
                    <ProfileField label="Дата занятия" value={formatProfileTimestamp(record.lessonDate)} />
                    <ProfileField label="Оценка" value={record.grade ? String(record.grade) : ""} />
                    <ProfileField label="Посещение" value={attendanceLabel(record.attendance)} />
                    <ProfileField label="Причина отсутствия" value={absenceReasonLabel(record.absenceReason)} />
                    <ProfileField label="Примечание" value={record.note} />
                  </dl>
                </article>)}
              </div>
            </div>}
          </section>}
          {hasEmployeeData && employee && <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
            <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="m-0 text-base font-semibold text-slate-900">Данные сотрудника</h3>
              <span className="text-sm text-slate-500">Назначений: {employee.appointments.length}</span>
            </div>
            <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <ProfileField label="ID профиля сотрудника" value={employee.id.toString()} />
              <ProfileField label="Статус сотрудника" value={employee.status ? employeeStatusLabel(employee.status) : ""} />
              <ProfileField label="Профиль создан" value={formatProfileTimestamp(employee.createdAt)} />
              <ProfileField label="Профиль обновлён" value={formatProfileTimestamp(employee.updatedAt)} />
            </dl>
            {employee.appointments.length > 0 ? <div className="mt-4 space-y-3">
              <h4 className="mb-0 mt-0 text-sm font-semibold text-slate-700">Должности и занятость</h4>
              {employee.appointments.map((appointment, index) => <article key={appointment.id.toString()} className="rounded-lg border border-slate-200 bg-slate-50 p-3 sm:p-4">
                <h5 className="m-0 text-sm font-semibold text-slate-900">Назначение {index + 1}</h5>
                <dl className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <ProfileField label="Статус занятости" value={appointment.employmentStatus} />
                  <ProfileField label="Нагрузка" value={appointment.workload > 0 ? formatWorkload(appointment.workload) : "Не указана"} />
                  <ProfileField label="ID должности" value={appointment.positionId ? appointment.positionId.toString() : ""} />
                  <ProfileField label="Сведения из кадрового источника" value={appointment.sourceDetails} />
                </dl>
              </article>)}
            </div> : <p className="mb-0 mt-4 text-sm text-slate-500">Назначения сотрудника пока не указаны.</p>}
          </section>}
          {hasDormitoryData && dormitory && <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
            <h3 className="mb-4 mt-0 text-base font-semibold text-slate-900">Проживание в общежитии</h3>
            <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <ProfileField label="ID профиля проживания" value={dormitory.id.toString()} />
              <ProfileField label="Общежитие" value={dormitory.building === UserDormitoryBuilding.USER_DORMITORY_BUILDING_2 ? "Общежитие № 2" : dormitory.building === UserDormitoryBuilding.USER_DORMITORY_BUILDING_3 ? "Общежитие № 3" : dormitory.building === UserDormitoryBuilding.USER_DORMITORY_BUILDING_4 ? "Общежитие № 4" : ""} />
              <ProfileField label="Комната" value={dormitory.room} />
              <ProfileField label="Профиль создан" value={formatProfileTimestamp(dormitory.createdAt)} />
              <ProfileField label="Профиль обновлён" value={formatProfileTimestamp(dormitory.updatedAt)} />
            </dl>
          </section>}
          {!profileLoading && !profileError && !hasProfileData && <p className="m-0 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">Связанные сведения студента или сотрудника пока не добавлены.</p>}
        </CardContent>}
        {status === "error" && <CardContent><p className="m-0 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700" role="alert">Не удалось загрузить данные пользователя.</p></CardContent>}
      </Card>
      <CommonModal
        open={passwordDialogOpen}
        onOpenChange={(open) => { setPasswordDialogOpen(open); if (!open) resetPasswordForm(); }}
        title="Сменить пароль"
        description="Подтверди текущий пароль и укажи новый. Минимум 8 символов."
        className="gap-4 sm:p-6"
      >
        <form className="space-y-4" onSubmit={submitPasswordChange}>
          <PasswordField label="Текущий пароль" autoComplete="current-password" value={currentPassword} visible={visiblePasswords.current} onChange={(value) => setCurrentPassword(value)} onToggle={() => setVisiblePasswords((state) => ({ ...state, current: !state.current }))} />
          <PasswordField label="Новый пароль" autoComplete="new-password" value={newPassword} visible={visiblePasswords.next} onChange={(value) => setNewPassword(value)} onToggle={() => setVisiblePasswords((state) => ({ ...state, next: !state.next }))} minLength={8} />
          <PasswordField label="Повтор нового пароля" autoComplete="new-password" value={passwordConfirmation} visible={visiblePasswords.confirmation} onChange={(value) => setPasswordConfirmation(value)} onToggle={() => setVisiblePasswords((state) => ({ ...state, confirmation: !state.confirmation }))} minLength={8} />
          {passwordMessage && <p className="m-0 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700" role="status">{passwordMessage}</p>}
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" onClick={() => setPasswordDialogOpen(false)}>Отмена</Button>
            <Button type="submit" disabled={passwordSaving || newPassword.length < 8}>{passwordSaving ? "Сохраняю…" : "Сохранить пароль"}</Button>
          </div>
        </form>
      </CommonModal>
    </main>
  );
}

function ProfileField({ label, value }: { label: string; value?: string | null }) {
  if (!value?.trim()) return null;
  return (
    <div className="min-w-0 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2.5">
      <dt className="text-xs font-medium text-slate-500">{label}</dt>
      <dd className="mt-1 break-words text-sm font-medium leading-5 text-slate-800">{value}</dd>
    </div>
  );
}

function ProfileList({ label, values, emptyText }: { label: string; values: string[]; emptyText: string }) {
  return (
    <section className="min-w-0 rounded-xl border border-slate-200 bg-white p-4">
      <h3 className="m-0 text-base font-semibold text-slate-800">{label}</h3>
      {values.length > 0 ? <ul className="mt-3 flex list-none flex-wrap gap-2 p-0">
        {values.map((value, index) => <li className="max-w-full break-words rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700 ring-1 ring-slate-200" key={`${value}-${index}`}>{value}</li>)}
      </ul> : <p className="mb-0 mt-2 text-sm text-slate-500">{emptyText}</p>}
    </section>
  );
}

function formatProfileTimestamp(timestamp?: { seconds: bigint }) {
  if (!timestamp) return "";
  const date = new Date(Number(timestamp.seconds) * 1000);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString("ru-RU");
}

function profileInitials(firstName: string, lastName: string) {
  return `${firstName[0] ?? ""}${lastName[0] ?? ""}`.toLocaleUpperCase("ru") || "ДВ";
}

function formatWorkload(value: number) {
  const formatted = value.toLocaleString("ru-RU");
  if (!Number.isInteger(value)) return `${formatted} ставки`;
  const lastTwoDigits = Math.abs(value) % 100;
  const lastDigit = Math.abs(value) % 10;
  const unit = lastTwoDigits >= 11 && lastTwoDigits <= 14 ? "ставок" : lastDigit === 1 ? "ставка" : lastDigit >= 2 && lastDigit <= 4 ? "ставки" : "ставок";
  return `${formatted} ${unit}`;
}

function userStatusLabel(status: MDMUserStatus) {
  return ({
    [MDMUserStatus.ACTIVE]: "Активна",
    [MDMUserStatus.INACTIVE]: "Неактивна",
  } as Partial<Record<MDMUserStatus, string>>)[status] ?? "Не указан";
}

function employeeStatusLabel(status: UserEmployeeStatus) {
  return ({
    [UserEmployeeStatus.USER_PRESENCE_STATUS_AVAILABLE]: "Работает",
    [UserEmployeeStatus.USER_PRESENCE_STATUS_VACATION]: "В отпуске",
    [UserEmployeeStatus.USER_PRESENCE_STATUS_SICK_LEAVE]: "На больничном",
    [UserEmployeeStatus.USER_PRESENCE_STATUS_PARENTAL_LEAVE]: "В отпуске по уходу за ребёнком",
    [UserEmployeeStatus.USER_PRESENCE_STATUS_OUT_OF_OFFICE]: "Отсутствует",
    [UserEmployeeStatus.USER_PRESENCE_STATUS_BUSINESS_TRIP]: "В командировке",
  } as Partial<Record<UserEmployeeStatus, string>>)[status] ?? "Не указан";
}

function attendanceLabel(status?: UserStudentAttendanceStatus) {
  return ({
    [UserStudentAttendanceStatus.PRESENT]: "Присутствовал",
    [UserStudentAttendanceStatus.ABSENT]: "Отсутствовал",
    [UserStudentAttendanceStatus.EXCUSED]: "Отсутствие подтверждено",
    [UserStudentAttendanceStatus.LATE]: "Опоздал",
  } as Partial<Record<UserStudentAttendanceStatus, string>>)[status ?? UserStudentAttendanceStatus.UNSPECIFIED] ?? "";
}

function absenceReasonLabel(reason?: UserStudentAbsenceReason) {
  return ({
    [UserStudentAbsenceReason.ILLNESS]: "Болезнь",
    [UserStudentAbsenceReason.FAMILY]: "Семейные обстоятельства",
    [UserStudentAbsenceReason.UNIVERSITY_EVENT]: "Мероприятие университета",
    [UserStudentAbsenceReason.TRANSPORT]: "Транспортные обстоятельства",
    [UserStudentAbsenceReason.UNEXCUSED]: "Без уважительной причины",
    [UserStudentAbsenceReason.OTHER]: "Другая причина",
  } as Partial<Record<UserStudentAbsenceReason, string>>)[reason ?? UserStudentAbsenceReason.UNSPECIFIED] ?? "";
}

function PasswordField({
  label,
  autoComplete,
  value,
  visible,
  onChange,
  onToggle,
  minLength,
}: {
  label: string;
  autoComplete: string;
  value: string;
  visible: boolean;
  onChange: (value: string) => void;
  onToggle: () => void;
  minLength?: number;
}) {
  return (
    <label className="block space-y-1.5 text-sm font-medium text-slate-700">
      <span>{label}</span>
      <span className="relative block">
        <input
          className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 pr-11 text-base text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
          type={visible ? "text" : "password"}
          autoComplete={autoComplete}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          minLength={minLength}
          required
        />
        <button
          type="button"
          aria-label={visible ? `Скрыть поле «${label}»` : `Показать поле «${label}»`}
          onClick={onToggle}
          className="absolute inset-y-0 right-1 grid size-8 place-items-center self-center rounded-md text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 focus-visible:outline-2 focus-visible:outline-blue-700"
        >
          {visible ? <EyeOff aria-hidden="true" className="size-4" /> : <Eye aria-hidden="true" className="size-4" />}
        </button>
      </span>
    </label>
  );
}

function SectionPage({ title }: { title: string }) {
  return (
    <main className="min-h-screen bg-slate-100 px-3 py-5 text-slate-800 sm:px-6 sm:py-14">
      <Card className="mx-auto w-full max-w-[720px]" size="lg">
        <CardHeader>
          <h1 className="m-0 text-2xl font-semibold text-slate-900">{title}</h1>
          <CardDescription>Раздел пока находится в разработке.</CardDescription>
        </CardHeader>
      </Card>
    </main>
  );
}
