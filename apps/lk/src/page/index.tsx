import { lazy, Suspense, useEffect, useState, type FormEvent } from "react";
import { ArrowRight, BarChart3, Building2, ClipboardCheck, ClipboardList, FileText, GraduationCap, LoaderCircle, UsersRound } from "lucide-react";
import { Navigate, NavLink, Route, Routes, useParams, useSearchParams } from "react-router";
import { ROUTER } from "@/shared/config/path";
import { useUserProvider } from "@/widgets/session";
import { changeMyPasswordRequest } from "@/widgets/auth/auth.api";
import { TasksPage } from "./tasks.page";
import { AnalyticsPage } from "./analytics.page";
import { DeanEducationPage } from "./dean-education";
import { DormitoryPage } from "./dormitory.page";
import { UsersPage } from "./users.page";
import { Button } from "@/shared/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader } from "@/shared/ui/card";
import { UserPermission, UserRole } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { userHasPermission } from "@/widgets/session";
import { useFetchState } from "@/shared/lib/fetch-state.fn";
import type { UserFull } from "@fesmu/contract/mdm/entity/user.entity_pb";
import { UserDormitoryBuilding, UserEmployeeStatus, UserStudentEducationForm, UserStudentStatus } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { CommonControlState, CommonEmpty, CommonError, CommonSkeleton } from "@/shared/components/state";
import { CommonPopover } from "@/shared/components/menu";
import { FilterBar, type FilterField } from "@/shared/components/filter";
import { DocumentType } from "@fesmu/contract/file/enum/file.enum_pb";
import type { File as StoredFile } from "@fesmu/contract/file/entity/file.entity_pb";
import { DocumentsPage } from "./documents.page";
import { DeanCertificatesPage } from "./dean-certificates.page";
import { MyDocumentRequestsPage } from "./my-document-requests.page";

const TestingPage = lazy(() => import("./testing.page").then(({ TestingPage: page }) => ({ default: page })));

const modules = [
  {
    title: "Мои задачи",
    description: "Список задач",
    href: ROUTER.TASKS,
    icon: ClipboardList,
    color: "bg-blue-50 text-blue-700",
  },
  {
    title: "Документы",
    description: "Справки и документы",
    href: ROUTER.DOCUMENTS,
    icon: FileText,
    color: "bg-emerald-50 text-emerald-700",
  },
  {
    title: "Мои справки",
    description: "Заказать справку в деканате",
    href: ROUTER.MY_DOCUMENT_REQUESTS,
    icon: FileText,
    color: "bg-violet-50 text-violet-700",
  },
  { title: "Аналитика", description: "Опросы и отзывы подразделений", href: ROUTER.ANALYTICS, icon: BarChart3, color: "bg-amber-50 text-amber-700" },
];

const learningModules = [
  { title: "Текущий контроль", description: "Самостоятельное тестирование или прохождение под контролем преподавателя.", category: "current", icon: ClipboardCheck, color: "bg-blue-50 text-blue-700" },
  { title: "Экзаменационные тесты", description: "Предэкзаменационная подготовка и экзаменационные сессии.", category: "exam", icon: GraduationCap, color: "bg-violet-50 text-violet-700" },
  { title: "ГИА", description: "Государственная итоговая аттестация и результаты её прохождения.", category: "gia", icon: ClipboardCheck, color: "bg-fuchsia-50 text-fuchsia-700" },
];

