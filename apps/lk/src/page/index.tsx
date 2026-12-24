import { lazy, Suspense, useEffect, useState, type FormEvent } from "react";
import { ArrowRight, BarChart3, Building2, ClipboardCheck, ClipboardList, Eye, EyeOff, FileText, GraduationCap, KeyRound, LoaderCircle, RefreshCw, ShoppingCart, UsersRound } from "lucide-react";
import { Navigate, NavLink, Route, Routes, useParams, useSearchParams } from "react-router";
import { ROUTER } from "@/shared/config/path";
import { hasServiceAccess, SERVICE_ACCESS, useUserProvider, type ServiceAccessRule } from "@/widgets/session";
import { changeMyPasswordRequest } from "@/widgets/auth/auth.api";
import { PurchasePage } from "./purchase.page";
import { AnalyticsPage } from "./analytics.page";
import { DeanEducationPage } from "./dean";
import { DormitoryPage } from "./dormitory.page";
import { UsersPage } from "./users.page";
import { Button } from "@/shared/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader } from "@/shared/ui/card";
import { UserRole } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { userPermissionLabel, userRoleLabel } from "@/widgets/users/users.utils";
import { useFetchState } from "@/shared/lib/fetch-state.fn";
import type { UserFull } from "@fesmu/contract/mdm/entity/user.entity_pb";
import { UserDormitoryBuilding, UserEmployeeStatus, UserStudentEducationForm, UserStudentStatus } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { CommonControlState, CommonEmpty, CommonError, CommonSkeleton } from "@/shared/components/state";
import { CommonPopover } from "@/shared/components/menu";
import { CommonModal } from "@/shared/components/modal";
import { FilterBar, type FilterField } from "@/shared/components/filter";
import { DocumentType } from "@fesmu/contract/file/enum/file.enum_pb";
import type { File as StoredFile } from "@fesmu/contract/file/entity/file.entity_pb";
import { DocumentsPage } from "./documents.page";
import { DeanCertificatesPage } from "./dean";
import { MyDocumentRequestsPage } from "./my-document-requests.page";

