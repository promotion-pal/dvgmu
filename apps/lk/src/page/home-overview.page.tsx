import { useEffect, useMemo, useState } from "react";
import { ArrowRight, BarChart3, BookOpen, Building2, ClipboardCheck, FileText, GraduationCap, ListChecks, PackageCheck, Search, ShoppingCart, SlidersHorizontal, UsersRound, type LucideIcon } from "lucide-react";
import { Link } from "react-router";
import { UserRole } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { ROUTER } from "@/shared/config/path";
import { appConfig } from "@/shared/config/app";
import { campusTime } from "@/shared/lib/campus-time";
import { HOME_LINKS_CHANGE_EVENT, readHomeLinks, requestSidebarPanel } from "@/shared/lib/home-navigation";
import { hasServiceAccess, SERVICE_ACCESS, useUserProvider } from "@/widgets/session";
import { userRoleLabel } from "@/widgets/users/users.utils";
import "./home-overview.css";

type HomeSection = {
  title: string;
  description: string;
  href: string;
  icon: LucideIcon;
  color: string;
};

const generalModules: HomeSection[] = [
  { title: "Закупки", description: "Мои закупки", href: ROUTER.PURCHASE, icon: ShoppingCart, color: "#15803d" },
  { title: "Руководство", description: "Инструкции и материалы портала", href: ROUTER.DOCUMENTS, icon: FileText, color: "#2563eb" },
  { title: "Мои справки", description: "Заказать справку в деканате", href: ROUTER.MY_DOCUMENT_REQUESTS, icon: FileText, color: "#7c3aed" },
  { title: "Аналитика", description: "Опросы и отзывы подразделений", href: ROUTER.ANALYTICS, icon: BarChart3, color: "#b45309" },
];

function Welcome({ onSearch }: { onSearch: () => void }) {
  const { user } = useUserProvider();
  const [{ greeting, night, date, nextChange }, setTime] = useState(campusTime);
  const name = user?.firstName.trim();
  const role = user?.roles.map(userRoleLabel).filter(Boolean).join(" · ") || "Пользователь";

  useEffect(() => {
    const refresh = () => setTime(campusTime());
    const resume = () => {
      if (!document.hidden) refresh();
    };
    const timer = window.setTimeout(refresh, Math.max(0, nextChange - Date.now()));
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("pageshow", resume);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("pageshow", resume);
    };
  }, [nextChange]);

  return (
    <section className="home-welcome" data-night={night}>
      <h1>{greeting}{name ? `, ${name}` : ""}!</h1>
      <p><span>{date[0].toUpperCase() + date.slice(1)}&nbsp;·</span> {role}</p>
      <div className="home-campus-window">
        <button type="button" onClick={onSearch}>
          <Search aria-hidden="true" />
          <span>Найти сервис или действие</span>
          <kbd>⌘ K</kbd>
        </button>
      </div>
    </section>
  );
}

function SectionLink({ section, recent = false }: { section: HomeSection; recent?: boolean }) {
  const Icon = section.icon;
  return (
    <Link className={recent ? "home-recent-link" : "home-saved-link"} to={section.href}>
      <Icon aria-hidden="true" />
      <span>{section.title}</span>
      {recent && <ArrowRight aria-hidden="true" />}
    </Link>
  );
}

