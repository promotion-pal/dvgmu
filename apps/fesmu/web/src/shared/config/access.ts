import { PermissionSection, PURCHASE_V3_PERMS, permsFor } from "./permissions";
import { UserRole } from "@fesmu/contract/fesmu/enum/v1/user.enum_pb";

// Personal demo: ADMIN alone must not grant access through hasRole().
export const isLoopback = () => ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);
export const isLocalStaff = (roles: readonly UserRole[] | undefined) =>
  isLoopback() && roles?.includes(UserRole.STAFF) === true;

/* Кто в какой раздел. Роли назначаются в MDM (страница «Роли»); ADMIN
 * проходит любую проверку. Та же раскладка — в api (auth.Interceptor.Access
 * в internal/app/app.go): здесь только меню и экраны, защищает api. */
export const ACCESS = {
    /** Сотрудник — кто он (вкладка «Сотрудники»). Разделы ему открывают
     *  права из наборов доступа (shared/config/permissions.ts), не роль. */
    STAFF: [UserRole.STAFF],
    /** Конструктор и сессии тестов. */
    TEACHER: [UserRole.TEACHER],
    /** Заказ справки и просмотр расписания. */
    STUDENT: [UserRole.STUDENT],
    /** Роли, связи AD↔MDM, люди (перс. данные), задолженность, закупки. */
    ADMIN: [UserRole.ADMIN],
} as const;

const employeeRoles = [UserRole.STAFF, UserRole.TEACHER];
export const HALL_ACCESS = { orRoles: employeeRoles, permissions: permsFor(PermissionSection.HALLS) };
export const PURCHASE_ACCESS = { orRoles: employeeRoles, permissions: PURCHASE_V3_PERMS };
