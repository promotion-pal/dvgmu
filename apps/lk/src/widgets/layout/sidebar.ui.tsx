import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, NavLink, useLocation } from "react-router";
import { AnimatePresence, domAnimation, LazyMotion, MotionConfig } from "motion/react";
import * as m from "motion/react-m";
import { ArrowRight, BarChart3, BookOpen, Building2, CalendarDays, CalendarRange, CheckSquare, ChevronRight, ClipboardList, FileText, GraduationCap, Grid2X2, LayoutGrid, ListChecks, ListTodo, LogOut, Menu, PackageCheck, PanelLeftClose, PanelLeftOpen, Search, Star, Terminal, UsersRound, X } from "lucide-react";
import { usePayrollAccess } from "@/features/salaria/payroll-access";
import { ROUTER } from "@/shared/config/path";
import { HOME_LINKS_CHANGE_EVENT, SIDEBAR_PANEL_EVENT, readHomeLinks, rememberHomeSection, saveHomeLinks, type SidebarPanelRequest } from "@/shared/lib/home-navigation";
import { userRoleLabel } from "@/widgets/users/users.utils";
import { CommonModal } from "@/shared/components/modal";
import { ThemeMenu } from "./theme-menu.ui";
import { TestingLanguageControl } from "@/widgets/test/testing-i18n";
import { NotificationBell } from "@/widgets/notifications";
import { hasServiceAccess, SERVICE_ACCESS, useUserProvider, userHasPermission } from "@/widgets/session";
import { UserPermission, UserRole } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { taskCallOptions, taskClient } from "@/features/tasks/api";
import type { TaskAccess } from "@/features/tasks/task-access";
import "./sidebar.css";

type HomeSection = {
  title: string;
  description: string;
  href: string;
  icon: typeof Search;
  group: string;
};
type SidebarPanel = SidebarPanelRequest | null;

const temporarilyHidden = new Set<string>([
  ROUTER.PURCHASE,
  ROUTER.DEAN_CERTIFICATES,
  ROUTER.DEAN_STUDENTS,
  ROUTER.DEAN_EDUCATION,
  ROUTER.MY_DOCUMENT_REQUESTS,
  ROUTER.DOCUMENTS,
]);

