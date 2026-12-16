import { useEffect, useState, type ReactNode } from "react";
import { NavLink, useLocation } from "react-router";
import { AnimatePresence, domAnimation, LazyMotion, MotionConfig } from "motion/react";
import * as m from "motion/react-m";
import { ROUTER } from "@/shared/config/path";
import { appText, TestingLanguageControl } from "@/widgets/test/testing-i18n";
import { localizeReactNode } from "@/shared/lib/localize-react-node";
import { ThemeMenu } from "./theme-menu.ui";
import { useUserProvider, userHasPermission } from "@/widgets/session";
import { UserPermission, UserRole } from "@fesmu/contract/mdm/enum/user.enum_pb";
import {
  BarChart3,
  ClipboardCheck,
  CircleHelp,
  ClipboardList,
  GraduationCap,
  FileText,
  House,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Settings2,
  UserRound,
  UsersRound,
  X,
} from "lucide-react";

const navigation = [
  { title: "Главная", icon: House, href: ROUTER.INDEX },
  { title: "Мои задачи", icon: ClipboardList, href: ROUTER.TASKS },
  { title: "Аналитика", icon: BarChart3, href: ROUTER.ANALYTICS },
];

const workspaceItems = [
  { title: "Мои справки", icon: FileText, href: ROUTER.MY_DOCUMENT_REQUESTS },
  { title: "Документы", icon: FileText, href: ROUTER.DOCUMENTS },
];

