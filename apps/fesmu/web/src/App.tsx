import { DORMITORY_PERMISSIONS, TESTING_PERMISSIONS } from "@/shared/config/permissions";
import { TaskArchive } from "@/page/tasks/TaskArchive";
import { WorkspaceList } from "@/page/tasks/WorkspaceList";
import { TaskWorkspace } from "@/page/tasks/TaskWorkspace";
import { TaskAccessGate, TaskAccessProvider } from "@/features/tasks/TaskAccessProvider";
import { QuickTaskDraftProvider } from "@/features/tasks/quick-task-request";
import { lazy, Suspense } from "react";
import { Can } from "@/features/access";
import { useUserProvider } from "@/features/provider/user.provider";
import { usePayrollAccess } from "@/features/salaria/payroll-access";
import { CommonServiceError } from "@/shared/components/state";
import { Navigate, Outlet, Route, Routes, useLocation } from "react-router-dom";
import { Layout, PublicLayout } from "./widgets/layout";
import type { UserRole } from "@fesmu/contract/fesmu/enum/v1/user.enum_pb";
import { PermissionGate, RoleGate, UserGate } from "./widgets/user-gate";
import { PermissionAction, PermissionSection, PURCHASE_SECTIONS, permsFor, permsForAny } from "./shared/config/permissions";
import CertificatesPage from "./page/admin/certificates/Certificates";
import DeaneryStudentsPage from "./page/deanery/DeaneryStudents";
import { ACCESS, HALL_ACCESS, PURCHASE_ACCESS, isLocalStaff } from "./shared/config/access";
import { legacyCampusLocation, LEGACY_LK_PREFIXES, LK, payrollDemo, payrollServer, payslipsDemo, ROUTE } from "./shared/config/path";
import { DocsPage } from "./page/Docs";
import FacilitiesPage from "./page/Facilities";
import InfrastructurePage, { BasicMapPage } from "./page/Infrastructure";
import InventoryPage from "./page/Inventory";
import UserPage from "./page/User";
import StudentPage from "./page/Student";
import EmployeePage from "./page/Employee";
import TicketsPage from "./page/Tickets";
import TasksPage from "./page/Tasks";
import MyTaskPage from "./page/tasks/MyTask";
import MyTasksPage from "./page/tasks/MyTasks";
import AssignedTaskPage from "./page/tasks/AssignedTask";
import AssignedTasksPage from "./page/tasks/AssignedTasks";
import TaskReviewPage from "./page/tasks/TaskReview";
import TaskSlaReportPage from "./page/tasks/TaskSlaReport";
import WorkQueuesPage from "./page/tasks/WorkQueues";
import TaskDictionaries from "./page/tasks/Dictionaries";
import TaskServiceEditor from "./page/tasks/ServiceEditor";
import { ENV } from "./shared/config/env";
import SchedulePage from "./page/Schedule";
import SchedulaTermsPage from "./page/SchedulaTerms";
import SchedulaPlannerPage from "./page/SchedulaPlanner";
import SchedulaWorkloadPage from "./page/SchedulaWorkload";
import SchedulaPage from "./page/Schedula";
import SchedulaFeedbackPage from "./page/SchedulaFeedback";
import PublicSchedulaPage from "./page/public/Schedula";
import ScheduleEditorPage from "./page/ScheduleEditor";
import ScheduleHallPage, { MyHallBookingsPage } from "./page/ScheduleHall";
import ComputerClassPage from "./page/ComputerClass";
import TestBuilderPage from "./page/TestBuilder";
 import ExamV2Page, {MyExamResultsPage} from "./page/ExamV2";
