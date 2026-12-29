/** Личный кабинет: всё, что открывается после входа, — под этим префиксом.
 *  Открытые страницы (PUBLIC, DOCS) — в корне сайта. */
const LK = "/lk";

// Keep the import inside the build-time branch so release builds omit all demo assets.
export const payslipsDemo =
  import.meta.env.VITE_APP_VERSION === "local" &&
  (import.meta.env.VITE_SALARIA_LOCAL === "1" || import.meta.env.VITE_SALARIA_DEMO === "1")
    ? {
        path: `${LK}/my/payslips`,
        title: "Расчётные листки",
        load: import.meta.env.VITE_SALARIA_LOCAL === "1"
          ? () => import("@/page/payslips/ServerPayslipsPage")
          : () => import("@/page/payslips/PayslipsPage"),
      }
    : null;

export const payrollDemo =
  import.meta.env.VITE_SALARIA_LOCAL !== "1" &&
  import.meta.env.VITE_SALARIA_DEMO === "1" && import.meta.env.VITE_APP_VERSION === "local"
    ? {
        path: `${LK}/my/payroll-analytics`,
        title: "Аналитика зарплаты",
        load: () => import("@/page/payroll-analytics/PayrollAnalyticsPage"),
      }
    : null;

export const payrollServer =
  import.meta.env.VITE_APP_VERSION === "local" && import.meta.env.VITE_SALARIA_LOCAL === "1"
    ? {
        payslipImport: {
          view: "import",
          path: `${LK}/my/payslips?view=import`,
          title: "Загрузка расчётных листков",
        },
        questionQueue: {
          view: "question-queue",
          path: `${LK}/my/payslips?view=question-queue`,
          title: "Обращения в бухгалтерию",
        },
        summary: {
          path: `${LK}/my/payroll-analytics`,
          title: "Аналитика зарплаты",
          load: () => import("@/page/payroll-analytics/ServerPayrollPage"),
        },
        permissions: {
          path: `${LK}/admin/payroll-access`,
          title: "Доступ к аналитике",
          load: () => import("@/page/payroll-analytics/PayrollPermissionsPage"),
        },
        loadProvider: () => import("@/features/salaria/PayrollAccessProvider"),
      }
    : null;