export function PageRoutes() {
  return (
    <Routes>
      <Route path={ROUTER.INDEX} element={<DashboardPage />} />
      <Route path={ROUTER.PROFILE} element={<ProfilePage />} />
      <Route path={ROUTER.USERS} element={<UsersPage />} />
      <Route path={ROUTER.TASKS} element={<TasksPage />} />
      <Route path={ROUTER.ANALYTICS} element={<AnalyticsPage />} />
      <Route path={ROUTER.TESTING} element={<TestProtectedPage><Suspense fallback={<SectionPage title="Загружаю тестирование…" />}><TestingPage key="current-testing" /></Suspense></TestProtectedPage>} />
      <Route path={ROUTER.TEST_SESSION_ANALYSIS} element={<TestProtectedPage><SessionAnalysisRoute /></TestProtectedPage>} />
      <Route path={ROUTER.EXAM_TEST} element={<TestProtectedPage><Suspense fallback={<SectionPage title="Загружаю экзамены…" />}><TestingPage key="exam-testing" initialCategory="exam" /></Suspense></TestProtectedPage>} />
      <Route path={ROUTER.DORMITORY} element={<DormitoryPage />} />
      <Route path={ROUTER.DEAN_CERTIFICATES} element={<DeanProtectedPage><DeanCertificatesPage /></DeanProtectedPage>} />
      <Route path={ROUTER.DEAN_STUDENTS} element={<DeanProtectedPage><DeanStudentsPage /></DeanProtectedPage>} />
      <Route path={ROUTER.DEAN_EDUCATION} element={<DeanProtectedPage><DeanEducationPage /></DeanProtectedPage>} />
      <Route path={ROUTER.MY_DOCUMENT_REQUESTS} element={<MyDocumentRequestsPage />} />
      <Route path={ROUTER.EDUCATION} element={<Navigate to={ROUTER.DEAN_EDUCATION} replace />} />
      <Route path={ROUTER.DOCUMENTS} element={<DocumentsPage />} />
      <Route path={ROUTER.DOCUMENTS_LEGACY} element={<DocumentsPage />} />
      <Route path={ROUTER.NOT_FOUND} element={<SectionPage title="Страница не найдена" />} />
    </Routes>
  );
}

function DeanProtectedPage({ children }: { children: React.ReactNode }) {
  const user = useUserProvider((state) => state.user);
  return userHasPermission(user, UserPermission.DEAN_STUDENTS_VIEW) ? children : <SectionPage title="Нет доступа к разделу деканата" />;
}

function SessionAnalysisRoute() {
  const { sessionId } = useParams();
  const [searchParams] = useSearchParams();
  const categoryParam = searchParams.get("category");
  const category = categoryParam === "current" || categoryParam === "exam" ? categoryParam : "all";
  if (!sessionId || !/^[1-9]\d*$/.test(sessionId)) return <SectionPage title="Сессия не найдена" />;
  return <Suspense fallback={<SectionPage title="Загружаю анализ сессии…" />}><TestingPage initialCategory={category} analysisSessionId={BigInt(sessionId)} /></Suspense>;
}

