import { createContext, useContext, useEffect, useState, useSyncExternalStore } from "react";
import { matchPath, useLocation } from "react-router-dom";
import {
  BookOpen,
  CalendarDays,
  ClipboardList,
  GraduationCap,
  MapPin,
  ReceiptText,
  Users,
} from "lucide-react";
import { UserRole } from "@fesmu/contract/fesmu/enum/v1/user.enum_pb";
import { useUserProvider } from "@/features/provider/user.provider";
import { usePayrollAccess } from "@/features/salaria/payroll-access";
import { useTaskAccess } from "@/features/tasks/task-access";
import { payrollServer, payslipsDemo, ROUTE } from "@/shared/config/path";
import { visibleGroups } from "./sidebar/nav";

export const roleNames: Record<UserRole, string> = {
  [UserRole.ADMIN]: "Администратор",
  [UserRole.STAFF]: "Сотрудник",
  [UserRole.TEACHER]: "Преподаватель",
  [UserRole.STUDENT]: "Студент",
  [UserRole.UNSPECIFIED]: "Не назначена",
};

export type Section = ReturnType<typeof visibleGroups>[number]["items"][number];
export type Panel = "search" | "directory" | "favorites" | "account";

const categories = [
  { label: "Расписание", icon: CalendarDays, groups: ["Учёба"] },
  {
    label: "Карта и помещения",
    icon: MapPin,
    groups: ["Инфраструктура"],
    urls: [ROUTE.USER.INVENTORY, ROUTE.DORMITORY],
  },
  {
    label: "Учебные материалы и тесты",
    icon: BookOpen,
    groups: ["Тесты", "Библиотека"],
    urls: [ROUTE.EXAM_TEST, ROUTE.CLINIC_CONTENT],
  },
  {
    label: "Студенты и справки",
    icon: GraduationCap,
    groups: ["Студенту", "Деканат"],
    urls: [ROUTE.USER.STUDENTS, ROUTE.ADMIN.CERTIFICATES, ROUTE.ADMIN.DEBTORS, ROUTE.GRADES],
  },
  { label: "Сотрудники и доступ", icon: Users, groups: ["Администрирование", "Навигация"] },
  {
    label: "Заявки и опросы",
    icon: ClipboardList,
    groups: ["Сервис заявок", "Аналитика"],
    urls: [ROUTE.USER.TICKETS],
  },
  {
    label: "Закупки и зарплата",
    icon: ReceiptText,
    groups: ["Закупки", "Зарплата", "Сотруднику", "Демо"],
  },
] as const;

// Reorganize the already authorized links. A new module without a category stays accessible.
export function sectionGroups(allowed: ReturnType<typeof visibleGroups>) {
  const groups = categories.map(({ label, icon }) => ({ label, icon, items: [] as Section[] }));
  const other = { label: "Другие разделы", icon: BookOpen, items: [] as Section[] };
  // Two independent services share the title «Заявки» in the original menu.
  const urls = new Set(allowed.flatMap((group) => group.items.map((item) => item.url)));
  const bothServices = urls.has(ROUTE.USER.TICKETS) && urls.has(ROUTE.TASKS);
  for (const { label, items } of allowed) {
    for (const item of items) {
      const byUrl = categories.findIndex(
        (entry) => "urls" in entry && entry.urls.some((url) => url === item.url),
      );
      const byLabel = categories.findIndex((entry) =>
        entry.groups.some((group) => group === label),
      );
      const group = groups[byUrl >= 0 ? byUrl : byLabel] ?? other;
      if (bothServices && item.url === ROUTE.USER.TICKETS) {
        group.items.push({ ...item, title: item.title + " по общежитиям и учебным корпусам" });
      } else if (bothServices && item.url === ROUTE.TASKS) {
        group.items.push({ ...item, title: item.title + " · Каталог услуг" });
      } else {
        group.items.push(item);
      }
    }
  }
  return [...groups, other].filter((group) => group.items.length);
}

function defaults(role: UserRole, items: Section[]) {
  const preferred =
    role === UserRole.ADMIN
      ? [
          ROUTE.USER.USERS,
          ROUTE.SCHEDULA_PLANNER,
          ROUTE.WORK_QUEUES,
          ROUTE.ADMIN.CERTIFICATES,
          ROUTE.USER.STUDENTS,
          ROUTE.FACILITIES,
        ]
      : role === UserRole.STUDENT
        ? [
            ROUTE.SCHEDULA,
            ROUTE.EXAM_TEST,
            ROUTE.MY.CERTIFICATE,
            ROUTE.EXAM_TESTS.MY_RESULTS,
            ROUTE.LIBRARY.MANUALS,
            ROUTE.LIBRARY.CATALOG,
          ]
        : [
            ROUTE.SCHEDULA,
            ROUTE.ASSIGNED_TASKS,
            ROUTE.MY_TASKS,
            ROUTE.STUDY.SCHEDULE_HALL,
            ROUTE.LIBRARY.MANUALS,
            ROUTE.FACILITIES,
          ];
  return [...new Set([...preferred, ...items.map((item) => item.url)])]
    .filter((url) => items.some((item) => item.url === url))
    .slice(0, 6);
}

