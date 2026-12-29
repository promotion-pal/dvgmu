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
import { usePortalPreferences } from "./portal-preferences";
import { userPermissionsUrl, visibleGroups } from "./sidebar/nav";

export const roleNames: Record<UserRole, string> = {
  [UserRole.ADMIN]: "Администратор",
  [UserRole.STAFF]: "Сотрудник",
  [UserRole.TEACHER]: "Преподаватель",
  [UserRole.STUDENT]: "Студент",
  [UserRole.UNSPECIFIED]: "Не назначена",
};

export type Section = ReturnType<typeof visibleGroups>[number]["items"][number] & {
  source: string;
  action?: string;
};
export type Panel = "search" | "directory" | "favorites" | "account";

function sectionUrl(url: string, items: { url: string }[]) {
  if (url === ROUTE.MY.CERTIFICATE && items.some(item => item.url === ROUTE.MY_TASKS)) return ROUTE.MY_TASKS;
  if (url === ROUTE.TASKS) return ROUTE.MY_TASKS;
  if (url.startsWith(ROUTE.TASKS + "/") && !url.startsWith(ROUTE.MY_TASKS)) return ROUTE.TASK_WORK;
  if (url !== ROUTE.FACILITIES && url !== ROUTE.USER.INFRASTRUCTURE) return url;
  return items.find(item => item.url === ROUTE.USER.INFRASTRUCTURE || item.url === ROUTE.FACILITIES)?.url ?? url;
}

const categories = {
  schedule: { label: "Расписание", icon: CalendarDays, groups: ["Учёба"] },
  rooms: {
    label: "Карта и помещения",
    icon: MapPin,
    groups: ["Инфраструктура"],
    urls: [ROUTE.USER.INVENTORY, ROUTE.DORMITORY],
  },
  study: {
    label: "Учебные материалы и тесты",
    icon: BookOpen,
    groups: ["Тесты", "Библиотека"],
    urls: [ROUTE.EXAM_TEST, ROUTE.CLINIC_CONTENT],
  },
  students: {
    label: "Студенты и справки",
    icon: GraduationCap,
    groups: ["Студенту", "Деканат"],
    urls: [ROUTE.USER.STUDENTS, ROUTE.ADMIN.CERTIFICATES, ROUTE.ADMIN.DEBTORS, ROUTE.GRADES],
  },
  people: { label: "Сотрудники и доступ", icon: Users, groups: ["Администрирование", "Навигация"] },
  requests: {
    label: "Заявки и опросы",
    icon: ClipboardList,
    groups: ["Сервис заявок", "Аналитика"],
    urls: [ROUTE.USER.TICKETS],
  },
  payroll: {
    label: "Закупки и зарплата",
    icon: ReceiptText,
    groups: ["Закупки", "Зарплата", "Сотруднику", "Демо"],
  },
} as const;

const studentLinks: string[] = [
  ROUTE.SCHEDULA,
  ROUTE.EXAM_TEST,
  ROUTE.MY.CERTIFICATE,
  ROUTE.EXAM_TESTS.MY_RESULTS,
  ROUTE.LIBRARY.CATALOG,
  ROUTE.MY_TASKS,
];

function orderedCategories(role: UserRole) {
  const { schedule, rooms, study, students, people, requests, payroll } = categories;
  switch (role) {
    case UserRole.ADMIN:
      return [people, students, schedule, rooms, requests, study, payroll];
    case UserRole.STAFF:
      return [requests, schedule, rooms, study, payroll, people, students];
    case UserRole.TEACHER:
      return [schedule, study, requests, rooms, payroll, students, people];
    default:
      return Object.values(categories);
  }
}