function TestProtectedPage({ children }: { children: React.ReactNode }) {
  const user = useUserProvider((state) => state.user);
  const isStudent = user?.roles.includes(UserRole.STUDENT) === true && !user.roles.includes(UserRole.ADMIN);
  const canUseTesting = isStudent || userHasPermission(user, UserPermission.TEST_RESULTS_APPROVE) || userHasPermission(user, UserPermission.TEST_MANAGE) || userHasPermission(user, UserPermission.TEST_CURRENT_MANAGE) || userHasPermission(user, UserPermission.TEST_EXAM_MANAGE);
  return canUseTesting ? children : <SectionPage title="Нет доступа к тестированию" />;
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

function DashboardPage() {
  const { status, user } = useUserProvider();
  const canOpenTasks = userHasPermission(user, UserPermission.TASK_READ) || userHasPermission(user, UserPermission.TASK_CREATE);
  const isStudent = user?.roles.includes(UserRole.STUDENT) === true && !user.roles.includes(UserRole.ADMIN);
  const canApproveTestResults = userHasPermission(user, UserPermission.TEST_RESULTS_APPROVE);
  const canUseCurrentTesting = isStudent || userHasPermission(user, UserPermission.TEST_MANAGE) || userHasPermission(user, UserPermission.TEST_CURRENT_MANAGE);
  const canUseExamTesting = isStudent || canApproveTestResults || userHasPermission(user, UserPermission.TEST_MANAGE) || userHasPermission(user, UserPermission.TEST_EXAM_MANAGE);
  const visibleLearningModules = learningModules.filter(({ category }) => category === "current" ? canUseCurrentTesting : !isStudent && canUseExamTesting);
  const canViewDeanStudents = userHasPermission(user, UserPermission.DEAN_STUDENTS_VIEW);
  const showGeneralBlocks = status === "ready" && !isStudent;

  return (
    <main className="min-h-screen bg-slate-100 px-3 py-5 text-slate-800 sm:px-6 sm:py-10">
      <div className="mx-auto w-full max-w-5xl space-y-6">
        <header>
          <h1 className="m-0 text-2xl font-semibold tracking-tight text-slate-900 sm:text-3xl">Главная</h1>
        </header>

        {showGeneralBlocks && <Card className="w-full gap-4 p-4 sm:flex-row sm:items-center sm:gap-5 sm:p-5" role="region" aria-label="Профиль">
          <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-blue-50 text-blue-700"><UsersRound aria-hidden="true" className="size-5" /></span>
          <div className="min-w-0 flex-1">
            <h2 className="m-0 truncate text-lg font-semibold text-slate-900">
              {user ? `${user.firstName} ${user.lastName}` : "Профиль недоступен"}
            </h2>
            {user && <div className="mt-2 grid gap-2 text-sm min-[420px]:grid-cols-2 lg:grid-cols-3">
              <div className="min-w-0 rounded-lg bg-slate-50 px-3 py-2"><span className="block text-xs text-slate-500">Электронная почта</span><span className="block truncate font-medium text-slate-700">{user.email || "Не указана"}</span></div>
              <div className="min-w-0 rounded-lg bg-slate-50 px-3 py-2"><span className="block text-xs text-slate-500">Телефон</span><span className="block truncate font-medium text-slate-700">{user.phone || "Не указан"}</span></div>
              <div className="min-w-0 rounded-lg bg-slate-50 px-3 py-2"><span className="block text-xs text-slate-500">Роль</span><span className="block truncate font-medium text-slate-700">{user.roles.map(userRoleTitle).join(", ") || "Пользователь"}</span></div>
            </div>}
          </div>
          <Button asChild size="lg" className="h-10 w-full shrink-0 gap-2 rounded-lg bg-blue-700 px-4 text-white hover:bg-blue-800 sm:w-auto">
            <NavLink to={ROUTER.PROFILE}>Профиль<ArrowRight aria-hidden="true" /></NavLink>
          </Button>
        </Card>}

        {showGeneralBlocks && <section aria-labelledby="modules-heading">
          <div className="mb-3 flex items-end justify-between gap-3">
            <div>
              <h2 className="m-0 text-lg font-semibold text-slate-900" id="modules-heading">Разделы</h2>
            </div>
          </div>
          <div className="grid gap-3 md:grid-cols-3">
            {modules.filter((module) => {
              if (module.href === ROUTER.TASKS) return canOpenTasks;
              return true;
            }).map(({ title, description, href, icon: Icon, color }) => (
              <NavLink
                className="group block rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
                key={href}
                to={href}
              >
                <Card variant="interactive" className="h-full p-5">
                  <div className="flex items-start justify-between gap-3">
                    <span className={`grid size-11 place-items-center rounded-xl ${color}`}>
                      <Icon aria-hidden="true" className="size-5" />
                    </span>
                    <ArrowRight aria-hidden="true" className="mt-1 size-4 text-slate-400 transition group-hover:translate-x-1 group-hover:text-slate-700" />
                  </div>
                  <h3 className="mt-4 text-base font-semibold text-slate-900">{title}</h3>
                  <p className="mt-1 text-sm leading-5 text-slate-500">{description}</p>
                </Card>
              </NavLink>
            ))}
          </div>
        </section>}

        {visibleLearningModules.length > 0 && <section aria-labelledby="learning-heading">
          <div className="mb-3"><h2 className="m-0 text-lg font-semibold text-slate-900" id="learning-heading">{isStudent ? "Текущий контроль" : "Обучение"}</h2></div>
          <div className="grid gap-3 md:grid-cols-2">
            {visibleLearningModules.map(({ title, description, category, icon: Icon, color }) => <NavLink className="group block rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700" key={category} to={category === "gia" ? (isStudent ? ROUTER.EXAM_ACCESS + "?category=gia" : ROUTER.TESTING + "?category=gia") : category === "exam" ? (isStudent ? ROUTER.EXAM_ACCESS + "?category=exam" : ROUTER.EXAM_TEST) : ROUTER.TESTING + "?category=current"}>
              <Card variant="interactive" className="h-full p-5"><div className="flex items-start justify-between gap-3"><span className={`grid size-11 place-items-center rounded-xl ${color}`}><Icon aria-hidden="true" className="size-5" /></span><ArrowRight aria-hidden="true" className="mt-1 size-4 text-slate-400 transition group-hover:translate-x-1 group-hover:text-slate-700" /></div><h3 className="mt-4 text-base font-semibold text-slate-900">{title}</h3><p className="mt-1 text-sm leading-5 text-slate-500">{description}</p></Card>
            </NavLink>)}
          </div>
        </section>}

        {showGeneralBlocks && <section aria-labelledby="dormitory-heading">
          <div className="mb-3">
            <h2 className="m-0 text-lg font-semibold text-slate-900" id="dormitory-heading">Общежитие</h2>
          </div>
          <div className="grid gap-3 md:grid-cols-3">
            <NavLink className="group block rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700" to={ROUTER.DORMITORY}>
              <Card variant="interactive" className="h-full p-5">
                <div className="flex items-start justify-between gap-3">
                  <span className="grid size-11 place-items-center rounded-xl bg-emerald-50 text-emerald-700"><Building2 aria-hidden="true" className="size-5" /></span>
                  <ArrowRight aria-hidden="true" className="mt-1 size-4 text-slate-400 transition group-hover:translate-x-1 group-hover:text-slate-700" />
                </div>
                <h3 className="mt-4 text-base font-semibold text-slate-900">Дежурство</h3>
                <p className="mt-1 text-sm leading-5 text-slate-500">График и запись на дежурство</p>
              </Card>
            </NavLink>
            <Card className="h-full gap-0 p-5 opacity-70">
              <div className="flex items-start justify-between gap-3">
                <span className="grid size-11 place-items-center rounded-xl bg-slate-100 text-slate-500"><ClipboardList aria-hidden="true" className="size-5" /></span>
                <span className="mt-1 text-[10px] font-medium uppercase tracking-wide text-slate-400">Скоро</span>
              </div>
              <h3 className="mt-4 text-base font-semibold text-slate-700">Регистрация</h3>
              <p className="mt-1 text-sm leading-5 text-slate-500">Регистрация в общежитии</p>
            </Card>
          </div>
        </section>}

        {showGeneralBlocks && canViewDeanStudents && <section aria-labelledby="dean-heading">
          <div className="mb-3">
            <h2 className="m-0 text-lg font-semibold text-slate-900" id="dean-heading">Деканат</h2>
          </div>
          <div className="grid gap-3 md:grid-cols-3">
            <NavLink className="group block rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700" to={ROUTER.DEAN_CERTIFICATES}>
              <Card variant="interactive" className="h-full p-5">
                <div className="flex items-start justify-between gap-3">
                  <span className="grid size-11 place-items-center rounded-xl bg-emerald-50 text-emerald-700"><FileText aria-hidden="true" className="size-5" /></span>
                  <ArrowRight aria-hidden="true" className="mt-1 size-4 text-slate-400 transition group-hover:translate-x-1 group-hover:text-slate-700" />
                </div>
                <h3 className="mt-4 text-base font-semibold text-slate-900">Справки</h3>
                <p className="mt-1 text-sm leading-5 text-slate-500">Заказ и получение справок</p>
              </Card>
            </NavLink>
            <NavLink className="group block rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700" to={ROUTER.DEAN_STUDENTS}>
              <Card variant="interactive" className="h-full p-5">
                <div className="flex items-start justify-between gap-3">
                  <span className="grid size-11 place-items-center rounded-xl bg-blue-50 text-blue-700"><UsersRound aria-hidden="true" className="size-5" /></span>
                  <ArrowRight aria-hidden="true" className="mt-1 size-4 text-slate-400 transition group-hover:translate-x-1 group-hover:text-slate-700" />
                </div>
                <h3 className="mt-4 text-base font-semibold text-slate-900">Студенты</h3>
                <p className="mt-1 text-sm leading-5 text-slate-500">Список и сведения о студентах</p>
              </Card>
            </NavLink>
            <NavLink className="group block rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700" to={ROUTER.DEAN_EDUCATION}>
              <Card variant="interactive" className="h-full p-5">
                <div className="flex items-start justify-between gap-3"><span className="grid size-11 place-items-center rounded-xl bg-violet-50 text-violet-700"><ClipboardCheck aria-hidden="true" className="size-5" /></span><ArrowRight aria-hidden="true" className="mt-1 size-4 text-slate-400 transition group-hover:translate-x-1 group-hover:text-slate-700" /></div>
                <h3 className="mt-4 text-base font-semibold text-slate-900">Ведомость</h3><p className="mt-1 text-sm leading-5 text-slate-500">Успеваемость, посещаемость и причины пропусков</p>
              </Card>
            </NavLink>
          </div>
        </section>}

        {user?.roles.includes(UserRole.ADMIN) && (
          <section aria-labelledby="management-heading">
            <div className="mb-3">
              <h2 className="m-0 text-lg font-semibold text-slate-900" id="management-heading">Управление</h2>
            </div>
            <div className="grid gap-3 md:grid-cols-3">
              <NavLink
                className="group block rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
                to={ROUTER.USERS}
              >
                <Card variant="interactive" className="h-full p-5">
                  <div className="flex items-start justify-between gap-3">
                    <span className="grid size-11 place-items-center rounded-xl bg-slate-100 text-slate-700">
                      <UsersRound aria-hidden="true" className="size-5" />
                    </span>
                    <ArrowRight aria-hidden="true" className="mt-1 size-4 text-slate-400 transition group-hover:translate-x-1 group-hover:text-slate-700" />
                  </div>
                  <h3 className="mt-4 text-base font-semibold text-slate-900">Пользователи</h3>
                  <p className="mt-1 text-sm leading-5 text-slate-500">Профили и роли</p>
                </Card>
              </NavLink>
            </div>
          </section>
        )}
      </div>
    </main>
  );
}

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
  const canManageUsers = user?.roles.includes(UserRole.ADMIN) ?? false;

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
      <Card className="mx-auto w-full max-w-5xl" size="lg">
        <CardHeader className="border-b border-slate-100">
          <div>
            <h1 className="text-2xl font-semibold text-slate-900">Профиль</h1>
            <CardDescription className="mt-1">
              {status === "loading" ? "Загружаю данные…" : user ? `${user.firstName} ${user.lastName}` : "Не удалось загрузить пользователя"}
            </CardDescription>
          </div>
          <CardAction>
            <div className="flex flex-col items-end gap-2">
              <span className="rounded-full bg-slate-100 px-3 py-1.5 text-xs font-medium text-slate-600">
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
          </CardAction>
        </CardHeader>
        {user && (
          <CardContent>
            <dl className="grid gap-x-8 gap-y-5 sm:grid-cols-2 lg:grid-cols-3">
              <ProfileField label="Имя" value={user.firstName} />
              <ProfileField label="Фамилия" value={user.lastName} />
              <ProfileField label="Отчество" value={user.patronymic || "Не указано"} />
              <ProfileField label="Электронная почта" value={user.email || "Не указана"} />
              <ProfileField label="Телефон" value={user.phone || "Не указан"} />
              <ProfileField
                label="Дата рождения"
                value={user.birthday ? new Date(Number(user.birthday.seconds) * 1000).toLocaleDateString("ru-RU") : "Не указана"}
              />
              <ProfileField label="UUID" value={user.uuid} />
              <ProfileField
                label="Роли"
                value={user.roles.map((role) => ({
                  [UserRole.STUDENT]: "STUDENT",
                  [UserRole.EMPLOYEE]: "EMPLOYEE",
                  [UserRole.ADMIN]: "ADMIN",
                } as Record<number, string>)[role]).filter(Boolean).join(", ") || "Не назначены"}
              />
              <ProfileField
                label="Доступы"
                value={user.permission?.permissions.map((permission) => String(UserPermission[permission] ?? permission).replace(/^USER_PERMISSION_/, "")).join(", ") || "Не назначены"}
              />
            </dl>
          </CardContent>
        )}
        {user && <CardContent className="border-t border-slate-100">
          <h2 className="mb-4 mt-0 text-lg font-semibold text-slate-900">Учебный профиль</h2>
          {profileLoading && <p className="m-0 text-sm text-slate-500" role="status">Загружаю сведения из MDM…</p>}
          {profileError && <div className="flex flex-wrap items-center gap-3" role="alert"><p className="m-0 text-sm text-red-700">{profileError}</p><Button type="button" size="sm" variant="outline" onClick={() => setProfileReload((value) => value + 1)}>Повторить</Button></div>}
          {fullProfile?.student && <section className="mt-3 rounded-xl bg-blue-50/70 p-4">
            <h3 className="mb-3 mt-0 text-sm font-semibold text-blue-950">Данные студента</h3>
            <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
              <ProfileField label="Номер зачётной книжки" value={fullProfile.student.recordBook || "Не указан"} />
              <ProfileField label="Учебная группа" value={fullProfile.student.group || "Не указана"} />
              <ProfileField label="Факультет" value={fullProfile.student.faculty || (fullProfile.student.facultyCode ? `Код ${fullProfile.student.facultyCode}` : "Не указан")} />
              <ProfileField label="Курс" value={Number(fullProfile.student.course) > 0 ? `${Number(fullProfile.student.course)} курс` : "Не указан"} />
              <ProfileField label="Год поступления" value={fullProfile.student.admissionYear ? String(fullProfile.student.admissionYear) : "Не указан"} />
              <ProfileField label="Форма обучения" value={educationFormLabel(fullProfile.student.educationForm)} />
              <ProfileField label="Статус обучения" value={studentStatusLabel(fullProfile.student.status)} />
              <ProfileField label="Декан" value={fullProfile.student.dean || "Не указан"} />
              <ProfileField label="Записей об обучении" value={String(fullProfile.student.education.length)} />
            </dl>
            {fullProfile.student.education.length > 0 && <div className="mt-4 space-y-2">
              <h4 className="mb-0 mt-0 text-xs font-semibold uppercase tracking-wide text-slate-500">Дисциплины и успеваемость</h4>
              {fullProfile.student.education.map((record, index) => <div className="grid gap-1 rounded-lg bg-white px-3 py-2 text-sm sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_auto] sm:items-center" key={`${record.subject}-${record.semester}-${index}`}>
                <span className="font-medium text-slate-800">{record.subject || "Дисциплина не указана"}</span>
                <span className="text-slate-500">{[record.teacher, record.semester].filter(Boolean).join(" · ") || "Преподаватель и семестр не указаны"}</span>
                <span className="font-medium text-slate-700">{record.grade ? `Оценка: ${record.grade}` : "Без оценки"}</span>
              </div>)}
            </div>}
          </section>}
          {fullProfile?.employee && <section className="mt-3 rounded-xl bg-violet-50/70 p-4">
            <h3 className="mb-3 mt-0 text-sm font-semibold text-violet-950">Данные сотрудника</h3>
            <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
              <ProfileField label="Статус" value={fullProfile.employee.status === UserEmployeeStatus.USER_PRESENCE_STATUS_AVAILABLE ? "Работает" : String(UserEmployeeStatus[fullProfile.employee.status] ?? "Не указан").replace(/^USER_PRESENCE_STATUS_/, "")} />
              <ProfileField label="Назначений" value={String(fullProfile.employee.appointments.length)} />
              <ProfileField label="ID профиля сотрудника" value={fullProfile.employee.id.toString()} />
            </dl>
          </section>}
          {fullProfile?.dormitory && <section className="mt-3 rounded-xl bg-emerald-50/70 p-4">
            <h3 className="mb-3 mt-0 text-sm font-semibold text-emerald-950">Проживание в общежитии</h3>
            <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
              <ProfileField label="Общежитие" value={fullProfile.dormitory.building === UserDormitoryBuilding.USER_DORMITORY_BUILDING_2 ? "Общежитие № 2" : fullProfile.dormitory.building === UserDormitoryBuilding.USER_DORMITORY_BUILDING_3 ? "Общежитие № 3" : fullProfile.dormitory.building === UserDormitoryBuilding.USER_DORMITORY_BUILDING_4 ? "Общежитие № 4" : "Не указано"} />
              <ProfileField label="Комната" value={fullProfile.dormitory.room || "Не указана"} />
            </dl>
          </section>}
          {!profileLoading && !profileError && fullProfile && !fullProfile.student && !fullProfile.employee && !fullProfile.dormitory && <p className="m-0 text-sm text-slate-500">Дополнительные учебные данные в MDM не заполнены.</p>}
        </CardContent>}
        {user && (
          <CardContent className="border-t border-slate-100">
            <form className="max-w-xl space-y-4" onSubmit={submitPasswordChange}>
              <div><h2 className="m-0 text-lg font-semibold text-slate-900">Смена пароля</h2><p className="mt-1 text-sm text-slate-500">Для подтверждения введи текущий пароль. Новый пароль — не менее 8 символов.</p></div>
              <label className="block space-y-1.5 text-sm font-medium text-slate-700">Текущий пароль<input className="h-10 w-full rounded-md border border-slate-300 bg-white px-3" type="password" autoComplete="current-password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} required /></label>
              <label className="block space-y-1.5 text-sm font-medium text-slate-700">Новый пароль<input className="h-10 w-full rounded-md border border-slate-300 bg-white px-3" type="password" autoComplete="new-password" minLength={8} value={newPassword} onChange={(event) => setNewPassword(event.target.value)} required /></label>
              <label className="block space-y-1.5 text-sm font-medium text-slate-700">Повтори новый пароль<input className="h-10 w-full rounded-md border border-slate-300 bg-white px-3" type="password" autoComplete="new-password" minLength={8} value={passwordConfirmation} onChange={(event) => setPasswordConfirmation(event.target.value)} required /></label>
              {passwordMessage && <p className="text-sm text-slate-700" role="status">{passwordMessage}</p>}
              <Button type="submit" disabled={passwordSaving || newPassword.length < 8}>{passwordSaving ? "Сохраняю…" : "Изменить пароль"}</Button>
            </form>
          </CardContent>
        )}
        {status === "error" && <CardContent><p className="text-sm text-red-700" role="alert">Не удалось загрузить данные пользователя.</p></CardContent>}
      </Card>
    </main>
  );
}

function ProfileField({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className="mt-1 break-all text-sm font-medium text-slate-800">{value}</dd>
    </div>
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

function userRoleTitle(role: UserRole) {
  if (role === UserRole.STUDENT) return "Студент";
  if (role === UserRole.EMPLOYEE) return "Сотрудник";
  if (role === UserRole.ADMIN) return "Администратор";
  return "Пользователь";
}