import ExamTestingPublicPage from "./page/public/ExamTestingPublic";
import { TestVersion } from "@fesmu/contract/fesmu/enum/v1/test.enum_pb";
import TestSessionsPage from "./page/TestSessions";
import TestSessionResultsPage from "./page/TestSessionResults";
import PurchaseV2Page from "./page/PurchaseV2";
import PurchaseV3Page from "./page/PurchaseV3";
import LibraryPage from "./page/Library";
import LibraryItemPage from "./page/LibraryItem";
import ManualsPage from "./page/Manuals";
import ManualReadPage from "./page/ManualRead";
import ManualEditorPage from "./page/ManualEditor";
import AnalyticSurveysPage from "./page/analytics/Surveys";
import AnalyticSurveyPage from "./page/analytics/Survey";
import AnalyticReportPage from "./page/analytics/Report";
import AnalyticReportDetailPage from "./page/analytics/ReportDetail";
import AnalyticReportCategoryPage from "./page/analytics/ReportCategory";
import { HallBookingPage, PublicComputerClassPage, PublicManualReadPage, PublicManualsPage, PublicSchedulePage, PublicScheduleHallPage, PublicVaccinationPage, ScheduleCollectPage, TestTakePage, QuestionPage } from "./page/public";
import { NotFoundPage } from "./page/state";
import StudentCabinetPage from "./page/cabinet";
import ProfilePage from "./page/Profile";
import AuthAdminPage from "./page/admin/auth";
import DebtorAdminPage from "./page/admin/debtors";
import VaccinationAdminPage from "./page/admin/vaccination";
import NotificationsPage from "./page/Notifications";
import { InboxProvider } from "@/widgets/notifications";
import HomePage from "./page/Home";

const LocalPayslips = payslipsDemo && lazy(payslipsDemo.load);

const LocalPayroll = payrollDemo && lazy(payrollDemo.load);
const ServerPayroll = payrollServer && lazy(payrollServer.summary.load);
const PayrollPermissions = payrollServer && lazy(payrollServer.permissions.load);
const PayrollAccessProvider = payrollServer && lazy(payrollServer.loadProvider);

const SurveyDashboard = lazy(() => import("@/features/campus/page/analytics.page").then(m => ({ default: m.AnalyticsPage })));
const Grades = lazy(() => import("@/features/campus/page/dean-education/dean-education.page").then(m => ({ default: m.DeanEducationPage })));
const Clinic = lazy(() => import("@/features/campus/Clinic"));
const Campus = lazy(() => import("@/features/campus/Campus"));

function CabinetLayout() {
  const uuid = useUserProvider((s) => s.user?.uuid);
  const layout = (
    <InboxProvider key={uuid}>
      {ENV.LOCAL_TASKS ? (
        <TaskAccessProvider>
          <QuickTaskDraftProvider><Layout /></QuickTaskDraftProvider>
        </TaskAccessProvider>
      ) : <Layout />}
    </InboxProvider>
  );
  if (!PayrollAccessProvider) return layout;
  return (
    <Suspense fallback={<p role="status">Загрузка…</p>}>
      <PayrollAccessProvider>{layout}</PayrollAccessProvider>
    </Suspense>
  );
}

function ServerPayrollRoute({ Page, capability }: {
  Page: typeof ServerPayroll;
  capability: "canSummarize" | "canManage";
}) {
  const access = usePayrollAccess();
  const id = useUserProvider((state) => state.user?.mdmId);
  if (access?.status === "loading") return <p className="p-6" role="status">Загрузка…</p>;
  if (access?.status === "error") return <div className="w-full p-6"><CommonServiceError service="Salaria" onRetry={access.refresh} /></div>;
  if (!access?.[capability] || !Page || id === undefined) return <NotFoundPage />;
  return (
    <Suspense fallback={<p role="status">Загрузка…</p>}>
      <Page key={String(id)} />
    </Suspense>
  );
}

function LocalSalaria({ Page }: { Page: typeof LocalPayslips }) {
  const user = useUserProvider((s) => s.user);
  if (!Page || !user || !isLocalStaff(user.roles)) return <NotFoundPage />;
  return (
    <Suspense fallback={<p role="status">Загрузка…</p>}>
      <Page key={String(user.mdmId)} />
    </Suspense>
  );
}

/** Группа маршрутов только для ролей (ADMIN — везде). */
function Allow({ roles }: { roles: readonly UserRole[] }) {
  return <RoleGate roles={[...roles]}><Outlet /></RoleGate>;
}

/** Группа маршрутов по праву на раздел (по умолчанию — просмотр; ADMIN — везде). */
function AllowSection({ section, action = PermissionAction.FETCH }: { section: PermissionSection; action?: PermissionAction }) {
  return <PermissionGate permissions={permsFor(section, action)}><Outlet /></PermissionGate>;
}