const TestingPage = lazy(() => import("./test.page").then(({ TestingPage: page }) => ({ default: page })));
const modules = [
  { title: "Закупки", description: "Мои закупки", href: ROUTER.PURCHASE, icon: ShoppingCart, color: "bg-emerald-50 text-emerald-700", access: SERVICE_ACCESS.purchase },
  {
    title: "Руководство",
    description: "Инструкции и материалы портала",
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
      <Route path={ROUTER.PURCHASE} element={<PurchasePage />} />
      <Route path={ROUTER.ANALYTICS} element={<AnalyticsPage />} />
      <Route path={ROUTER.TESTING} element={<ServiceAccess policy={SERVICE_ACCESS.testing} deniedTitle="Нет доступа к тестированию"><Suspense fallback={<SectionPage title="Загружаю тестирование…" />}><TestingPage key="current-testing" /></Suspense></ServiceAccess>} />
      <Route path={ROUTER.TEST_SESSION_ANALYSIS} element={<ServiceAccess policy={SERVICE_ACCESS.testing} deniedTitle="Нет доступа к тестированию"><SessionAnalysisRoute /></ServiceAccess>} />
      <Route path={ROUTER.EXAM_TEST} element={<ServiceAccess policy={SERVICE_ACCESS.testing} deniedTitle="Нет доступа к тестированию"><Suspense fallback={<SectionPage title="Загружаю экзамены…" />}><TestingPage key="exam-testing" initialCategory="exam" /></Suspense></ServiceAccess>} />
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
  const [searchParams] = useSearchParams();
  const categoryParam = searchParams.get("category");
  const category = categoryParam === "current" || categoryParam === "exam" || categoryParam === "gia" ? categoryParam : "all";
  if (!sessionId || !/^[1-9]\d*$/.test(sessionId)) return <SectionPage title="Сессия не найдена" />;
  return <Suspense fallback={<SectionPage title="Загружаю анализ сессии…" />}><TestingPage initialCategory={category} analysisSessionId={BigInt(sessionId)} /></Suspense>;
}

function ServiceAccess({
  children,
  policy,
  deniedTitle,
}: {
  children: React.ReactNode;
  policy: ServiceAccessRule;
  deniedTitle: string;
}) {
  const user = useUserProvider((state) => state.user);
  return hasServiceAccess(user, policy) ? children : <SectionPage title={deniedTitle} />;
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
  const isStudent = user?.roles.includes(UserRole.STUDENT) === true && !user.roles.includes(UserRole.ADMIN);
  const canUseCurrentTesting = hasServiceAccess(user, SERVICE_ACCESS.testingCurrent);
  const canUseExamTesting = hasServiceAccess(user, SERVICE_ACCESS.testingExam);
  const visibleLearningModules = learningModules.filter(({ category }) => category === "current" ? canUseCurrentTesting : !isStudent && canUseExamTesting);
  const canViewDeanStudents = hasServiceAccess(user, SERVICE_ACCESS.dean);
  const showGeneralBlocks = status === "ready" && !isStudent;
  const fullName = [user?.lastName, user?.firstName, user?.patronymic].filter(Boolean).join(" ");
  const visibleModules = modules.filter((module) => !("access" in module) || Boolean(module.access && hasServiceAccess(user, module.access)));

  return (
    <main className="min-h-screen bg-slate-100 px-3 py-5 text-slate-800 sm:px-6 sm:py-10">
      <div className="mx-auto w-full max-w-5xl space-y-6">
        <header>
          <h1 className="m-0 text-2xl font-semibold tracking-tight text-slate-900 sm:text-3xl">
            {status === "ready" ? `Здравствуйте${fullName ? `, ${fullName}` : ""}!` : "Главная"}
          </h1>
          <p className="mb-0 mt-2 text-sm text-slate-600">Личный кабинет ДВГМУ: доступные разделы и данные профиля собраны на одной странице.</p>
        </header>

        {status === "ready" && <Card className="w-full gap-4 p-4 sm:flex-row sm:items-start sm:gap-5 sm:p-5" role="region" aria-label="Профиль">
          <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-blue-50 text-blue-700"><UsersRound aria-hidden="true" className="size-5" /></span>
          <div className="min-w-0 flex-1">
            <p className="m-0 text-xs font-medium uppercase tracking-wide text-slate-500">Пользователь</p>
            <h2 className="m-0 mt-1 break-words text-lg font-semibold text-slate-900">
              {fullName || "Профиль не заполнен"}
            </h2>
            {user && <>
              <div className="mt-3 grid gap-2 text-sm min-[420px]:grid-cols-2 lg:grid-cols-3">
                <div className="min-w-0 rounded-lg bg-slate-50 px-3 py-2"><span className="block text-xs text-slate-500">Электронная почта</span><span className="block truncate font-medium text-slate-700">{user.email || "Не указана"}</span></div>
                <div className="min-w-0 rounded-lg bg-slate-50 px-3 py-2"><span className="block text-xs text-slate-500">Телефон</span><span className="block truncate font-medium text-slate-700">{user.phone || "Не указан"}</span></div>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                <span className="mr-1 text-sm text-slate-500">Роли и доступы</span>
                {user.roles.length ? user.roles.map((role) => <span key={role} className="rounded-full bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-800">{userRoleTitle(role)}</span>) : <span className="rounded-full border border-slate-200 px-2.5 py-1 text-xs text-slate-600">Роли не назначены</span>}
                {!user.roles.includes(UserRole.ADMIN) && (user.permission?.permissions ?? []).map((permission) => <span key={permission} className="rounded-full border border-slate-200 px-2.5 py-1 text-xs text-slate-700">{userPermissionLabel(permission)}</span>)}
              </div>
            </>}
          </div>
          <Button asChild size="lg" className="h-10 w-full shrink-0 gap-2 rounded-lg bg-blue-700 px-4 text-white hover:bg-blue-800 sm:w-auto">
            <NavLink to={ROUTER.PROFILE}>Открыть профиль<ArrowRight aria-hidden="true" /></NavLink>
          </Button>
        </Card>}

        {status === "ready" && isStudent && <section aria-labelledby="certificate-order-heading">
          <NavLink className="group block rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700" to={ROUTER.MY_DOCUMENT_REQUESTS}>
            <Card variant="interactive" className="flex flex-col gap-5 border-blue-200 bg-white p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
              <div className="flex min-w-0 items-start gap-4">
                <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-blue-50 text-blue-700"><FileText aria-hidden="true" className="size-6" /></span>
                <div>
                  <h2 className="m-0 text-lg font-semibold text-slate-900" id="certificate-order-heading">Заказать справку</h2>
                  <p className="mt-1 mb-0 text-sm leading-5 text-slate-600">Подайте заявку в деканат и следите за её статусом в личном кабинете.</p>
                </div>
              </div>
              <span className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 text-sm font-medium text-white transition group-hover:bg-blue-800">Перейти к заказу<ArrowRight aria-hidden="true" className="size-4" /></span>
            </Card>
          </NavLink>
        </section>}

        {showGeneralBlocks && <section aria-labelledby="modules-heading">
          <div className="mb-3 flex items-end justify-between gap-3">
            <div>
              <h2 className="m-0 text-lg font-semibold text-slate-900" id="modules-heading">Доступные модули</h2>
              <p className="m-0 mt-1 text-sm text-slate-600">Показаны разделы, доступные вашей учётной записи.</p>
            </div>
            <span className="text-xs text-slate-500">{visibleModules.length} разделов</span>
          </div>
          <div className="grid gap-3 md:grid-cols-3">
            {visibleModules.map(({ title, description, href, icon: Icon, color }) => (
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
  const hasEmployeeData = Boolean(employee && (
    employee.status || employee.appointments.length > 0
  ));
  const hasDormitoryData = Boolean(dormitory && (
    dormitory.building || dormitory.room
  ));
  const hasProfileData = hasStudentData || hasEmployeeData || hasDormitoryData;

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
            <h1 className="text-2xl font-semibold text-slate-900">Профиль</h1>
            <CardDescription className="mt-1 break-words">
              {status === "loading" ? "Загружаю данные…" : user ? `${user.firstName} ${user.lastName}` : "Не удалось загрузить пользователя"}
            </CardDescription>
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
          <CardContent className="py-5 sm:py-6">
            <dl className="grid gap-x-8 gap-y-5 sm:grid-cols-2 lg:grid-cols-3">
              <ProfileField label="Имя" value={user.firstName} />
              <ProfileField label="Фамилия" value={user.lastName} />
              <ProfileField label="Отчество" value={user.patronymic} />
              <ProfileField label="Электронная почта" value={user.email} />
              <ProfileField label="Телефон" value={user.phone} />
              <ProfileField
                label="Дата рождения"
                value={user.birthday ? new Date(Number(user.birthday.seconds) * 1000).toLocaleDateString("ru-RU") : ""}
              />
              <ProfileField label="UUID" value={user.uuid} />
            </dl>
          </CardContent>
        )}
        {user && <CardContent className="border-t border-slate-100 py-5 sm:py-6">
          <h2 className="mb-4 mt-0 text-lg font-semibold text-slate-900">Роли и права доступа</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <ProfileList label="Роли" values={user.roles.map(userRoleLabel)} emptyText="Роли не назначены." />
            <ProfileList label="Итоговые права" values={(user.permission?.permissions ?? []).map(userPermissionLabel)} emptyText="Права не назначены." />
            <ProfileList label="Права, назначенные напрямую" values={(user.permission?.directPermissions ?? []).map(userPermissionLabel)} emptyText="Прямых назначений нет." />
            <ProfileList label="Группы прав" values={(user.permission?.groups ?? []).map((group) => group.name)} emptyText="Группы не назначены." />
          </div>
        </CardContent>}
        {user && (profileLoading || profileError || hasProfileData) && <CardContent className="border-t border-slate-100 py-5 sm:py-6">
          <h2 className="mb-4 mt-0 text-lg font-semibold text-slate-900">Учебный профиль</h2>
          {profileLoading && <p className="m-0 text-sm text-slate-500" role="status">Загружаю сведения из MDM…</p>}
          {profileError && <div className="flex flex-wrap items-center gap-3" role="alert"><p className="m-0 text-sm text-red-700">{profileError}</p><Button type="button" size="sm" variant="outline" onClick={() => setProfileReload((value) => value + 1)}>Повторить</Button></div>}
          {hasStudentData && student && <section className="mt-3 rounded-xl bg-blue-50/70 p-4">
            <h3 className="mb-3 mt-0 text-sm font-semibold text-blue-950">Данные студента</h3>
            <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
              <ProfileField label="Номер зачётной книжки" value={student.recordBook} />
              <ProfileField label="Учебная группа" value={student.group} />
              <ProfileField label="Факультет" value={student.faculty || (student.facultyCode ? `Код ${student.facultyCode}` : "")} />
              <ProfileField label="Курс" value={Number(student.course) > 0 ? `${Number(student.course)} курс` : ""} />
              <ProfileField label="Год поступления" value={student.admissionYear ? String(student.admissionYear) : ""} />
              <ProfileField label="Форма обучения" value={student.educationForm ? educationFormLabel(student.educationForm) : ""} />
              <ProfileField label="Статус обучения" value={student.status ? studentStatusLabel(student.status) : ""} />
              <ProfileField label="Декан" value={student.dean} />
              <ProfileField label="Записей об обучении" value={student.education.length ? String(student.education.length) : ""} />
            </dl>
            {student.education.length > 0 && <div className="mt-4 space-y-2">
              <h4 className="mb-0 mt-0 text-xs font-semibold uppercase tracking-wide text-slate-500">Дисциплины и успеваемость</h4>
              {student.education.map((record, index) => <div className="grid gap-1 rounded-lg bg-white px-3 py-2 text-sm sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_auto] sm:items-center" key={`${record.subject}-${record.semester}-${index}`}>
                <span className="font-medium text-slate-800">{record.subject || "Дисциплина не указана"}</span>
                <span className="text-slate-500">{[record.teacher, record.semester].filter(Boolean).join(" · ") || "Преподаватель и семестр не указаны"}</span>
                <span className="font-medium text-slate-700">{record.grade ? `Оценка: ${record.grade}` : "Без оценки"}</span>
              </div>)}
            </div>}
          </section>}
          {hasEmployeeData && employee && <section className="mt-3 rounded-xl bg-violet-50/70 p-4">
            <h3 className="mb-3 mt-0 text-sm font-semibold text-violet-950">Данные сотрудника</h3>
            <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
              <ProfileField label="Статус" value={employee.status ? employee.status === UserEmployeeStatus.USER_PRESENCE_STATUS_AVAILABLE ? "Работает" : String(UserEmployeeStatus[employee.status] ?? "").replace(/^USER_PRESENCE_STATUS_/, "") : ""} />
              <ProfileField label="Назначений" value={employee.appointments.length ? String(employee.appointments.length) : ""} />
              <ProfileField label="ID профиля сотрудника" value={employee.id.toString()} />
            </dl>
          </section>}
          {hasDormitoryData && dormitory && <section className="mt-3 rounded-xl bg-emerald-50/70 p-4">
            <h3 className="mb-3 mt-0 text-sm font-semibold text-emerald-950">Проживание в общежитии</h3>
            <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
              <ProfileField label="Общежитие" value={dormitory.building === UserDormitoryBuilding.USER_DORMITORY_BUILDING_2 ? "Общежитие № 2" : dormitory.building === UserDormitoryBuilding.USER_DORMITORY_BUILDING_3 ? "Общежитие № 3" : dormitory.building === UserDormitoryBuilding.USER_DORMITORY_BUILDING_4 ? "Общежитие № 4" : ""} />
              <ProfileField label="Комната" value={dormitory.room} />
            </dl>
          </section>}
        </CardContent>}
        {status === "error" && <CardContent><p className="text-sm text-red-700" role="alert">Не удалось загрузить данные пользователя.</p></CardContent>}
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
          {passwordMessage && <p className={`m-0 text-sm ${passwordMessage === "Пароль изменён." ? "text-emerald-700" : "text-red-700"}`} role="status">{passwordMessage}</p>}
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
    <div>
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className="mt-1 break-all text-sm font-medium text-slate-800">{value}</dd>
    </div>
  );
}

function ProfileList({ label, values, emptyText }: { label: string; values: string[]; emptyText: string }) {
  return (
    <section className="min-w-0 rounded-xl border border-slate-200 bg-slate-50 p-4">
      <h3 className="m-0 text-sm font-semibold text-slate-800">{label}</h3>
      {values.length > 0 ? <ul className="mt-3 flex list-none flex-wrap gap-2 p-0">
        {values.map((value, index) => <li className="max-w-full break-words rounded-lg bg-white px-2.5 py-1.5 text-xs text-slate-700 ring-1 ring-slate-200" key={`${value}-${index}`}>{value}</li>)}
      </ul> : <p className="mb-0 mt-2 text-sm text-slate-500">{emptyText}</p>}
    </section>
  );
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
          className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 pr-11 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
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

function userRoleTitle(role: UserRole) {
  if (role === UserRole.STUDENT) return "Студент";
  if (role === UserRole.EMPLOYEE) return "Сотрудник";
  if (role === UserRole.ADMIN) return "Администратор";
  return "Пользователь";
}