// Reorganize the already authorized links. A new module without a category stays accessible.
export function sectionGroups(allowed: ReturnType<typeof visibleGroups>, role: UserRole) {
  const order = orderedCategories(role);
  const groups = order.map(({ label, icon }) => ({ label, icon, items: [] as Section[] }));
  const other = { label: "Другие разделы", icon: BookOpen, items: [] as Section[] };
  const primary = {
    label: "Основные разделы",
    icon: GraduationCap,
    direct: true,
    items: [] as Section[],
  };
  const labels = new Map(actions[role]);
  // Two independent services share the title «Заявки» in the original menu.
  const urls = new Set(allowed.flatMap((group) => group.items.map((item) => item.url)));
  const bothServices = urls.has(ROUTE.USER.TICKETS) && urls.has(ROUTE.MY_TASKS);
  for (const { label, items } of allowed) {
    for (const item of items) {
      const byUrl = order.findIndex(
        (entry) => "urls" in entry && entry.urls.some((url) => url === item.url),
      );
      const byLabel = order.findIndex((entry) => entry.groups.some((group) => group === label));
      const group = groups[byUrl >= 0 ? byUrl : byLabel] ?? other;
      const section = { ...item, source: label, action: labels.get(item.url === ROUTE.USER.INFRASTRUCTURE ? ROUTE.FACILITIES : item.url) };
      if (bothServices && item.url === ROUTE.USER.TICKETS) {
        section.title += " по общежитиям и учебным корпусам";
      }
      if (role === UserRole.STUDENT && studentLinks.includes(item.url)) {
        primary.items.push(section);
      } else {
        group.items.push(section);
      }
    }
  }
  primary.items.sort((a, b) => studentLinks.indexOf(a.url) - studentLinks.indexOf(b.url));
  return [primary, ...groups, other]
    .filter((group) => group.items.length)
    .map((group) => {
      const source = group.items[0].source;
      if (
        ["Библиотека", "Сервис заявок", "Аналитика", "Закупки", "Тесты"].includes(source) &&
        group.items.every((item) => item.source === source)
      ) {
        return { ...group, label: source };
      }
      return group;
    });
}

const normalize = (text: string) => text.toLocaleLowerCase("ru").replaceAll("ё", "е").trim();

export function searchSections(groups: ReturnType<typeof sectionGroups>, query: string) {
  const term = normalize(query);
  if (!term) return groups;
  const words = term.split(/\s+/);
  const exact = (item: Section) =>
    [item.title, item.action, ...(item.aliases ?? [])].some(label => label && normalize(label) === term);
  return groups
    .map((group) => ({
      ...group,
      items: group.items
        .filter((item) => {
          const text = normalize([item.title, item.source, group.label, item.action, ...(item.aliases ?? [])].join(" "));
          return words.every((word) => text.includes(word));
        })
        .sort((a, b) => Number(exact(b)) - Number(exact(a))),
    }))
    .filter((group) => group.items.length)
    .sort((a, b) => Number(exact(b.items[0])) - Number(exact(a.items[0])));
}

const calendar = [ROUTE.SCHEDULA, "Открыть расписание"] as const;
const hall = [ROUTE.STUDY.SCHEDULE_HALL, "Заказать зал"] as const;
const request = [ROUTE.MY_TASKS, "Мои заявки"] as const;
const planner = [ROUTE.SCHEDULA_PLANNER, "Открыть шахматку"] as const;
const manuals = [ROUTE.LIBRARY.MANUALS, "Открыть методички"] as const;
const catalog = [ROUTE.LIBRARY.CATALOG, "Открыть каталог"] as const;
type Action = readonly [url: string | undefined, title: string];
const actions: Record<UserRole, Action[]> = {
  [UserRole.ADMIN]: [
    [userPermissionsUrl, "Проверить доступ"],
    [ROUTE.USER.STUDENTS, "Найти студента"],
    [ROUTE.ADMIN.CERTIFICATES, "Открыть справки"],
    [ROUTE.USER.EMPLOYEES, "Найти сотрудника"],
    [ROUTE.FACILITIES, "Найти помещение"],
    request,
  ],
  [UserRole.STUDENT]: [
    calendar,
    [ROUTE.MY.CERTIFICATE, "Заказать справку"],
    [ROUTE.EXAM_TEST, "Открыть тесты"],
    request,
    catalog,
  ],
  [UserRole.STAFF]: [
    [ROUTE.TASK_WORK, "Работа с заявками"],
    hall,
    planner,
    request,
    [ROUTE.PURCHASE.V3, "Открыть закупки"],
    [payslipsDemo?.path, "Расчётные листки"],
    calendar,
    manuals,
    catalog,
  ],
  [UserRole.TEACHER]: [calendar, manuals, hall, planner, request, catalog],
  [UserRole.UNSPECIFIED]: [calendar, request, manuals, catalog],
};

