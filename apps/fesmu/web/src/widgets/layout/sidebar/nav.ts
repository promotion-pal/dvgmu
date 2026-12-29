import { DORMITORY_PERMISSIONS, TESTING_PERMISSIONS } from "@/shared/config/permissions";
import { workSections } from "@/features/tasks/workspace";
import type { TaskAccess } from "@/features/tasks/task-access";
import type { ComponentType } from "react";
import { UserRole } from "@fesmu/contract/fesmu/enum/v1/user.enum_pb";
import { BookOpenTextIcon, ChartColumnIcon, QrCodeIcon, BriefcaseIcon, LibraryIcon, MapIcon, Building2Icon, FileCheckIcon, CalendarDaysIcon, CalendarRangeIcon, ClipboardListIcon, FileTextIcon, FileUpIcon, GraduationCapIcon, HourglassIcon, ListChecksIcon, ListTodoIcon, MessagesSquareIcon, MonitorIcon, ReceiptTextIcon, ShieldCheckIcon, SyringeIcon, ShoppingBagIcon, ShoppingCartIcon, TicketIcon, UsersIcon } from "lucide-react";
import { ACCESS, HALL_ACCESS, PURCHASE_ACCESS, isLocalStaff } from "@/shared/config/access";
import { ENV } from "@/shared/config/env";
import { FACILITIES_PERMISSIONS, PermissionAction, PermissionSection, PURCHASE_SECTIONS, permsFor, permsForAny } from "@/shared/config/permissions";
import { payrollDemo, payrollServer, payslipsDemo, ROUTE } from "@/shared/config/path";
import type { PayrollAccess } from "@/features/salaria/payroll-access";

interface NavItem {
    title: string;
    url: string;
    icon: ComponentType<{ className?: string }>;
    /** Only for these roles (ADMIN sees everything); none — for every signed-in user. */
    roles?: UserRole[];
    /** And/or only with one of these rights (ADMIN has all). */
    permissions?: string[];
    orRoles?: UserRole[];
    aliases?: string[];
    end?: boolean;
}

export const userPermissionsUrl = `${ROUTE.USER.USERS}?tab=permissions`;