export function Sidebar({ children }: { children: ReactNode }) {
  const { user, status } = useUserProvider();
  const location = useLocation();
  const logout = useUserProvider((state) => state.logout);
  const canOpenTasks = userHasPermission(user, UserPermission.TASK_READ) || userHasPermission(user, UserPermission.TASK_CREATE);
  const isStudent = user?.roles.includes(UserRole.STUDENT) === true && !user.roles.includes(UserRole.ADMIN);
  const canApproveTestResults = userHasPermission(user, UserPermission.TEST_RESULTS_APPROVE);
  const canUseCurrentTesting = user?.roles.includes(UserRole.ADMIN) === true || isStudent || userHasPermission(user, UserPermission.TEST_MANAGE) || userHasPermission(user, UserPermission.TEST_CURRENT_MANAGE);
  const canUseExamTesting = user?.roles.includes(UserRole.ADMIN) === true || isStudent || canApproveTestResults || userHasPermission(user, UserPermission.TEST_MANAGE) || userHasPermission(user, UserPermission.TEST_EXAM_MANAGE);
  const canAccessDormitory = userHasPermission(user, UserPermission.DORMITORY_VIEW)
    || userHasPermission(user, UserPermission.DORMITORY_REGISTER)
    || userHasPermission(user, UserPermission.DORMITORY_MANAGE);
  const canViewDeanStudents = userHasPermission(user, UserPermission.DEAN_STUDENTS_VIEW);
  const canManageUsers = user?.roles.includes(UserRole.ADMIN) ?? false;
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(() => window.matchMedia("(max-width: 767px)").matches);
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth);
  const isDesktopCollapsed = collapsed && !isMobile;
  const sidebarWidth = isDesktopCollapsed ? 72 : isMobile ? Math.min(320, viewportWidth - 16) : 256;
  const activeTestingCategory = new URLSearchParams(location.search).get("category");
  const examPath = isStudent ? ROUTER.EXAM_ACCESS : ROUTER.EXAM_TEST;
  const giaPath = isStudent ? ROUTER.EXAM_ACCESS + "?category=gia" : ROUTER.TESTING + "?category=gia";
  const testingNavClass = (category: string) => {
    const active = category === "gia"
      ? (location.pathname === ROUTER.TESTING || location.pathname === ROUTER.EXAM_ACCESS) && activeTestingCategory === "gia"
      : category === "exam"
        ? location.pathname === ROUTER.EXAM_TEST || (location.pathname === ROUTER.EXAM_ACCESS && activeTestingCategory !== "gia") || (location.pathname === ROUTER.TESTING && (activeTestingCategory === "exam" || activeTestingCategory === null))
        : location.pathname === ROUTER.TESTING && activeTestingCategory === category;
    return `group flex h-9 items-center gap-3 rounded-md px-2.5 text-sm transition-colors ${active ? "bg-slate-100 font-medium text-slate-950" : "text-slate-600 hover:bg-slate-50 hover:text-slate-950"} ${isDesktopCollapsed ? "md:justify-center md:gap-0 md:px-0" : ""}`;
  };

  useEffect(() => {
    const media = window.matchMedia("(max-width: 767px)");
    const updateViewport = () => {
      setIsMobile(media.matches);
      setViewportWidth(window.innerWidth);
      if (!media.matches) setMobileOpen(false);
    };

    media.addEventListener("change", updateViewport);
    window.addEventListener("resize", updateViewport);
    return () => {
      media.removeEventListener("change", updateViewport);
      window.removeEventListener("resize", updateViewport);
    };
  }, []);

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname, location.search, location.hash]);

  useEffect(() => {
    if (!mobileOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileOpen(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [mobileOpen]);

  return (
    <LazyMotion features={domAnimation} strict>
      <MotionConfig reducedMotion="user">
        <div className="relative flex min-h-screen w-full bg-slate-100">
          <AnimatePresence>
            {mobileOpen && (
              <m.button
                aria-label="Закрыть меню"
                className="fixed inset-0 z-30 bg-slate-950/40 md:hidden"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.18 }}
                onClick={() => setMobileOpen(false)}
              />
            )}
          </AnimatePresence>

          <m.aside
            aria-hidden={isMobile && !mobileOpen}
            inert={isMobile && !mobileOpen}
            aria-label="Навигационное меню"
            aria-modal={isMobile && mobileOpen ? true : undefined}
            role={isMobile && mobileOpen ? "dialog" : undefined}
            className="fixed inset-y-0 left-0 z-40 flex h-[100dvh] max-h-[100dvh] flex-col border-r border-slate-200 bg-white pt-[env(safe-area-inset-top)] shadow-xl md:sticky md:top-0 md:z-10 md:h-screen md:max-h-screen md:pt-0 md:shadow-none"
            initial={false}
            animate={{
              width: sidebarWidth,
              x: isMobile && !mobileOpen ? -sidebarWidth - 2 : 0,
              visibility: isMobile && !mobileOpen ? "hidden" : "visible",
            }}
            transition={{
              width: { type: "spring", stiffness: 360, damping: 38 },
              x: { type: "spring", stiffness: 360, damping: 38 },
            }}
          >
            <header className={`relative flex h-16 shrink-0 items-center justify-between gap-3 border-b border-slate-100 px-3 ${isDesktopCollapsed ? "md:justify-center md:px-0" : ""}`}>
              <div className={`flex min-w-0 flex-1 items-center gap-3 p-1.5 text-left ${isDesktopCollapsed ? "md:flex-none md:justify-center md:gap-0 md:p-0" : ""}`}>
                <span className="relative grid size-9 shrink-0 place-items-center overflow-hidden rounded-lg bg-blue-700">
                  <img aria-hidden="true" alt="" src="/brand-mark.png" className="absolute size-16 max-w-none mix-blend-screen" />
                </span>
                <SidebarLabel collapsed={isDesktopCollapsed} className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-slate-900">ДВГМУ</span>
                  <span className="block truncate text-xs text-slate-500">Личный кабинет</span>
                </SidebarLabel>
              </div>
              <button
                aria-label="Закрыть меню"
                className="rounded-md p-2 text-slate-500 hover:bg-slate-100 md:hidden"
                onClick={() => setMobileOpen(false)}
                type="button"
              >
                <X className="size-4" />
              </button>
              {isDesktopCollapsed && (
                <button
                  aria-label="Развернуть меню"
                  className="absolute -right-3 top-6 z-20 hidden size-6 place-items-center rounded-full border border-slate-200 bg-white text-slate-600 shadow-sm hover:bg-slate-50 md:grid"
                  onClick={() => setCollapsed(false)}
                  title="Развернуть меню"
                  type="button"
                >
                  <PanelLeftOpen className="size-3.5 shrink-0" />
                </button>
              )}
              {!isDesktopCollapsed && (
                <button
                  aria-label="Свернуть меню"
                  className="hidden shrink-0 rounded-md p-2 text-slate-500 hover:bg-slate-100 md:inline-flex"
                  onClick={() => setCollapsed(true)}
                  type="button"
                >
                  <PanelLeftClose className="size-4 shrink-0" />
                </button>
              )}
            </header>

            <nav aria-label="Основная навигация" className="min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain px-3 py-4">
              <SidebarSection title="Платформа" collapsed={collapsed}>
                {navigation.filter((item) => {
                  if (item.href === ROUTER.TASKS) return canOpenTasks;
                  return true;
                }).map(({ title, icon: Icon, href }) => (
                  <NavLink
                    className={({ isActive }) => `group flex h-9 items-center gap-3 rounded-md px-2.5 text-sm transition-colors ${isActive ? "bg-slate-100 font-medium text-slate-950" : "text-slate-600 hover:bg-slate-50 hover:text-slate-950"} ${isDesktopCollapsed ? "md:justify-center md:gap-0 md:px-0" : ""}`}
                    end
                    to={href}
                    key={title}
                    onClick={() => setMobileOpen(false)}
                    title={isDesktopCollapsed ? title : undefined}
                  >
                    <Icon aria-hidden="true" className="size-4 shrink-0" />
                    <SidebarLabel collapsed={isDesktopCollapsed}>{title}</SidebarLabel>
                  </NavLink>
                ))}
              </SidebarSection>

              {(canUseCurrentTesting || canUseExamTesting) && <SidebarSection className="mt-7" title="Обучение" collapsed={collapsed}>
                {canUseCurrentTesting && <NavLink className={testingNavClass("current")} end to={`${ROUTER.TESTING}?category=current`} onClick={() => setMobileOpen(false)} title={isDesktopCollapsed ? "Текущий контроль" : undefined}>
                  <ClipboardList aria-hidden="true" className="size-4 shrink-0" /><SidebarLabel collapsed={isDesktopCollapsed}>Текущий контроль</SidebarLabel>
                </NavLink>}
                {canUseExamTesting && <NavLink className={testingNavClass("exam")} end to={examPath} onClick={() => setMobileOpen(false)} title={isDesktopCollapsed ? "Экзамены" : undefined}>
                  <ClipboardCheck aria-hidden="true" className="size-4 shrink-0" /><SidebarLabel collapsed={isDesktopCollapsed}>Экзамены</SidebarLabel>
                </NavLink>}
                {canUseExamTesting && <NavLink className={testingNavClass("gia")} end to={giaPath} onClick={() => setMobileOpen(false)} title={isDesktopCollapsed ? "ГИА" : undefined}>
                  <GraduationCap aria-hidden="true" className="size-4 shrink-0" /><SidebarLabel collapsed={isDesktopCollapsed}>ГИА</SidebarLabel>
                </NavLink>}
              </SidebarSection>}

              {canAccessDormitory && <SidebarSection className="mt-7" title="Общежитие" collapsed={collapsed}>
                <NavLink
                  className={({ isActive }) => `flex h-9 items-center gap-3 rounded-md px-2.5 text-sm transition-colors ${isActive ? "bg-slate-100 font-medium text-slate-950" : "text-slate-600 hover:bg-slate-50 hover:text-slate-950"} ${isDesktopCollapsed ? "md:justify-center md:gap-0 md:px-0" : ""}`}
                  end
                  to={ROUTER.DORMITORY}
                  onClick={() => setMobileOpen(false)}
                  title={isDesktopCollapsed ? "Дежурство" : undefined}
                >
                  <ClipboardList aria-hidden="true" className="size-4 shrink-0" />
                  <SidebarLabel collapsed={isDesktopCollapsed}>Дежурство</SidebarLabel>
                </NavLink>
              </SidebarSection>}

              {canViewDeanStudents && <SidebarSection className="mt-7" title="Деканат" collapsed={collapsed}>
                <NavLink
                  className={({ isActive }) => `flex h-9 items-center gap-3 rounded-md px-2.5 text-sm transition-colors ${isActive ? "bg-slate-100 font-medium text-slate-950" : "text-slate-600 hover:bg-slate-50 hover:text-slate-950"} ${isDesktopCollapsed ? "md:justify-center md:gap-0 md:px-0" : ""}`}
                  end
                  to={ROUTER.DEAN_CERTIFICATES}
                  onClick={() => setMobileOpen(false)}
                  title={isDesktopCollapsed ? "Справки" : undefined}
                >
                  <FileText aria-hidden="true" className="size-4 shrink-0" />
                  <SidebarLabel collapsed={isDesktopCollapsed}>Справки</SidebarLabel>
                </NavLink>
                <NavLink
                  className={({ isActive }) => `flex h-9 items-center gap-3 rounded-md px-2.5 text-sm transition-colors ${isActive ? "bg-slate-100 font-medium text-slate-950" : "text-slate-600 hover:bg-slate-50 hover:text-slate-950"} ${isDesktopCollapsed ? "md:justify-center md:gap-0 md:px-0" : ""}`}
                  end
                  to={ROUTER.DEAN_STUDENTS}
                  onClick={() => setMobileOpen(false)}
                  title={isDesktopCollapsed ? "Студенты" : undefined}
                >
                  <UsersRound aria-hidden="true" className="size-4 shrink-0" />
                  <SidebarLabel collapsed={isDesktopCollapsed}>Студенты</SidebarLabel>
                </NavLink>
                <NavLink
                  className={({ isActive }) => `flex h-9 items-center gap-3 rounded-md px-2.5 text-sm transition-colors ${isActive ? "bg-slate-100 font-medium text-slate-950" : "text-slate-600 hover:bg-slate-50 hover:text-slate-950"} ${isDesktopCollapsed ? "md:justify-center md:gap-0 md:px-0" : ""}`}
                  end
                  to={ROUTER.DEAN_EDUCATION}
                  onClick={() => setMobileOpen(false)}
                  title={isDesktopCollapsed ? "Ведомость" : undefined}
                >
                  <ClipboardCheck aria-hidden="true" className="size-4 shrink-0" />
                  <SidebarLabel collapsed={isDesktopCollapsed}>Ведомость</SidebarLabel>
                </NavLink>
              </SidebarSection>}

              {canManageUsers && (
                <SidebarSection className="mt-7" title="Управление" collapsed={collapsed}>
                  <NavLink
                    className={({ isActive }) => `group flex h-9 items-center gap-3 rounded-md px-2.5 text-sm transition-colors ${isActive ? "bg-slate-100 font-medium text-slate-950" : "text-slate-600 hover:bg-slate-50 hover:text-slate-950"} ${isDesktopCollapsed ? "md:justify-center md:gap-0 md:px-0" : ""}`}
                    end
                    to={ROUTER.USERS}
                    onClick={() => setMobileOpen(false)}
                    title={isDesktopCollapsed ? "Пользователи" : undefined}
                  >
                    <UsersRound aria-hidden="true" className="size-4 shrink-0" />
                    <SidebarLabel collapsed={isDesktopCollapsed}>Пользователи</SidebarLabel>
                  </NavLink>
                </SidebarSection>
              )}

              <SidebarSection className="mt-7" title="Рабочая область" collapsed={collapsed}>
                {workspaceItems.map(({ title, icon: Icon, href }) => (
                  <NavLink
                    className={({ isActive }) => `flex h-9 w-full items-center gap-3 rounded-md px-2.5 text-left text-sm transition-colors ${isActive ? "bg-slate-100 font-medium text-slate-950" : "text-slate-600 hover:bg-slate-50 hover:text-slate-950"} ${isDesktopCollapsed ? "md:justify-center md:gap-0 md:px-0" : ""}`}
                    end
                    to={href}
                    key={title}
                    title={isDesktopCollapsed ? title : undefined}
                    onClick={() => setMobileOpen(false)}
                  >
                    <Icon aria-hidden="true" className="size-4 shrink-0" />
                    <SidebarLabel collapsed={isDesktopCollapsed}>{title}</SidebarLabel>
                  </NavLink>
                ))}
              </SidebarSection>
            </nav>

            <footer className="shrink-0 border-t border-slate-100 p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
              <NavLink
                className={`flex min-h-12 min-w-0 items-center gap-3 rounded-xl border border-slate-100 bg-slate-50 px-2.5 py-2 hover:bg-slate-100 ${isDesktopCollapsed ? "md:justify-center md:gap-0 md:border-0 md:bg-transparent md:px-0 md:hover:bg-transparent" : ""}`}
                to={ROUTER.PROFILE}
                title={appText("Открыть профиль")}
              >
                <span className="grid size-9 shrink-0 place-items-center rounded-full bg-white text-slate-600">
                  <UserRound aria-hidden="true" className="size-4" />
                </span>
                <SidebarLabel collapsed={isDesktopCollapsed} className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-slate-800">
                    {user ? `${user.firstName} ${user.lastName}` : status === "loading" ? "Загружаю профиль…" : "Профиль"}
                  </span>
                  <span className="block truncate text-xs text-slate-500">
                    {user?.email || user?.phone || "Открыть профиль"}
                  </span>
                </SidebarLabel>
              </NavLink>
              <div className={`mt-2 grid grid-cols-2 gap-1 ${isDesktopCollapsed ? "md:grid-cols-1" : ""}`}>
                <button className={`flex h-9 min-w-0 cursor-not-allowed items-center justify-center gap-2 rounded-md px-2 text-xs text-slate-400 ${isDesktopCollapsed ? "md:w-full md:flex-none md:gap-0 md:px-0" : ""}`} disabled type="button" title="Раздел скоро появится">
                  <CircleHelp aria-hidden="true" className="size-4 shrink-0" />
                  <SidebarLabel collapsed={isDesktopCollapsed} className="min-w-0">Помощь</SidebarLabel>
                </button>
                <button className={`flex h-9 min-w-0 cursor-not-allowed items-center justify-center gap-2 rounded-md px-2 text-xs text-slate-400 ${isDesktopCollapsed ? "md:w-full md:flex-none md:gap-0 md:px-0" : ""}`} disabled type="button" title="Раздел скоро появится">
                  <Settings2 aria-hidden="true" className="size-4 shrink-0" />
                  <SidebarLabel collapsed={isDesktopCollapsed} className="min-w-0">Настройки</SidebarLabel>
                </button>
              </div>
              <button
                className={`mt-1 flex h-9 w-full items-center justify-center gap-2 rounded-md px-2 text-xs text-slate-500 hover:bg-slate-100 hover:text-slate-900 ${isDesktopCollapsed ? "md:gap-0 md:px-0" : ""}`}
                onClick={() => void logout()}
                title="Выйти"
                type="button"
              >
                <LogOut aria-hidden="true" className="size-4 shrink-0" />
                <SidebarLabel collapsed={isDesktopCollapsed}>Выйти</SidebarLabel>
              </button>
            </footer>
          </m.aside>

          <div className="flex min-w-0 flex-1 flex-col">
            <ApplicationHeader>
              <button aria-label="Открыть меню" className="rounded-md p-2 text-slate-600 hover:bg-slate-100 md:hidden" onClick={() => setMobileOpen(true)} type="button">
                <Menu className="size-5" />
              </button>
              <span className="flex-1 text-sm font-medium text-slate-800">Личный кабинет</span>
            </ApplicationHeader>
            <div className="min-w-0 flex-1">{children}</div>
          </div>
        </div>
      </MotionConfig>
    </LazyMotion>
  );
}