export function quickActions(role: UserRole, items: Section[], showCalendar = true, preferred: string[] = []) {
  const available = new Map(items.filter(item => showCalendar || item.url !== ROUTE.SCHEDULA)
    .map(item => [item.url, item]));
  const labels = new Map(actions[role]);
  const selected: Section[] = [];
  for (const url of [...preferred, ...labels.keys()]) {
    if (!url) continue;
    const item = available.get(sectionUrl(url, items));
    if (!item) continue;
    selected.push({ ...item, title: item.action ?? item.title });
    available.delete(item.url);
    if (selected.length === 3) break;
  }
  return selected;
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
  return [...new Set([...preferred.map(url => sectionUrl(url, items)), ...items.map((item) => item.url)])]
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

export function useNavigationHistory() {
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
  const groups = sectionGroups(
    visibleGroups(hasRole, hasPermission, user?.roles, payroll, tasks?.rights),
    role,
  );
  const items = groups.flatMap((group) => group.items);
  const links = new Map(items.map((item) => [item.url, item]));
  const path = pathname.replace(/\/+$/, "");
  const params = new URLSearchParams(search);
  const payslipSection = [payrollServer?.questionQueue, payrollServer?.payslipImport].find(
    (section) => section?.view === params.get("view"),
  );
  const route =
    payslipSection && path === payslipsDemo?.path
      ? payslipSection.path
      : path === ROUTE.USER.USERS && params.get("tab") === "permissions"
        ? userPermissionsUrl
        : matchPath(ROUTE.TEST_SESSION_ANALYSIS, path)
          ? ROUTE.TESTING
          : sectionUrl(path, items);
  const active = items
    .filter((item) => route === item.url || (!item.end && route.startsWith(item.url + "/")))
    .sort((a, b) => b.url.length - a.url.length)[0]?.url;
  const historyKey = key + ":recent";
  useEffect(() => {
    if (!active) return;
    const updated = recentSections(readList(snapshot(historyKey)) ?? [], active);
    save(historyKey, updated);
  }, [active, historyKey]);

  return { account, roles, role, groups, items, links, active, key, historyKey };
}

export function useNavigationModel() {
  const { account, roles, role, groups, items, links, active, key, historyKey } = useNavigationHistory();
  const [panel, setPanel] = useState<Panel>();
  const [query, setQuery] = useState("");
  const actionsKey = key + ":quick-actions";
  const uuid = useUserProvider(state => state.user?.uuid ?? "");
  const resolve = (urls: string[]) => urls.flatMap((url) => links.get(url) ?? []);
  const normalizeLinks = (urls: string[]) => [...new Set(urls.map(url => sectionUrl(url, items)))];
  const normalizeFavorites = (urls?: string[]) => normalizeLinks(urls ?? defaults(role, items));
  const preferences = usePortalPreferences(key, uuid, role, normalizeFavorites);
  const preferredActions = preferences.quickActions ?? [];
  const favorites = preferences.ready || preferences.favorites ? normalizeFavorites(preferences.favorites) : [];
  const recent = normalizeLinks(useStoredList(historyKey) ?? []);

  function toggleFavorite(url: string) {
    preferences.update({ favorites: { [url]: !favorites.includes(url) } });
  }

  return {
    roles,
    role,
    groups,
    items,
    actionsKey,
    preferredActions,
    preferences,
    saveActions: (urls: string[]) => preferences.update({ quickActions: urls }),
    active,
    panel,
    setPanel,
    query,
    setQuery,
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