const NAV_GROUPS: { label: string; items: NavItem[] }[] = [
    {
        label: "Студенту",
        items: [
            { title: "Мои тесты и ГИА", url: ROUTE.EXAM_TEST, icon: GraduationCapIcon, roles: [...ACCESS.STUDENT] },
            ...(!ENV.LOCAL_TASKS ? [
                { title: "Заказать справку", url: ROUTE.MY.CERTIFICATE, icon: FileTextIcon, roles: [...ACCESS.STUDENT] },
            ] : []),
        ],
    },
    {
        label: "Навигация",
        items: [
            // Разделы сотрудников открывают права из наборов доступа.
            { title: "Инвентарь", url: ROUTE.USER.INVENTORY, icon: ClipboardListIcon, permissions: permsFor(PermissionSection.INVENTORY) },
            // Люди — персональные данные: только администратор.
            { title: "Пользователи", url: ROUTE.USER.USERS, icon: UsersIcon, roles: [...ACCESS.ADMIN] },
            { title: "Права по функциям", url: userPermissionsUrl, icon: ShieldCheckIcon, roles: [...ACCESS.ADMIN] },
            { title: "Студенты", url: ROUTE.USER.STUDENTS, icon: GraduationCapIcon, roles: [...ACCESS.ADMIN] },
            { title: "Сотрудники", url: ROUTE.USER.EMPLOYEES, icon: BriefcaseIcon, roles: [...ACCESS.ADMIN] },
            { title: "Дежурства в общежитии", url: ROUTE.DORMITORY, icon: Building2Icon, permissions: DORMITORY_PERMISSIONS },
            { title: "Контент клиники", url: ROUTE.CLINIC_CONTENT, icon: FileTextIcon, permissions: ["clinic.content_manage"] },
            { title: "Ведомости", url: ROUTE.GRADES, icon: ClipboardListIcon, permissions: permsFor(PermissionSection.DEANERY) },
            { title: "Заявки", url: ROUTE.USER.TICKETS, icon: TicketIcon, permissions: permsFor(PermissionSection.TICKETS) },
        ],
    },
    {
        label: "Инфраструктура",
        items: [
            { title: "Карта помещений", url: ROUTE.FACILITIES_MAP, icon: MapIcon, end: true },
            { title: "Инфраструктура", url: ROUTE.USER.INFRASTRUCTURE, icon: Building2Icon, permissions: FACILITIES_PERMISSIONS, end: true },
        ],
    },
    {
        label: "Учёба",
        items: [
            { title: "Календарь занятий", url: ROUTE.SCHEDULA, icon: CalendarDaysIcon, end: true },
            { title: "Отзывы о занятиях", url: ROUTE.SCHEDULA_FEEDBACK, icon: FileTextIcon, permissions: permsFor(PermissionSection.SCHEDULE_FEEDBACK) },
            { title: "Шахматка", url: ROUTE.SCHEDULA_PLANNER, icon: CalendarRangeIcon, permissions: [...permsFor(PermissionSection.SCHEDULE_DRAFTS), ...permsFor(PermissionSection.SCHEDULE_ASSIGNMENTS)] },
            { title: "Учебные годы и праздники", url: ROUTE.SCHEDULA_TERMS, icon: CalendarDaysIcon, permissions: permsFor(PermissionSection.SCHEDULE_CATALOG) },
            { title: "Реестр нагрузки", url: ROUTE.SCHEDULA_WORKLOAD, icon: ClipboardListIcon, permissions: permsFor(PermissionSection.SCHEDULE_DRAFTS), end: true },
            { title: "Дисциплины кафедр", url: ROUTE.SCHEDULA_SUBJECTS, icon: BookOpenTextIcon, permissions: permsForAny([PermissionSection.SCHEDULE_CATALOG, PermissionSection.SCHEDULE_DRAFTS], PermissionAction.POST) },
            { title: "Заявка / расписание лекционных залов", url: ROUTE.STUDY.SCHEDULE_HALL, icon: CalendarRangeIcon, ...HALL_ACCESS },
            { title: "Расписание (компьютерные классы)", url: ROUTE.STUDY.COMPUTER_CLASS, icon: MonitorIcon, permissions: permsFor(PermissionSection.COMPUTER_CLASSES) },
        ],
    },
    {
        label: "Тесты",
        items: [
            { title: "Тестирование и ГИА", url: ROUTE.TESTING, icon: GraduationCapIcon, permissions: TESTING_PERMISSIONS, end: true },
            { title: "Тесты V1 · Банк вопросов", url: ROUTE.TESTS.BUILDER, icon: ListChecksIcon, permissions: permsFor(PermissionSection.TESTS) },
            { title: "Тесты V2 · Верные и неверные", url: ROUTE.TESTS.BUILDER_V2, icon: ListTodoIcon, permissions: permsFor(PermissionSection.TESTS) },
            { title: "Сессии тестирования", url: ROUTE.TESTS.SESSIONS, icon: HourglassIcon, permissions: permsFor(PermissionSection.TESTS) },
            { title: "Экзаменационное тестирование V2", url: ROUTE.EXAM_TESTS.V2, icon: FileCheckIcon, permissions: permsFor(PermissionSection.EXAM_TESTS) },
            { title: "Промежуточное тестирование", url: ROUTE.INTERMEDIATE_TESTS, icon: FileCheckIcon, permissions: permsFor(PermissionSection.EXAM_TESTS) },
 {title:"Мои результаты экзаменов",url:ROUTE.EXAM_TESTS.MY_RESULTS,icon:ListChecksIcon,roles:[...ACCESS.STUDENT]},
 { title: "Экзаменационное тестирование", url: ROUTE.EXAM_TESTS.BUILDER, icon: FileCheckIcon, permissions: permsFor(PermissionSection.EXAM_TESTS) },
            { title: "Сессии экзаменов", url: ROUTE.EXAM_TESTS.SESSIONS, icon: HourglassIcon, permissions: permsFor(PermissionSection.EXAM_TESTS) },
        ],
    },
    {
        label: "Закупки",
        items: [
            { title: "Закупки", url: ROUTE.PURCHASE.V3, icon: ShoppingBagIcon, end: true, ...PURCHASE_ACCESS },
        ],
    },
    {
        label: "Аналитика",
        items: [
            { title: "Сводка отзывов", url: ROUTE.SURVEY_DASHBOARD, icon: ChartColumnIcon, permissions: permsFor(PermissionSection.ANALYTICS) },
            { title: "Опросники", url: ROUTE.ANALYTICS.SURVEYS, icon: QrCodeIcon, permissions: permsFor(PermissionSection.ANALYTICS) },
            { title: "Дашборд аналитики", url: ROUTE.ANALYTICS.REPORT, icon: ChartColumnIcon, permissions: permsFor(PermissionSection.ANALYTICS) },
        ],
    },
    {
        label: "Демо",
        items: [
            // Старый демо-процесс закупок (v2): разделы «Демо» в доступах.
            { title: "Закупки (демо)", url: ROUTE.PURCHASE.V2, icon: ShoppingCartIcon, permissions: permsForAny(PURCHASE_SECTIONS) },
        ],
    },
    {
        label: "Библиотека",
        items: [
            // Читать — всем, кто вошёл; добавлять и писать — по правам library/manuals.
            { title: "Каталог", url: ROUTE.LIBRARY.CATALOG, icon: LibraryIcon },
            { title: "Методички", url: ROUTE.LIBRARY.MANUALS, icon: BookOpenTextIcon },
        ],
    },
    {
        label: "Деканат",
        items: [
            { title: "Студенты и входы", url: ROUTE.DEANERY.STUDENTS, icon: UsersIcon, permissions: permsFor(PermissionSection.DEANERY) },
        ],
    },
    {
        label: "Администрирование",
        items: [
            { title: "Справки", url: ROUTE.ADMIN.CERTIFICATES, icon: FileCheckIcon, permissions: permsFor(PermissionSection.CERTIFICATE) },
            { title: "Вакцинация", url: ROUTE.ADMIN.VACCINATION, icon: SyringeIcon, permissions: permsFor(PermissionSection.VACCINATION) },
            { title: "Авторизация", url: ROUTE.ADMIN.AUTH, icon: ShieldCheckIcon, roles: [...ACCESS.ADMIN] },
            { title: "Задолженность студентов", url: ROUTE.ADMIN.DEBTORS, icon: ReceiptTextIcon, roles: [...ACCESS.ADMIN] },
        ],
    },
    ...(ENV.LOCAL_TASKS
        ? [{
            label: "Сервис заявок",
            items: [
                { title: "Мои заявки", url: ROUTE.MY_TASKS, icon: ClipboardListIcon },
                { title: "Работа с заявками", url: ROUTE.TASK_WORK, icon: ListChecksIcon },
            ] satisfies NavItem[],
        }]
        : []),
];