export function ApplicationHeader({ children }: { children?: ReactNode }) {
  return <header className="flex h-[calc(3.5rem+env(safe-area-inset-top))] shrink-0 items-center gap-3 border-b border-slate-200 bg-white px-4 pt-[env(safe-area-inset-top)] md:h-14 md:pt-0">
    {localizeReactNode(children)}
    <div className="ml-auto flex items-center gap-2"><TestingLanguageControl /><ThemeMenu /></div>
  </header>;
}

function SidebarSection({
  children,
  className = "",
  collapsed,
  title,
}: {
  children: ReactNode;
  className?: string;
  collapsed: boolean;
  title: string;
}) {
  return (
    <section className={className}>
      <h2 className={`mb-2 px-2.5 text-xs font-medium text-slate-400 ${collapsed ? "md:sr-only md:mb-0" : ""}`}>{appText(title)}</h2>
      <div className="space-y-1">{children}</div>
    </section>
  );
}

function SidebarLabel({
  children,
  className = "",
  collapsed,
}: {
  children: ReactNode;
  className?: string;
  collapsed: boolean;
}) {
  return (
    <m.span
      aria-hidden={collapsed}
      animate={{ opacity: collapsed ? 0 : 1, width: collapsed ? 0 : "auto" }}
      className={`overflow-hidden whitespace-nowrap ${className}`}
      transition={{
        opacity: { duration: 0.12, delay: collapsed ? 0 : 0.12 },
        width: { duration: 0.18, ease: "easeInOut" },
      }}
    >
      {localizeReactNode(children)}
    </m.span>
  );
}