const ROUTE = {
  MY_HALL_BOOKINGS: `${LK}/my/hall-bookings`,
  NOTIFICATIONS: `${LK}/notifications`,
  HOME: LK,
  SURVEY_DASHBOARD: `${LK}/survey-dashboard`,
  GRADES: `${LK}/deanery/grades`,
  CLINIC_CONTENT: `${LK}/clinic/content`,
  DORMITORY: `${LK}/dormitory`,
  TESTING: `${LK}/testing`,
  EXAM_TEST: `${LK}/testing/exam`,
  TEST_SESSION_ANALYSIS: `${LK}/testing/session/:sessionId`,
  SCHEDULA: `${LK}/schedula`,
  SCHEDULA_FEEDBACK: `${LK}/schedula/feedback`,
  SCHEDULA_WORKLOAD: `${LK}/schedula/workload`,
  SCHEDULA_SUBJECTS: `${LK}/schedula/workload/subjects`,
  SCHEDULA_TERMS: `${LK}/schedula/terms`,
  SCHEDULA_PLANNER: `${LK}/schedula/planner`,
  FACILITIES_MAP: `${LK}/infrastructure/map`,
  FACILITIES: `${LK}/infrastructure/rooms`,
  TASKS: `${LK}/tasks`,
  TASK_REGISTRY: `${LK}/tasks/registry`,
  TASK_ARCHIVE: `${LK}/tasks/archive`,
  TASK_DISPATCH: `${LK}/tasks/dispatch`,
  TASK_WORK: `${LK}/tasks/work`,
  MY_TASKS: `${LK}/tasks/my`,
  MY_TASK: `${LK}/tasks/my/:uuid`,
  ASSIGNED_TASKS: `${LK}/tasks/assigned`,
  ASSIGNED_TASK: `${LK}/tasks/assigned/:uuid`,
  TASK_REVIEW: `${LK}/tasks/review`,
  TASK_SLA_REPORT: `${LK}/tasks/sla`,
  WORK_QUEUES: `${LK}/tasks/queues`,
  QUEUE_TASK: `${LK}/tasks/queues/:uuid`,
  TASK_DICTIONARIES: `${LK}/tasks/admin`,
  TASK_SERVICE_NEW: `${LK}/tasks/admin/services/new`,
  TASK_SERVICE_EDIT: `${LK}/tasks/admin/services/:serviceId`,
  USER: {
    PROFILE: `${LK}/profile`,
    INFRASTRUCTURE: `${LK}/infrastructure`,
    INVENTORY: `${LK}/inventory`,
    USERS: `${LK}/users`,
    STUDENTS: `${LK}/students`,
    EMPLOYEES: `${LK}/employees`,
    TICKETS: `${LK}/tickets`,
  },
  /** Разделы студента внутри приложения (с меню). */
  MY: {
    CERTIFICATE: `${LK}/my/certificate`,
    SCHEDULE: `${LK}/my/schedule`,
  },
  STUDY: {
    SCHEDULE: `${LK}/study/schedule`,
    SCHEDULE_NEW: `${LK}/study/schedule/new`,
    SCHEDULE_EDIT: `${LK}/study/schedule/:id/edit`,
    SCHEDULE_HALL: `${LK}/study/schedule-hall`,
    COMPUTER_CLASS: `${LK}/study/computer-classes`,
  },
  TESTS: {
    BUILDER: `${LK}/tests/builder`,
    BUILDER_V2: `${LK}/tests/builder-v2`,
    SESSIONS: `${LK}/tests/sessions`,
    SESSION_RESULTS: `${LK}/tests/sessions/:id`,
  },
  INTERMEDIATE_TESTS: `${LK}/intermediate-testing`,
  EXAM_TESTS: {
 V2: `${LK}/exam-testing/v2`,
 MY_RESULTS: `${LK}/my/exam-results`,
    BUILDER: `${LK}/exam-testing`,
    SESSIONS: `${LK}/exam-testing/sessions`,
    SESSION_RESULTS: `${LK}/exam-testing/sessions/:id`,
  },
  PURCHASE: {
    V2: `${LK}/purchases/v2`,
    V3: `${LK}/purchases`,
  },
  /** Библиотека в кабинете: каталог — всем, кто вошёл; методички с черновиками
   *  и редактором. Опубликованные методички открыты и без входа — PUBLIC.MANUALS. */
  LIBRARY: {
    CATALOG: `${LK}/library`,
    ITEM: `${LK}/library/items/:id`,
    MANUALS: `${LK}/library/manuals`,
    MANUAL: `${LK}/library/manuals/:id`,
    MANUAL_EDIT: `${LK}/library/manuals/:id/edit`,
  },
  ANALYTICS: {
    /** Опросы (объекты с QR) и карточка опроса. */
    SURVEYS: `${LK}/analytics`,
    SURVEY: `${LK}/analytics/:id`,
    /** Универсальный отчёт по полям анкет. */
    REPORT: `${LK}/analytics/report`,
    REPORT_DETAIL: `${LK}/analytics/report/:id`,
    /** Сводка по категории (типу опроса): общая оценка + каждый объект. */
    REPORT_CATEGORY: `${LK}/analytics/report/type/:type`,
  },
  /** Деканат: студенты своего факультета и коды первого входа. */
  DEANERY: {
    STUDENTS: `${LK}/deanery/students`,
  },
  ADMIN: {
    CERTIFICATES: `${LK}/admin/certificates`,
    AUTH: `${LK}/admin/auth`,
    ROLES: `${LK}/admin/roles`,
    ACCESS: `${LK}/admin/access`,
    DEBTORS: `${LK}/admin/debtors`,
    VACCINATION: `${LK}/admin/vaccination`,
  },
  /** Pages open without a login, meant for students/visitors: no app-sidebar.
   * Read-only, except the forms anyone may fill in (collector, hall booking). */
  PUBLIC: {
    SCHEDULE: "/schedule",
    SCHEDULA: "/schedula",
    SCHEDULE_HALL: "/schedule/halls",
    HALL_BOOKING: "/schedule/halls/booking",
    COMPUTER_CLASS: "/schedule/computer-classes",
    VACCINATION: "/vaccination",
    CABINET: "/cabinet",
    SCHEDULE_COLLECT: "/schedule/collect",
    /** Опросник по QR (?qr=<номер>) — без входа; тот же путь, что в старых QR. */
    QUESTION: "/analytic",
    /** A student takes a test by its session link. */
    TEST_TAKE: "/tests/take/:token",
    EXAM_TEST_TAKE: "/exam-testing/take/:token",
    EXAM_TESTING: "/exam-testing",
    /** Опубликованные методички — без входа. */
    MANUALS: "/manuals",
    MANUAL: "/manuals/:id",
  },
  DOCS: {
    COMMON: "/docs",
    LEGAL: {
      GDPR: "/docs?doc=gdpr",
      TERMS: "/docs?doc=terms",
      COOKIE: "/docs?doc=cookie",
      PRIVACY: "/docs?doc=privacy",
      DISCLAIMER: "/docs?doc=disclaimer",
    },
  },
} as const;

/** Разделы кабинета по старым адресам (до /lk): ссылки и закладки на них
 *  переводим в кабинет. */
const LEGACY_LK_PREFIXES = [
  "/profile", "/infrastructure", "/inventory", "/users", "/students", "/employees", "/tickets",
  "/my", "/study", "/tests", "/exam-testing", "/purchases", "/library", "/analytics", "/deanery", "/admin",
] as const;

const LEGACY_CAMPUS_PATHS = new Map([
  ["/exam-test", ROUTE.EXAM_TEST],
  ["/education/testing", ROUTE.TESTING],
  ["/education/exam-test", ROUTE.TESTING],
  ["/dormitory", ROUTE.DORMITORY],
  ["/dean/certificates", ROUTE.ADMIN.CERTIFICATES],
  ["/dean/students", ROUTE.DEANERY.STUDENTS],
  ["/dean/reports/education", ROUTE.GRADES],
  ["/education", ROUTE.GRADES],
  ["/my-document-requests", ROUTE.MY.CERTIFICATE],
  ["/documents", ROUTE.DOCS.COMMON],
  ["/support", ROUTE.DOCS.COMMON],
]);

export function legacyCampusLocation(path: string, search: string, hash: string, tasksEnabled: boolean) {
  const name = path.replace(/\/+$/, "");
  const session = /^\/education\/testing\/sessions\/([1-9]\d{0,17})$/.exec(name);
  const pathname = session ? ROUTE.TEST_SESSION_ANALYSIS.replace(":sessionId", session[1])
    : name === "/tasks" ? (tasksEnabled ? ROUTE.MY_TASKS : ROUTE.HOME)
    : LEGACY_CAMPUS_PATHS.get(name);
  if (!pathname) return undefined;
  const params = new URLSearchParams(search);
  if (name === "/education/exam-test") params.set("category", "exam");
  if (name === "/support") params.set("doc", "staff-sso-problems");
  return { pathname, search: params.size ? `?${params}` : "", hash };
}

export { LEGACY_LK_PREFIXES, LK, ROUTE };