/** Старый адрес раздела кабинета (до /lk) — в кабинет по тому же пути; иначе «не найдено». */
function LegacyRedirect() {
  const { pathname, search, hash } = useLocation();
  const campus = legacyCampusLocation(pathname, search, hash, ENV.LOCAL_TASKS);
  if (campus) return <Navigate to={campus} replace />;
  const legacy = LEGACY_LK_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  return legacy ? <Navigate to={`${LK}${pathname}${search}${hash}`} replace /> : <NotFoundPage />;
}

function TestingEntry() {
  const canManage = useUserProvider((s) => s.hasPermission(...TESTING_PERMISSIONS));
  const { search, hash } = useLocation();
  if (!canManage) return <Navigate replace to={{ pathname: ROUTE.EXAM_TEST, search, hash }} />;
  return <Suspense fallback="Загрузка…"><Campus mode="manager" /></Suspense>;
}

function App() {
  return (
    <Routes>
      {/* Корень сайта ведёт в личный кабинет и его стартовую страницу. */}
      <Route path="/" element={<Navigate to={ROUTE.HOME} replace />} />

      {/* Личный кабинет (/lk): всё после входа. */}
      <Route element={<UserGate><Outlet /></UserGate>}>
        <Route element={<CabinetLayout />}>
          <Route element={<PermissionGate permissions={DORMITORY_PERMISSIONS}><Outlet /></PermissionGate>}>
            <Route path={ROUTE.DORMITORY} element={<Suspense fallback="Загрузка…"><Campus mode="dormitory" /></Suspense>} />
          </Route>
          <Route path={ROUTE.EXAM_TEST} element={<Suspense fallback="Загрузка…"><Campus mode="student" /></Suspense>} />
          <Route path={ROUTE.TESTING} element={<TestingEntry />} />
          <Route element={<PermissionGate permissions={TESTING_PERMISSIONS}><Outlet /></PermissionGate>}>
            <Route path={ROUTE.TEST_SESSION_ANALYSIS} element={<Suspense fallback="Загрузка…"><Campus mode="manager" /></Suspense>} />
          </Route>
          <Route element={<AllowSection section={PermissionSection.DEANERY} />}>
            <Route path={ROUTE.GRADES} element={<Suspense fallback="Загрузка…"><Grades /></Suspense>} />
          </Route>
          <Route element={<PermissionGate permissions={["clinic.content_manage"]}><Outlet /></PermissionGate>}>
            <Route path={ROUTE.CLINIC_CONTENT} element={<Suspense fallback="Загрузка…"><Clinic /></Suspense>} />
          </Route>
          <Route path={ROUTE.FACILITIES_MAP} element={<BasicMapPage />} />
          <Route path={ROUTE.FACILITIES} element={<FacilitiesPage />} />
          <Route path={ROUTE.MY_HALL_BOOKINGS} element={<MyHallBookingsPage />} />
          <Route path={ROUTE.NOTIFICATIONS} element={<NotificationsPage />} />
          <Route path={ROUTE.HOME} element={<HomePage />} />
          <Route path={ROUTE.SCHEDULA} element={<SchedulaPage />} />
          <Route element={<AllowSection section={PermissionSection.SCHEDULE_FEEDBACK} />}>
            <Route path={ROUTE.SCHEDULA_FEEDBACK} element={<SchedulaFeedbackPage />} />
          </Route>
          <Route element={<AllowSection section={PermissionSection.SCHEDULE_DRAFTS} />}>
            <Route path={ROUTE.SCHEDULA_WORKLOAD} element={<SchedulaWorkloadPage />} />
          </Route>
          <Route element={<PermissionGate permissions={[
            ...permsFor(PermissionSection.SCHEDULE_DRAFTS),
            ...permsFor(PermissionSection.SCHEDULE_CATALOG, PermissionAction.POST),
          ]}><Outlet /></PermissionGate>}>
            <Route path={ROUTE.SCHEDULA_SUBJECTS} element={<SchedulaWorkloadPage />} />
          </Route>
          <Route path={ROUTE.SCHEDULA_TERMS} element={<SchedulaTermsPage />} />
          <Route path={ROUTE.SCHEDULA_PLANNER} element={<SchedulaPlannerPage />} />
          <Route path={ROUTE.USER.PROFILE} element={<ProfilePage />} />
          {payslipsDemo && <Route path={payslipsDemo.path} element={<LocalSalaria Page={LocalPayslips} />} />}
          {payrollDemo && <Route path={payrollDemo.path} element={<LocalSalaria Page={LocalPayroll} />} />}
          {payrollServer && (
            <>
              <Route path={payrollServer.summary.path} element={<ServerPayrollRoute Page={ServerPayroll} capability="canSummarize" />} />
              <Route path={payrollServer.permissions.path} element={<ServerPayrollRoute Page={PayrollPermissions} capability="canManage" />} />
            </>
          )}
          {ENV.LOCAL_TASKS && (
            <>
              <Route path={ROUTE.TASKS} element={<TasksPage />} />
              <Route element={<TaskWorkspace />}>
                <Route path={ROUTE.MY_TASKS} element={<MyTasksPage />} />
                <Route path={ROUTE.MY_TASK} element={<MyTaskPage />} />
                <Route element={<TaskAccessGate requires="canDispatch" />}>
                  <Route path={ROUTE.TASK_DISPATCH} element={<WorkspaceList />} />
                </Route>
                <Route element={<TaskAccessGate requires="canViewRegistry" />}>
                  <Route path={ROUTE.TASK_REGISTRY} element={<WorkspaceList registry />} />
                </Route>
                <Route path={ROUTE.TASK_ARCHIVE} element={<TaskArchive />} />
                <Route path={ROUTE.TASK_WORK} element={null} />
                <Route element={<TaskAccessGate requires="canExecute" />}>
                  <Route path={ROUTE.ASSIGNED_TASKS} element={<AssignedTasksPage />} />
                  <Route path={ROUTE.ASSIGNED_TASK} element={<AssignedTaskPage />} />
                </Route>
                <Route path={ROUTE.TASK_REVIEW} element={<TaskReviewPage />} />
                <Route element={<TaskAccessGate requires="canViewAnalytics" />}>
                  <Route path={ROUTE.TASK_SLA_REPORT} element={<TaskSlaReportPage />} />
                </Route>
                <Route element={<TaskAccessGate requires="canViewQueues" />}>
                  <Route path={ROUTE.WORK_QUEUES} element={<WorkQueuesPage />} />
                  <Route path={ROUTE.QUEUE_TASK} element={<WorkQueuesPage />} />
                </Route>
                <Route element={<Allow roles={ACCESS.ADMIN} />}>
                  <Route path={ROUTE.TASK_DICTIONARIES} element={<TaskDictionaries />} />
                  <Route path={ROUTE.TASK_SERVICE_NEW} element={<TaskServiceEditor />} />
                  <Route path={ROUTE.TASK_SERVICE_EDIT} element={<TaskServiceEditor />} />
                </Route>
              </Route>
            </>
          )}

          {/* Библиотека и методички в кабинете — всем, кто вошёл (опубликованные открыты и на /manuals). */}
          <Route path={ROUTE.LIBRARY.CATALOG} element={<LibraryPage />} />
          <Route path={ROUTE.LIBRARY.ITEM} element={<LibraryItemPage />} />
          <Route path={ROUTE.LIBRARY.MANUALS} element={<ManualsPage />} />
          <Route path={ROUTE.LIBRARY.MANUAL} element={<ManualReadPage />} />
          <Route element={<AllowSection section={PermissionSection.ANALYTICS} />}>
            <Route path={ROUTE.SURVEY_DASHBOARD} element={<Suspense fallback="Загрузка…"><SurveyDashboard /></Suspense>} />
            <Route path={ROUTE.ANALYTICS.SURVEYS} element={<AnalyticSurveysPage />} />
            <Route path={ROUTE.ANALYTICS.REPORT} element={<AnalyticReportPage />} />
            <Route path={ROUTE.ANALYTICS.REPORT_DETAIL} element={<AnalyticReportDetailPage />} />
            <Route path={ROUTE.ANALYTICS.REPORT_CATEGORY} element={<AnalyticReportCategoryPage />} />
            <Route path={ROUTE.ANALYTICS.SURVEY} element={<AnalyticSurveyPage />} />
          </Route>
          <Route element={<AllowSection section={PermissionSection.MANUALS} action={PermissionAction.POST} />}>
            <Route path={ROUTE.LIBRARY.MANUAL_EDIT} element={<ManualEditorPage />} />
          </Route>

          {/* Студент */}
          <Route element={<Allow roles={ACCESS.STUDENT} />}>
            <Route path={ROUTE.MY.CERTIFICATE} element={ENV.LOCAL_TASKS ? <Navigate replace to={ROUTE.MY_TASKS} /> : <StudentCabinetPage />} />
            <Route path={ROUTE.MY.SCHEDULE} element={<PublicSchedulePage />} />
          </Route>

          {/* Тесты — по праву на раздел из доступов, как разделы сотрудников */}
          <Route element={<AllowSection section={PermissionSection.TESTS} />}>
            <Route path={ROUTE.TESTS.BUILDER} element={<TestBuilderPage version={TestVersion.V1} />} />
            <Route path={ROUTE.TESTS.BUILDER_V2} element={<TestBuilderPage version={TestVersion.V2} />} />
            <Route path={ROUTE.TESTS.SESSIONS} element={<TestSessionsPage />} />
            <Route path={ROUTE.TESTS.SESSION_RESULTS} element={<TestSessionResultsPage />} />
          </Route>
          <Route path={ROUTE.EXAM_TESTS.MY_RESULTS} element={<MyExamResultsPage />} />
 <Route element={<AllowSection section={PermissionSection.EXAM_TESTS} />}>
            <Route path={ROUTE.EXAM_TESTS.V2} element={<ExamV2Page key="exam" />} />
 <Route path={ROUTE.INTERMEDIATE_TESTS} element={<ExamV2Page key="intermediate" assessmentKind="intermediate" />} />
 <Route path={ROUTE.EXAM_TESTS.BUILDER} element={<TestBuilderPage version={TestVersion.V1} exam />} />
            <Route path={ROUTE.EXAM_TESTS.SESSIONS} element={<TestSessionsPage exam />} />
            <Route path={ROUTE.EXAM_TESTS.SESSION_RESULTS} element={<TestSessionResultsPage exam />} />
          </Route>

          {/* Сотрудник: разделы по правам из наборов доступа */}
          <Route path={ROUTE.USER.INFRASTRUCTURE} element={
            <Can section={PermissionSection.INFRASTRUCTURE} action={PermissionAction.FETCH}
              fallback={<Navigate replace to={ROUTE.FACILITIES_MAP} />}>
              <InfrastructurePage />
            </Can>
          } />
          <Route element={<AllowSection section={PermissionSection.INVENTORY} />}>
            <Route path={ROUTE.USER.INVENTORY} element={<InventoryPage />} />
          </Route>
          <Route element={<AllowSection section={PermissionSection.TICKETS} />}>
            <Route path={ROUTE.USER.TICKETS} element={<TicketsPage />} />
          </Route>
          <Route element={<AllowSection section={PermissionSection.SCHEDULE} />}>
            <Route path={ROUTE.STUDY.SCHEDULE} element={<SchedulePage />} />
          </Route>
          <Route element={<AllowSection section={PermissionSection.SCHEDULE} action={PermissionAction.POST} />}>
            <Route path={ROUTE.STUDY.SCHEDULE_NEW} element={<ScheduleEditorPage />} />
            <Route path={ROUTE.STUDY.SCHEDULE_EDIT} element={<ScheduleEditorPage />} />
          </Route>
          <Route path={ROUTE.STUDY.SCHEDULE_HALL} element={<PermissionGate {...HALL_ACCESS}><ScheduleHallPage /></PermissionGate>} />
          <Route element={<AllowSection section={PermissionSection.COMPUTER_CLASSES} />}>
            <Route path={ROUTE.STUDY.COMPUTER_CLASS} element={<ComputerClassPage />} />
          </Route>

          {/* Деканат: студенты своего факультета, коды первого входа (выдача — deanery.post) */}
          <Route element={<AllowSection section={PermissionSection.DEANERY} />}>
            <Route path={ROUTE.DEANERY.STUDENTS} element={<DeaneryStudentsPage />} />
          </Route>

          {/* По правам: журнал и выдача справок */}
          <Route
            path={ROUTE.ADMIN.CERTIFICATES}
            element={
              <PermissionGate permissions={permsFor(PermissionSection.CERTIFICATE)}>
                <CertificatesPage />
              </PermissionGate>
            }
          />

          {/* Администратор */}
          <Route element={<Allow roles={ACCESS.ADMIN} />}>
            <Route path={ROUTE.ADMIN.AUTH} element={<AuthAdminPage />} />
            <Route path={ROUTE.ADMIN.ROLES} element={<Navigate to={`${ROUTE.USER.USERS}?tab=roles`} replace />} />
            <Route path={ROUTE.ADMIN.ACCESS} element={<Navigate to={`${ROUTE.USER.USERS}?tab=permissions`} replace />} />
            {/* Персональные данные */}
            <Route path={ROUTE.USER.USERS} element={<UserPage />} />
            <Route path={ROUTE.USER.STUDENTS} element={<StudentPage />} />
            <Route path={ROUTE.USER.EMPLOYEES} element={<EmployeePage />} />
            <Route path={ROUTE.ADMIN.DEBTORS} element={<DebtorAdminPage />} />
          </Route>

          {/* Закупки: просмотр любого раздела закупок; кнопки этапов — по разделу роли */}
          <Route element={<PermissionGate permissions={permsForAny(PURCHASE_SECTIONS)}><Outlet /></PermissionGate>}>
            <Route path={ROUTE.PURCHASE.V2} element={<PurchaseV2Page />} />
          </Route>
          <Route path={ROUTE.PURCHASE.V3} element={<PermissionGate {...PURCHASE_ACCESS}><PurchaseV3Page /></PermissionGate>} />
        </Route>

        {/* Vaccination sign-up stands apart from the app: no sidebar or header, still behind the sign-in. */}
        <Route element={<Layout notViewHeader notViewSidebar />}>
          <Route path={ROUTE.ADMIN.VACCINATION} element={<PermissionGate permissions={permsFor(PermissionSection.VACCINATION)}><VaccinationAdminPage /></PermissionGate>} />
        </Route>
      </Route>

      {/* Docs hold the legal documents (privacy policy) that the public forms
          link to, so they must open without a sign-in too. */}
      <Route element={<Layout notViewHeader notViewSidebar />}>
        <Route path={ROUTE.DOCS.COMMON} element={<DocsPage />} />
        <Route path={ROUTE.PUBLIC.SCHEDULE} element={<PublicSchedulePage />} />
        <Route path={ROUTE.PUBLIC.SCHEDULA} element={<PublicSchedulaPage />} />
        <Route path={ROUTE.PUBLIC.SCHEDULE_HALL} element={<PublicScheduleHallPage />} />
        <Route path={ROUTE.PUBLIC.HALL_BOOKING} element={<HallBookingPage />} />
        <Route path={ROUTE.PUBLIC.COMPUTER_CLASS} element={<PublicComputerClassPage />} />
        <Route path={ROUTE.PUBLIC.VACCINATION} element={<PublicVaccinationPage />} />
        {/* The cabinet is a student's own page: no sidebar, but a sign-in. */}
        <Route path={ROUTE.PUBLIC.CABINET} element={<UserGate><StudentCabinetPage /></UserGate>} />
        <Route path={ROUTE.PUBLIC.SCHEDULE_COLLECT} element={<ScheduleCollectPage />} />
        {/* Students take a test by its session link, without a sign-in. */}
        <Route path={ROUTE.PUBLIC.TEST_TAKE} element={<TestTakePage />} />
        {/* Анкета по QR — без входа. */}
        <Route path={ROUTE.PUBLIC.QUESTION} element={<QuestionPage />} />
      </Route>

      {/* Computer-class exams have one standalone public entry, with no LK navigation. */}
      <Route path={ROUTE.PUBLIC.EXAM_TESTING} element={<ExamTestingPublicPage />} />
      <Route path={ROUTE.PUBLIC.EXAM_TEST_TAKE} element={<TestTakePage exam />} />

      {/* Опубликованные методички — открыто, без входа. */}
      <Route element={<PublicLayout />}>
        <Route path={ROUTE.PUBLIC.MANUALS} element={<PublicManualsPage />} />
        <Route path={ROUTE.PUBLIC.MANUAL} element={<PublicManualReadPage />} />
      </Route>

      <Route path={"*"} element={<LegacyRedirect />} />
    </Routes>
  );
}

export default App;