export function Sidebar({ children }: { children: ReactNode }) {
  const { user, status, userId } = useUserProvider();
  const fetchFullByID = useUserProvider((state) => state.fetchFullByID);
  const location = useLocation();
  const logout = useUserProvider((state) => state.logout);
  const isStudent = user?.roles.includes(UserRole.STUDENT) === true && !user.roles.includes(UserRole.ADMIN);
  const canManageSchedule = user?.roles.includes(UserRole.ADMIN) === true;
  const canViewScheduleFeedback = canManageSchedule || userHasPermission(user, UserPermission.SCHEDULE_FEEDBACK);
  const canPlanSchedule = canManageSchedule || userHasPermission(user, UserPermission.SCHEDULE_DRAFTS) || userHasPermission(user, UserPermission.SCHEDULE_ASSIGNMENTS);
  const canManageScheduleCatalog = canManageSchedule || userHasPermission(user, UserPermission.SCHEDULE_CATALOG);
  const canManageScheduleWorkload = canManageSchedule || userHasPermission(user, UserPermission.SCHEDULE_DRAFTS);
  const payroll = usePayrollAccess();
  const canAccessTasks = hasServiceAccess(user, SERVICE_ACCESS.tasks);
  const [taskAccess, setTaskAccess] = useState<TaskAccess>();
  const [hasDormitoryProfile, setHasDormitoryProfile] = useState(false);
  const taskUserKey = userId?.toString() ?? "guest";
  const accountKey = userId?.toString() ?? "guest";
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(() => window.matchMedia("(max-width: 767px)").matches);
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth);
  const [panel, setPanel] = useState<SidebarPanel>(null);
  const [query, setQuery] = useState("");
  const [favorites, setFavorites] = useState<string[]>([]);
  const [expandedGroups, setExpandedGroups] = useState<string[]>([]);
  const manuallyCollapsedGroups = useRef(new Set<string>());
  const isDesktopCollapsed = collapsed && !isMobile;
  const sidebarWidth = isDesktopCollapsed ? 76 : isMobile ? Math.min(320, viewportWidth - 16) : 288;
  const activeHref = `${location.pathname}${location.search}`;

  useEffect(() => {
    setTaskAccess(undefined);
    if (!canAccessTasks) return;
    const controller = new AbortController();
    taskClient.getMyTaskAccess({}, { ...taskCallOptions, signal: controller.signal }).then(
      (access) => { if (!controller.signal.aborted) setTaskAccess(access); },
      () => { if (!controller.signal.aborted) setTaskAccess(undefined); },
    );
    return () => controller.abort();
  }, [canAccessTasks, taskUserKey]);

  useEffect(() => {
    if (status !== "ready" || !user) {
      setHasDormitoryProfile(false);
      return;
    }
    let active = true;
    void fetchFullByID(user.id).then(
      (profile) => {
        if (active) setHasDormitoryProfile(Boolean(profile.dormitory?.building || profile.dormitory?.room));
      },
      () => {
        if (active) setHasDormitoryProfile(false);
      },
    );
    return () => { active = false; };
  }, [fetchFullByID, status, user?.id]);

  const availableSections = useMemo(() => {
    const sections: HomeSection[] = [];
    if (hasServiceAccess(user, SERVICE_ACCESS.purchase)) {
      sections.push({ title: "Закупки", description: "Мои закупки", href: ROUTER.PURCHASE, icon: Grid2X2, group: "Платформа" });
    }
    if (hasServiceAccess(user, SERVICE_ACCESS.facilities)) {
      sections.push({ title: "Кабинеты", description: "Справочник помещений и корпусов", href: ROUTER.FACILITIES, icon: Building2, group: "Инфраструктура" });
      sections.push({ title: "Инфраструктура", description: "Карта помещений и макет корпуса", href: ROUTER.FACILITIES_MAP, icon: Building2, group: "Инфраструктура" });
    }
    if (hasServiceAccess(user, SERVICE_ACCESS.inventory)) {
      sections.push({ title: "Инвентаризация", description: "Учёт объектов по кабинетам", href: ROUTER.INVENTORY, icon: PackageCheck, group: "Инфраструктура" });
    }
    if (hasServiceAccess(user, SERVICE_ACCESS.schedule)) {
      sections.push({ title: "Календарь занятий", description: "Просмотр расписания занятий", href: ROUTER.SCHEDULA, icon: CalendarDays, group: "Обучение" });
      if (!isStudent && canViewScheduleFeedback) {
        sections.push({ title: "Отзывы о занятиях", description: "Отзывы и обратная связь по занятиям", href: ROUTER.SCHEDULA_FEEDBACK, icon: FileText, group: "Обучение" });
      }
      if (!isStudent && canPlanSchedule) {
        sections.push({ title: "Шахматка", description: "Планирование и распределение занятий", href: ROUTER.SCHEDULA_PLANNER, icon: CalendarRange, group: "Обучение" });
      }
      if (!isStudent && canManageScheduleCatalog) {
        sections.push({ title: "Учебные годы и праздники", description: "Настройка учебных периодов и календаря", href: ROUTER.SCHEDULA_TERMS, icon: CalendarDays, group: "Обучение" });
      }
      if (!isStudent && canManageScheduleWorkload) {
        sections.push({ title: "Реестр нагрузки", description: "Нагрузка и занятия подразделений", href: ROUTER.SCHEDULA_WORKLOAD, icon: ClipboardList, group: "Обучение" });
      }
      if (!isStudent && (canManageScheduleCatalog || canManageScheduleWorkload)) {
        sections.push({ title: "Дисциплины кафедр", description: "Справочник дисциплин кафедр", href: ROUTER.SCHEDULA_SUBJECTS, icon: BookOpen, group: "Обучение" });
      }
    }
    if (user?.roles.some((role) => role === UserRole.EMPLOYEE || role === UserRole.ADMIN)) {
      sections.push({ title: "Расчётные листки", description: "Начисления, выплаты и удержания", href: ROUTER.PAYSLIPS, icon: FileText, group: "Рабочая область" });
    }
    if (payroll?.canImport) sections.push({ title: "Импорт расчётных листков", description: "Загрузка XLSX и журнал импорта", href: ROUTER.PAYSLIPS + "?view=import", icon: ClipboardList, group: "Рабочая область" });
    if (payroll?.canAnswerQuestions) sections.push({ title: "Вопросы по расчётным листкам", description: "Обращения сотрудников", href: ROUTER.PAYSLIPS + "?view=question-queue", icon: FileText, group: "Рабочая область" });
    if (payroll?.canSummarize) sections.push({ title: "Аналитика зарплаты", description: "Сводка и детализация по подразделениям", href: ROUTER.PAYROLL, icon: BarChart3, group: "Управление" });
    if (payroll?.canManage || user?.roles.includes(UserRole.ADMIN)) {
      sections.push({ title: "Доступ к расчётным листкам", description: "Управление правами", href: ROUTER.PAYROLL_ACCESS, icon: UsersRound, group: "Управление" });
    }
    if (canAccessTasks) {
      sections.push(
        { title: "Заявки", description: "Каталог услуг и подача заявок", href: ROUTER.TASKS, icon: ListChecks, group: "Сервис заявок" },
        { title: "Мои заявки", description: "Статусы и история ваших обращений", href: ROUTER.MY_TASKS, icon: ClipboardList, group: "Сервис заявок" },
        { title: "На проверке", description: "Проверка результатов заявок", href: ROUTER.TASK_REVIEW, icon: ClipboardList, group: "Сервис заявок" },
      );
      if (taskAccess?.canDispatch) {
        sections.push({ title: "Диспетчеризация", description: "Распределение заявок", href: ROUTER.TASK_DISPATCH, icon: ListTodo, group: "Сервис заявок" });
      }
      if (taskAccess?.canViewRegistry) {
        sections.push({ title: "Реестр заявок", description: "Поиск и выгрузка заявок", href: ROUTER.TASK_REGISTRY, icon: ListChecks, group: "Сервис заявок" });
      }
      if (taskAccess?.canExecute || taskAccess?.canViewQueues) {
        sections.push({ title: "Личный архив", description: "История моей работы", href: ROUTER.TASK_ARCHIVE, icon: ClipboardList, group: "Сервис заявок" });
      }
      if (taskAccess?.canExecute) {
        sections.push({ title: "Назначено мне", description: "Заявки, назначенные вам", href: ROUTER.ASSIGNED_TASKS, icon: ListTodo, group: "Сервис заявок" });
      }
      if (taskAccess?.canViewQueues) {
        sections.push({ title: "Рабочие очереди", description: "Заявки в доступных очередях", href: ROUTER.WORK_QUEUES, icon: ListChecks, group: "Сервис заявок" });
      }
      if (taskAccess?.canViewAnalytics) {
        sections.push({ title: "Аналитика заявок", description: "Сроки и результаты работы с заявками", href: ROUTER.TASK_SLA_REPORT, icon: BarChart3, group: "Сервис заявок" });
      }
    }
    if (hasServiceAccess(user, SERVICE_ACCESS.users) && canAccessTasks) {
      sections.push({ title: "Справочники заявок", description: "Услуги, направления, очереди и настройки", href: ROUTER.TASK_DICTIONARIES, icon: ClipboardList, group: "Сервис заявок" });
    }
    if (!isStudent) {
      sections.push({ title: "Аналитика", description: "Опросы и отзывы подразделений", href: ROUTER.ANALYTICS, icon: BarChart3, group: "Платформа" });
    }
    if (hasServiceAccess(user, SERVICE_ACCESS.testingCurrent)) {
      const href = `${ROUTER.TESTING}?category=current`;
      sections.push({ title: "Текущее тестирование", description: "Назначенные тесты и история результатов", href, icon: CheckSquare, group: "Обучение" });
    }
    const canManageDormitory = userHasPermission(user, UserPermission.DORMITORY_VIEW)
      || userHasPermission(user, UserPermission.DORMITORY_MANAGE);
    if (hasServiceAccess(user, SERVICE_ACCESS.dormitory) && (hasDormitoryProfile || canManageDormitory)) {
      sections.push({ title: "Дежурство", description: "График и запись на дежурство", href: ROUTER.DORMITORY, icon: Grid2X2, group: "Общежитие" });
    }
    if (hasServiceAccess(user, SERVICE_ACCESS.dean)) {
      sections.push({ title: "Справки", description: "Заказ и получение справок", href: ROUTER.DEAN_CERTIFICATES, icon: BookOpen, group: "Деканат" });
      sections.push({ title: "Студенты", description: "Список и сведения о студентах", href: ROUTER.DEAN_STUDENTS, icon: GraduationCap, group: "Деканат" });
      sections.push({ title: "Ведомость", description: "Успеваемость, посещаемость и пропуски", href: ROUTER.DEAN_EDUCATION, icon: CheckSquare, group: "Деканат" });
    }
    if (hasServiceAccess(user, SERVICE_ACCESS.users)) {
      sections.push({ title: "Пользователи", description: "Профили и роли", href: ROUTER.USERS, icon: UsersRound, group: "Управление" });
    }
    sections.push({ title: "Мои справки", description: "Заявки на справки в деканат", href: ROUTER.MY_DOCUMENT_REQUESTS, icon: BookOpen, group: "Рабочая область" });
    sections.push({ title: "Руководство", description: "Инструкции и материалы портала", href: ROUTER.DOCUMENTS, icon: BookOpen, group: "Рабочая область" });
    return sections.filter(({ href }) => !temporarilyHidden.has(href));
  }, [payroll, canAccessTasks, canManageScheduleCatalog, canManageScheduleWorkload, canPlanSchedule, canViewScheduleFeedback, hasDormitoryProfile, isStudent, taskAccess, user]);

  const sectionsByHref = new Map(availableSections.map((section) => [section.href, section]));
  const favoriteSections = favorites.flatMap((href) => {
    const section = sectionsByHref.get(href);
    return section ? [section] : [];
  });
  const filteredSections = availableSections.filter((section) =>
    `${section.title} ${section.description}`.toLocaleLowerCase("ru").includes(query.trim().toLocaleLowerCase("ru")),
  );
  const groups = [...new Set(availableSections.map(({ group }) => group))].map((label) => ({
    label,
    items: availableSections.filter((section) => section.group === label),
  }));
  const activeGroup = groups.find(({ items }) => items.some(({ href }) => href === activeHref || href.split("?")[0] === location.pathname));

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
    if (!isMobile || !mobileOpen || panel !== null) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileOpen(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [isMobile, mobileOpen, panel]);

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname, location.search, location.hash]);

  useEffect(() => {
    if (status !== "ready" || userId == null) return;
    rememberHomeSection(userId.toString(), activeHref);
  }, [activeHref, status, userId]);

  useEffect(() => {
    const refresh = () => setFavorites(readHomeLinks(accountKey, "favorites"));
    refresh();
    window.addEventListener("storage", refresh);
    window.addEventListener(HOME_LINKS_CHANGE_EVENT, refresh);
    return () => {
      window.removeEventListener("storage", refresh);
      window.removeEventListener(HOME_LINKS_CHANGE_EVENT, refresh);
    };
  }, [accountKey]);

  useEffect(() => {
    manuallyCollapsedGroups.current.clear();
  }, [location.pathname, location.search]);

  useEffect(() => {
    if (!activeGroup || expandedGroups.includes(activeGroup.label) || manuallyCollapsedGroups.current.has(activeGroup.label)) return;
    setExpandedGroups((current) => [...current, activeGroup.label]);
  }, [activeGroup, expandedGroups]);

  useEffect(() => {
    const onShortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setQuery("");
        setPanel("search");
      }
    };
    const onPanelRequest = (event: Event) => {
      const requestedPanel = (event as CustomEvent<SidebarPanelRequest>).detail;
      if (requestedPanel === "search") setQuery("");
      setPanel(requestedPanel);
    };
    window.addEventListener("keydown", onShortcut);
    window.addEventListener(SIDEBAR_PANEL_EVENT, onPanelRequest);
    return () => {
      window.removeEventListener("keydown", onShortcut);
      window.removeEventListener(SIDEBAR_PANEL_EVENT, onPanelRequest);
    };
  }, []);

  const toggleFavorite = (href: string) => {
    const next = favorites.includes(href) ? favorites.filter((item) => item !== href) : [href, ...favorites];
    setFavorites(saveHomeLinks(accountKey, "favorites", next));
  };
  const openPanel = (nextPanel: Exclude<SidebarPanel, null>) => {
    if (nextPanel === "search") setQuery("");
    setPanel(nextPanel);
  };
  const closePanel = () => {
    setPanel(null);
    setQuery("");
  };
  const followPanelLink = () => {
    closePanel();
    setMobileOpen(false);
  };

  return (
    <LazyMotion features={domAnimation} strict>
      <MotionConfig reducedMotion="user">
        <div className="portal-shell">
          <AnimatePresence>
            {mobileOpen && <m.button aria-label="Закрыть меню" className="portal-backdrop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setMobileOpen(false)} />}
          </AnimatePresence>
          <m.aside
            aria-hidden={isMobile && !mobileOpen}
            inert={isMobile && !mobileOpen}
            aria-label="Навигационное меню"
            aria-modal={isMobile && mobileOpen ? true : undefined}
            role={isMobile && mobileOpen ? "dialog" : undefined}
            className="portal-sidebar"
            data-collapsed={isDesktopCollapsed}
            initial={false}
            animate={{ width: sidebarWidth, x: isMobile && !mobileOpen ? -sidebarWidth - 2 : 0, visibility: isMobile && !mobileOpen ? "hidden" : "visible" }}
            transition={{ width: { type: "spring", stiffness: 360, damping: 38 }, x: { type: "spring", stiffness: 360, damping: 38 } }}
          >
            <nav aria-label="Основная навигация" className="portal-nav">
              <div className="portal-nav-scroll">
                <Link className="portal-mark" to={ROUTER.INDEX} aria-label="ДВГМУ — главная" title={isDesktopCollapsed ? "ДВГМУ — главная" : undefined}>
                  <Terminal aria-hidden="true" />
                  {!isDesktopCollapsed && <span>ДВГМУ<small>FESMU</small></span>}
                </Link>
                <button className="portal-nav-row portal-search-button" type="button" onClick={() => openPanel("search")} aria-label={isDesktopCollapsed ? "Найти раздел" : undefined} title={isDesktopCollapsed ? "Найти раздел" : undefined}>
                  <Search aria-hidden="true" /><span>Найти раздел</span>{!isDesktopCollapsed && <kbd>⌘ K</kbd>}
                </button>
                {!isDesktopCollapsed && <div className="portal-heading-row"><h2>Избранное</h2><button className="portal-text-button" type="button" onClick={() => openPanel("favorites")}>{favoriteSections.length ? "Ещё" : "Настроить"}</button></div>}
                {favoriteSections.slice(0, isDesktopCollapsed ? 4 : 4).map((section) => (
                  <FavoriteRow key={section.href} section={section} collapsed={isDesktopCollapsed} onToggle={() => toggleFavorite(section.href)} onNavigate={() => setMobileOpen(false)} />
                ))}
                {!isDesktopCollapsed && <h2 className="portal-section-title">Разделы</h2>}
                <div className="portal-section-groups">
                  {groups.map((group) => <SectionGroup key={group.label} group={group} collapsed={isDesktopCollapsed} expanded={expandedGroups.includes(group.label)} onToggle={() => setExpandedGroups((current) => {
                    if (current.includes(group.label)) {
                      manuallyCollapsedGroups.current.add(group.label);
                      return current.filter((item) => item !== group.label);
                    }
                    manuallyCollapsedGroups.current.delete(group.label);
                    return [...current, group.label];
                  })} onNavigate={() => setMobileOpen(false)} />)}
                </div>
              </div>
              <footer className="portal-sidebar-footer">
                <button className="portal-nav-row portal-directory-button" type="button" onClick={() => openPanel("directory")} aria-label={isDesktopCollapsed ? "Все разделы" : undefined} title={isDesktopCollapsed ? "Все разделы" : undefined}>
                  <LayoutGrid aria-hidden="true" /><span>Все разделы</span><ArrowRight aria-hidden="true" />
                </button>
                <button className="portal-account-button" type="button" onClick={() => openPanel("account")} aria-label={isDesktopCollapsed ? "Профиль" : undefined} title={isDesktopCollapsed ? "Профиль" : undefined}>
                  <b aria-hidden="true">{userInitials(user?.firstName, user?.lastName)}</b>
                  {!isDesktopCollapsed && <span><strong>{user ? [user.firstName, user.lastName].filter(Boolean).join(" ") : status === "loading" ? "Загрузка профиля…" : "Профиль"}</strong><small>{user?.roles.map(userRoleLabel).join(" · ") || "Открыть профиль"}</small></span>}
                  {!isDesktopCollapsed && <ChevronRight aria-hidden="true" />}
                </button>
              </footer>
            </nav>
            {isMobile && <button className="portal-mobile-close" aria-label="Закрыть меню" type="button" onClick={() => setMobileOpen(false)}><X aria-hidden="true" /></button>}
          </m.aside>
          <div className="portal-main-column">
            <ApplicationHeader
              collapsed={isDesktopCollapsed}
              isMobile={isMobile}
              onToggleSidebar={() => isMobile ? setMobileOpen(true) : setCollapsed((value) => !value)}
              onOpenPanel={openPanel}
            />
            <div className="portal-main-content">{children}</div>
          </div>
          <SidebarPanelDialog panel={panel} onClose={closePanel} onNavigate={followPanelLink} onOpenPanel={openPanel} query={query} setQuery={setQuery} sections={availableSections} filteredSections={filteredSections} favoriteSections={favoriteSections} favorites={favorites} onToggleFavorite={toggleFavorite} logout={() => void logout()} userName={user ? [user.firstName, user.lastName].filter(Boolean).join(" ") : "Профиль"} />
        </div>
      </MotionConfig>
    </LazyMotion>
  );
}