// Keep preferences usable for the session even when the browser blocks storage.
const fallback = new Map<string, string>();
const navigationEvent = "fesmu-navigation";

function snapshot(key: string) {
  if (fallback.has(key)) return fallback.get(key) ?? null;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function readList(raw: string | null) {
  if (!raw) return;
  try {
    const value: unknown = JSON.parse(raw);
    if (Array.isArray(value) && value.every((item) => typeof item === "string")) {
      return [...new Set<string>(value)];
    }
  } catch {
    /* Ignore obsolete preferences. */
  }
}

function subscribe(notify: () => void) {
  window.addEventListener("storage", notify);
  window.addEventListener(navigationEvent, notify);
  return () => {
    window.removeEventListener("storage", notify);
    window.removeEventListener(navigationEvent, notify);
  };
}

function useStoredList(key: string) {
  return readList(
    useSyncExternalStore(
      subscribe,
      () => snapshot(key),
      () => null,
    ),
  );
}

function save(key: string, value: string[]) {
  const serialized = JSON.stringify(value);
  if (serialized === snapshot(key)) return;
  try {
    localStorage.setItem(key, serialized);
    fallback.delete(key);
  } catch {
    fallback.set(key, serialized);
  }
  window.dispatchEvent(new Event(navigationEvent));
}

export function recentSections(previous: string[], url: string) {
  return [...new Set([url, ...previous])].slice(0, 5);
}

export function useNavigationModel() {
  const { pathname, search } = useLocation();
  const { user, hasRole, hasPermission } = useUserProvider();
  const payroll = usePayrollAccess();
  const tasks = useTaskAccess();
  const roles: UserRole[] = [
    ...new Set(user?.roles.filter((role) => role !== UserRole.UNSPECIFIED)),
  ];
  const account = "fesmu:portal:" + (user?.uuid || user?.mdmId || "guest");
  const chosen = Number(useStoredList(account)?.[0]);
  const role = roles.find((value) => value === chosen) ?? roles[0] ?? UserRole.UNSPECIFIED;
  const key = account + ":" + role;
  const [panel, setPanel] = useState<Panel>();
  const groups = sectionGroups(
    visibleGroups(hasRole, hasPermission, user?.roles, payroll, tasks?.rights),
  );
  const items = groups.flatMap((group) => group.items);
  const links = new Map(items.map((item) => [item.url, item]));
  const queue = payrollServer?.questionQueue;
  const path = pathname.replace(/\/+$/, "");
  const route =
    queue && path === payslipsDemo?.path && new URLSearchParams(search).get("view") === queue.view
      ? queue.path
      : matchPath(ROUTE.TEST_SESSION_ANALYSIS, path)
        ? ROUTE.TESTING
        : path;
  const active = items
    .filter((item) => route === item.url || (!item.end && route.startsWith(item.url + "/")))
    .sort((a, b) => b.url.length - a.url.length)[0]?.url;
  const historyKey = key + ":recent";
  const favoritesKey = key + ":favorites";
  const resolve = (urls: string[]) => urls.flatMap((url) => links.get(url) ?? []);
  const favorites = useStoredList(favoritesKey) ?? defaults(role, items);
  const recent = useStoredList(historyKey) ?? [];

  useEffect(() => {
    if (!active) return;
    const updated = recentSections(readList(snapshot(historyKey)) ?? [], active);
    save(historyKey, updated);
  }, [active, historyKey]);

  function toggleFavorite(url: string) {
    const next = favorites.includes(url)
      ? favorites.filter((item) => item !== url)
      : [...favorites, url];
    save(favoritesKey, next);
  }

  return {
    roles,
    role,
    groups,
    active,
    panel,
    setPanel,
    toggleFavorite,
    favorites: resolve(favorites),
    recent: resolve(recent),
    chooseRole(value: UserRole) {
      if (!roles.includes(value)) return;
      save(account, [String(value)]);
    },
  };
}

export const NavigationContext = createContext<ReturnType<typeof useNavigationModel> | null>(null);
export function useNavigation() {
  const model = useContext(NavigationContext);
  if (!model) throw new Error("Навигация доступна только в личном кабинете");
  return model;
}