export default function HomeOverviewPage() {
  const { user, userId } = useUserProvider();
  const [favorites, setFavorites] = useState<string[]>([]);
  const [recent, setRecent] = useState<string[]>([]);
  const isStudent = user?.roles.includes(UserRole.STUDENT) === true && !user.roles.includes(UserRole.ADMIN);
  const canUseCurrentTesting = hasServiceAccess(user, SERVICE_ACCESS.testingCurrent);
  const canUseExamTesting = hasServiceAccess(user, SERVICE_ACCESS.testingExam);
  const canUseSchedule = hasServiceAccess(user, SERVICE_ACCESS.schedule);
  const canUseTasks = hasServiceAccess(user, SERVICE_ACCESS.tasks);
  const canViewFacilities = hasServiceAccess(user, SERVICE_ACCESS.facilities);
  const canViewInventory = hasServiceAccess(user, SERVICE_ACCESS.inventory);
  const canViewDormitory = hasServiceAccess(user, SERVICE_ACCESS.dormitory);
  const canViewDean = hasServiceAccess(user, SERVICE_ACCESS.dean);
  const accountKey = userId?.toString() ?? "guest";

  useEffect(() => {
    const refresh = () => {
      setFavorites(readHomeLinks(accountKey, "favorites"));
      setRecent(readHomeLinks(accountKey, "recent"));
    };
    refresh();
    window.addEventListener("storage", refresh);
    window.addEventListener(HOME_LINKS_CHANGE_EVENT, refresh);
    return () => {
      window.removeEventListener("storage", refresh);
      window.removeEventListener(HOME_LINKS_CHANGE_EVENT, refresh);
    };
  }, [accountKey]);

  const sections = useMemo(() => {
    const result: HomeSection[] = isStudent
      ? generalModules.filter(({ href }) => href === ROUTER.DOCUMENTS || href === ROUTER.MY_DOCUMENT_REQUESTS)
      : generalModules.filter(({ href }) => href !== ROUTER.PURCHASE || hasServiceAccess(user, SERVICE_ACCESS.purchase));

    if (canUseSchedule) {
      result.push({ title: "Расписание", description: "Расписание занятий и личный календарь", href: ROUTER.SCHEDULA, icon: BookOpen, color: "#1d4ed8" });
    }
    if (canUseTasks) {
      result.push({ title: "Сервис заявок", description: "Каталог услуг и ваши обращения", href: ROUTER.TASKS, icon: ListChecks, color: "#0369a1" });
    }
    if (canViewFacilities) {
      result.push({ title: "Кабинеты", description: "Справочник помещений и корпусов", href: ROUTER.FACILITIES, icon: Building2, color: "#2563eb" });
      result.push({ title: "Инфраструктура", description: "Карта помещений и макет корпуса", href: ROUTER.FACILITIES_MAP, icon: Building2, color: "#1d4ed8" });
    }
    if (canViewInventory) {
      result.push({ title: "Инвентаризация", description: "Учёт объектов по помещениям", href: ROUTER.INVENTORY, icon: PackageCheck, color: "#7c3aed" });
    }
    if (canUseCurrentTesting) {
      result.push({ title: "Текущий контроль", description: "Самостоятельное тестирование и контроль знаний", href: isStudent ? `${ROUTER.EXAM_ACCESS}?category=current` : `${ROUTER.TESTING}?category=current`, icon: ClipboardCheck, color: "#2563eb" });
    }
    if (canUseExamTesting && !isStudent) {
      result.push({ title: "Экзаменационные тесты", description: "Подготовка и прохождение экзаменационных тестов", href: ROUTER.EXAM_TEST, icon: GraduationCap, color: "#7c3aed" });
      result.push({ title: "ГИА", description: "Государственная итоговая аттестация", href: `${ROUTER.TESTING}?category=gia`, icon: ClipboardCheck, color: "#c026d3" });
    }
    if (canViewDormitory) {
      result.push({ title: "Дежурство", description: "График и запись на дежурство", href: ROUTER.DORMITORY, icon: Building2, color: "#15803d" });
    }
    if (canViewDean) {
      result.push({ title: "Справки деканата", description: "Заказ и получение справок", href: ROUTER.DEAN_CERTIFICATES, icon: FileText, color: "#15803d" });
      result.push({ title: "Студенты", description: "Список и сведения о студентах", href: ROUTER.DEAN_STUDENTS, icon: UsersRound, color: "#2563eb" });
      result.push({ title: "Ведомость", description: "Успеваемость, посещаемость и причины пропусков", href: ROUTER.DEAN_EDUCATION, icon: ClipboardCheck, color: "#7c3aed" });
    }
    if (hasServiceAccess(user, SERVICE_ACCESS.users)) {
      result.push({ title: "Пользователи", description: "Профили и роли", href: ROUTER.USERS, icon: UsersRound, color: "#475569" });
    }
    return result;
  }, [canUseCurrentTesting, canUseExamTesting, canUseSchedule, canUseTasks, canViewDean, canViewDormitory, canViewFacilities, canViewInventory, isStudent, user]);

  const sectionsByHref = new Map(sections.map((section) => [section.href, section]));
  const favoriteSections = favorites.flatMap((href) => {
    const section = sectionsByHref.get(href);
    return section ? [section] : [];
  });
  const recentSections = recent.flatMap((href) => {
    const section = sectionsByHref.get(href);
    return section ? [section] : [];
  });
  const infrastructureSections = sections.filter(({ href }) => href === ROUTER.FACILITIES_MAP || href === ROUTER.FACILITIES || href === ROUTER.INVENTORY);
  const currentTestingHref = isStudent ? `${ROUTER.EXAM_ACCESS}?category=current` : `${ROUTER.TESTING}?category=current`;
  const preferredQuickLinks = isStudent
    ? [ROUTER.SCHEDULA, ROUTER.MY_DOCUMENT_REQUESTS, currentTestingHref, ROUTER.DOCUMENTS]
    : user?.roles.includes(UserRole.ADMIN)
      ? [ROUTER.SCHEDULA, ROUTER.USERS, ROUTER.ANALYTICS, ROUTER.DORMITORY, ROUTER.PURCHASE]
      : [ROUTER.SCHEDULA, ROUTER.DORMITORY, ROUTER.ANALYTICS, ROUTER.PURCHASE, ROUTER.TESTING];
  const quickLinks = [...new Set([...preferredQuickLinks, ...sections.map(({ href }) => href)])]
    .flatMap((href) => {
      const section = sectionsByHref.get(href);
      return section ? [section] : [];
    })
    .slice(0, 4);

  return (
    <main className="home-overview">
      <Welcome onSearch={() => requestSidebarPanel("search")} />

      {quickLinks.length > 0 && (
        <nav aria-label="Быстрые действия" className="home-quick-links">
          {quickLinks.map((section) => {
            const Icon = section.icon;
            return <Link key={section.href} to={section.href}><Icon aria-hidden="true" />{section.title}</Link>;
          })}
        </nav>
      )}

      <div className="home-overview-columns">
        <section aria-labelledby="home-favorites-heading">
          <div className="home-section-heading">
            <h2 id="home-favorites-heading">Избранное</h2>
            <button className="home-portal-link" type="button" onClick={() => requestSidebarPanel("favorites")}>
              <SlidersHorizontal aria-hidden="true" />Настроить
            </button>
          </div>
          {favoriteSections.length ? (
            <div className="home-saved-links">
              {favoriteSections.map((section) => <SectionLink key={section.href} section={section} />)}
            </div>
          ) : <p className="home-empty">Выберите нужные разделы в настройках избранного.</p>}
          <div className="home-all-sections">
            <button className="home-portal-link" type="button" onClick={() => requestSidebarPanel("directory")}>
              Все разделы<ArrowRight aria-hidden="true" />
            </button>
          </div>
        </section>
        {infrastructureSections.length > 0 && (
          <section aria-labelledby="home-infrastructure-heading">
            <div className="home-section-heading">
              <h2 id="home-infrastructure-heading">Инфраструктура</h2>
            </div>
            <div className="home-saved-links">
              {infrastructureSections.map((section) => <SectionLink key={section.href} section={section} />)}
            </div>
          </section>
        )}
      </div>

      <section className="home-recent-section" aria-labelledby="home-recent-heading">
        <div className="home-section-heading">
          <h2 id="home-recent-heading">Недавние разделы</h2>
          <button className="home-portal-link" type="button" onClick={() => requestSidebarPanel("directory")}>
            Все разделы<ArrowRight aria-hidden="true" />
          </button>
        </div>
        {recentSections.length ? (
          <div className="home-recent-links">
            {recentSections.map((section) => <SectionLink key={section.href} section={section} recent />)}
          </div>
        ) : <p className="home-empty">Здесь появятся разделы, которые вы открывали.</p>}
      </section>

      {user && (
        <section aria-label="Профиль" className="home-profile-link">
          <span><strong>Вы вошли как</strong>{[user.lastName, user.firstName, user.patronymic].filter(Boolean).join(" ") || "Профиль не заполнен"}</span>
          <Link to={ROUTER.PROFILE}>Профиль<ArrowRight aria-hidden="true" /></Link>
        </section>
      )}

      <footer className="home-footer">
        <Link className="home-footer-brand" to={ROUTER.INDEX} aria-label="На главную">
          <strong>{appConfig.fullName}</strong>
          <span>{appConfig.year}</span>
          <span className="home-footer-version">{appConfig.version}</span>
        </Link>
        <nav aria-label="Документация" className="home-footer-links">
          <Link to={ROUTER.DOCUMENTS}><BookOpen aria-hidden="true" />Перейти к документации</Link>
        </nav>
      </footer>
    </main>
  );
}