function SectionGroup({
  group,
  collapsed,
  expanded,
  onToggle,
  onNavigate,
}: {
  group: { label: string; items: HomeSection[] };
  collapsed: boolean;
  expanded: boolean;
  onToggle: () => void;
  onNavigate: () => void;
}) {
  const location = useLocation();
  if (group.items.length === 1) return <SectionLink section={group.items[0]} collapsed={collapsed} onNavigate={onNavigate} />;
  const Icon = group.items[0].icon;
  return <div className="portal-group">
    <button className="portal-nav-row" type="button" aria-label={collapsed ? group.label : undefined} aria-expanded={expanded} title={collapsed ? group.label : undefined} onClick={onToggle}>
      <Icon aria-hidden="true" /><span>{group.label}</span><ChevronRight aria-hidden="true" className={expanded ? "is-expanded" : ""} />
    </button>
    {expanded && <div className="portal-group-children">{group.items.map((section) => <SectionLink key={section.href} section={section} collapsed={collapsed} onNavigate={onNavigate} />)}</div>}
    {group.items.some(({ href }) => href === location.pathname) && collapsed && <span className="portal-active-marker" />}
  </div>;
}

function SectionLink({ section, collapsed, onNavigate }: { section: HomeSection; collapsed: boolean; onNavigate: () => void }) {
  const Icon = section.icon;
  return <NavLink className="portal-nav-row" to={section.href} end aria-label={collapsed ? section.title : undefined} title={collapsed ? section.title : undefined} onClick={onNavigate}>
    <Icon aria-hidden="true" /><span>{section.title}</span>
  </NavLink>;
}