type HasRole = (...roles: UserRole[]) => boolean;
type HasPermission = (...permissions: string[]) => boolean;

/** Разделы меню, доступные пользователю с такими ролями и правами. */
export const visibleGroups = (
    hasRole: HasRole,
    hasPermission: HasPermission,
    roles?: UserRole[],
    payroll?: Pick<PayrollAccess, "status" | "canSummarize" | "canSummarizeUniversity" | "canManage" | "hasPersonalPayslips" | "canAnswerQuestions" | "canImport"> | null,
    tasks?: TaskAccess,
) => {
    const canOpenInfrastructure = hasPermission(...permsFor(PermissionSection.INFRASTRUCTURE));
    const groups = NAV_GROUPS
        .map((group) => ({
            ...group,
            items: group.items.filter(
                (item) =>
                    (item.url !== ROUTE.EXAM_TEST || !roles || roles.includes(UserRole.STUDENT)) &&
                    (item.url !== ROUTE.TASK_WORK || workSections(tasks, hasRole(...ACCESS.ADMIN)).length > 0) &&
                    (!item.roles || hasRole(...item.roles)) &&
                    (!item.permissions || hasPermission(...item.permissions) || (item.orRoles && hasRole(...item.orRoles))),
            ).map((item) => {
                if (item.url === ROUTE.MY_TASKS) {
                    const aliases = ["Подать заявку"];
                    if (roles?.includes(UserRole.STUDENT)) aliases.push("Заказать справку");
                    return { ...item, aliases };
                }
                return item.url === ROUTE.USER.INFRASTRUCTURE && !canOpenInfrastructure
                    ? { ...item, url: ROUTE.FACILITIES }
                    : item;
            }),
        }))
        .filter((group) => group.items.length > 0);
    const showPayslips = payroll?.hasPersonalPayslips ||
        (payroll?.status !== "loading" && !payroll?.canSummarizeUniversity);
    if (payslipsDemo && isLocalStaff(roles) && (showPayslips || payroll?.canAnswerQuestions)) {
        const queue = payrollServer?.questionQueue;
        groups.unshift({
            label: "Сотруднику",
            items: [
                ...(showPayslips ? [{ title: payslipsDemo.title, url: payslipsDemo.path, icon: ReceiptTextIcon }] : []),
                ...(queue && payroll?.canAnswerQuestions
                    ? [{ title: queue.title, url: queue.path, icon: MessagesSquareIcon }]
                    : []),
                ...(payrollDemo ? [{ title: payrollDemo.title, url: payrollDemo.path, icon: ChartColumnIcon }] : []),
            ],
        });
    }
    if (payrollServer && payroll) {
        const items: NavItem[] = [];
        if (payroll.canImport && isLocalStaff(roles)) {
            const upload = payrollServer.payslipImport;
            items.push({ title: upload.title, url: upload.path, icon: FileUpIcon });
        }
        if (payroll.canSummarize) {
            items.push({ title: payrollServer.summary.title, url: payrollServer.summary.path, icon: ChartColumnIcon });
        }
        if (payroll.canManage) {
            items.push({ title: payrollServer.permissions.title, url: payrollServer.permissions.path, icon: ShieldCheckIcon });
        }
        if (items.length) groups.unshift({ label: "Зарплата", items });
    }
    return groups;
};

/** Куда вести с главной: первый доступный раздел, без ролей — профиль. */
export const firstAllowedUrl = (hasRole: HasRole, hasPermission: HasPermission) =>
    visibleGroups(hasRole, hasPermission)[0]?.items[0]?.url ?? ROUTE.USER.PROFILE;