function FavoriteRow({ section, collapsed, onToggle, onNavigate }: { section: HomeSection; collapsed: boolean; onToggle: () => void; onNavigate: () => void }) {
  const Icon = section.icon;
  return <div className="portal-favorite-row">
    <NavLink className="portal-nav-row" to={section.href} end onClick={onNavigate} aria-label={collapsed ? section.title : undefined} title={collapsed ? section.title : undefined}>
      <Icon aria-hidden="true" /><span>{section.title}</span>
    </NavLink>
    {!collapsed && <button type="button" className="portal-icon-button portal-favorite-toggle" aria-label={`Убрать из избранного: ${section.title}`} onClick={onToggle}><Star aria-hidden="true" fill="currentColor" /></button>}
  </div>;
}

export function ApplicationHeader({ collapsed = false, isMobile = false, onToggleSidebar, onOpenPanel }: { collapsed?: boolean; isMobile?: boolean; onToggleSidebar?: () => void; onOpenPanel?: (panel: Exclude<SidebarPanel, null>) => void } = {}) {
  const { user } = useUserProvider();
  return <header className="portal-header">
    {onToggleSidebar && <button className="portal-icon-button portal-sidebar-toggle" type="button" aria-label={isMobile ? "Открыть меню" : collapsed ? "Развернуть меню" : "Свернуть меню"} onClick={onToggleSidebar}>
      {isMobile ? <Menu aria-hidden="true" /> : collapsed ? <PanelLeftOpen aria-hidden="true" /> : <PanelLeftClose aria-hidden="true" />}
    </button>}
    {user?.roles.length ? <div className="portal-role-pill">{user.roles.map(userRoleLabel).join(" · ")}</div> : <span className="portal-header-spacer" />}
    <div className="portal-header-actions">
      {onOpenPanel && <>
        <button className="portal-icon-button" type="button" aria-label="Все разделы" onClick={() => onOpenPanel("directory")}><Grid2X2 aria-hidden="true" /></button>
        <button className="portal-icon-button" type="button" aria-label="Найти раздел" onClick={() => onOpenPanel?.("search")}><Search aria-hidden="true" /></button>
        <NotificationBell />
      </>}
      <TestingLanguageControl compact />
      <ThemeMenu />
    </div>
  </header>;
}

function SidebarPanelDialog({
  panel,
  onClose,
  onNavigate,
  onOpenPanel,
  query,
  setQuery,
  sections,
  filteredSections,
  favoriteSections,
  favorites,
  onToggleFavorite,
  logout,
  userName,
}: {
  panel: SidebarPanel;
  onClose: () => void;
  onNavigate: () => void;
  onOpenPanel: (panel: Exclude<SidebarPanel, null>) => void;
  query: string;
  setQuery: (query: string) => void;
  sections: HomeSection[];
  filteredSections: HomeSection[];
  favoriteSections: HomeSection[];
  favorites: string[];
  onToggleFavorite: (href: string) => void;
  logout: () => void;
  userName: string;
}) {
  const title = panel === "search" ? "Найти раздел" : panel === "directory" ? "Все разделы" : panel === "favorites" ? "Избранное" : panel === "account" ? "Профиль" : "";
  const shownSections = panel === "favorites" ? favoriteSections : panel === "search" ? filteredSections : sections;
  const grouped = [...new Set(shownSections.map(({ group }) => group))].map((label) => ({ label, items: shownSections.filter((item) => item.group === label) }));
  return <CommonModal open={panel !== null} onOpenChange={(open) => { if (!open) onClose(); }} title={title} description={panel === "account" ? undefined : "Портал ДВГМУ"} width={panel === "account" ? 420 : 672} className="portal-dialog">
    {panel === "search" && <label className="portal-dialog-search"><Search aria-hidden="true" /><input autoFocus type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Найти сервис или действие" aria-label="Найти сервис или действие" /><kbd>⌘ K</kbd></label>}
    {panel === "account" ? <div className="portal-account-panel">
      <div className="portal-account-identity"><span aria-hidden="true"><UsersRound /></span><div><small>Вы вошли как</small><strong>{userName}</strong></div></div>
      <div className="portal-account-actions">
        <Link to={ROUTER.PROFILE} className="portal-account-action" onClick={onNavigate}><UsersRound aria-hidden="true" /><span>Открыть профиль</span><ArrowRight aria-hidden="true" /></Link>
        <button type="button" className="portal-account-action portal-account-action-logout" onClick={() => { onNavigate(); logout(); }}><LogOut aria-hidden="true" /><span>Выйти из аккаунта</span></button>
      </div>
    </div> : <div className="portal-dialog-list">
      {panel === "favorites" && <button type="button" className="portal-dialog-link" onClick={() => onOpenPanel("directory")}>Добавить разделы в избранное<ArrowRight aria-hidden="true" /></button>}
      {grouped.map((group) => <section key={group.label} className="portal-dialog-group"><h3>{group.label}</h3>{group.items.map((section) => <DialogSection key={section.href} section={section} favorite={favorites.includes(section.href)} showFavorite={panel !== "favorites"} onToggleFavorite={() => onToggleFavorite(section.href)} onNavigate={onNavigate} />)}</section>)}
      {!shownSections.length && <p className="portal-dialog-empty">{panel === "favorites" ? "Избранных разделов пока нет." : query ? "Разделы не найдены." : "Нет доступных разделов."}</p>}
    </div>}
  </CommonModal>;
}

function DialogSection({ section, favorite, showFavorite, onToggleFavorite, onNavigate }: { section: HomeSection; favorite: boolean; showFavorite: boolean; onToggleFavorite: () => void; onNavigate: () => void }) {
  const Icon = section.icon;
  return <div className="portal-dialog-section">
    <Link className="portal-dialog-link" to={section.href} onClick={onNavigate}><Icon aria-hidden="true" /><span><strong>{section.title}</strong><small>{section.description}</small></span><ArrowRight aria-hidden="true" /></Link>
    {showFavorite && <button type="button" className="portal-icon-button" aria-label={`${favorite ? "Убрать из" : "Добавить в"} избранное: ${section.title}`} aria-pressed={favorite} onClick={onToggleFavorite}><Star aria-hidden="true" fill={favorite ? "currentColor" : "none"} /></button>}
  </div>;
}

function userInitials(firstName?: string, lastName?: string) {
  return `${firstName?.[0] ?? ""}${lastName?.[0] ?? ""}`.toLocaleUpperCase("ru") || "ДВ";
}
