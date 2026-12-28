import { useEffect, useState } from "react";
import { Navigate, useLocation } from "react-router";
import { ROUTER } from "@/shared/config/path";
import { useUserProvider } from "@/widgets/session";
import { UserPermission, UserRole } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { Schedula, SchedulaFeedbackInbox, SchedulaPlanner, SchedulaTerms, SchedulaWorkload } from "@/widgets/schedula";
import type { User } from "@fesmu/contract/mdm/entity/user.entity_pb";
import { setScheduleDepartments } from "@/widgets/schedula/shared/config/departments";

let departmentsReady: Promise<void> | null = null;

function useScheduleDepartments() {
  const fetchOrganization = useUserProvider((state) => state.fetchEmployeeOrganization);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {
    departmentsReady ??= fetchOrganization().then((items) => {
      setScheduleDepartments(items.map(({ id, name }) => ({ id, name })));
    });
    departmentsReady.then(() => setReady(true)).catch(() => setError(true));
  }, [fetchOrganization]);
  return { ready, error };
}

const schedulePermissions = [
  UserPermission.SCHEDULE_VIEW,
  UserPermission.SCHEDULE_PERSONAL,
  UserPermission.SCHEDULE_DRAFTS,
  UserPermission.SCHEDULE_PUBLICATION,
  UserPermission.SCHEDULE_CHANGES,
  UserPermission.SCHEDULE_ASSIGNMENTS,
  UserPermission.SCHEDULE_CATALOG,
  UserPermission.SCHEDULE_REPORTS,
  UserPermission.SCHEDULE_FEEDBACK,
  UserPermission.SCHEDULE_TESTING,
  UserPermission.SCHEDULE_TRANSFER_REVIEW,
];

function canOpenSchedule(user: User | null) {
  if (!user) return false;
  return user.roles.includes(UserRole.ADMIN) || user.roles.includes(UserRole.EMPLOYEE) || user.roles.includes(UserRole.STUDENT) || schedulePermissions.some((permission) => user.permission?.permissions.includes(permission));
}

function PageFrame({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    document.documentElement.dataset.schedulaPage = "true";
    return () => { delete document.documentElement.dataset.schedulaPage; };
  }, []);
  return <main className="min-w-0 px-4 py-4 sm:px-6 lg:px-8">{children}</main>;
}

function hasPermissions(user: User | null, permissions: readonly UserPermission[]) {
  return user?.roles.includes(UserRole.ADMIN) === true || permissions.some((permission) => user?.permission?.permissions.includes(permission));
}

export function SchedulaPage() {
  const departments = useScheduleDepartments();
  const user = useUserProvider((state) => state.user);
  const { search } = useLocation();
  if (!canOpenSchedule(user)) return <PageFrame><p role="status">Нет доступа к расписанию.</p></PageFrame>;
  if (departments.error) return <PageFrame><p role="alert">Не удалось загрузить подразделения MDM.</p></PageFrame>;
  if (!departments.ready) return <PageFrame><p role="status">Загружаю расписание…</p></PageFrame>;
  const canEdit = user?.roles.includes(UserRole.ADMIN) || user?.permission?.permissions.includes(UserPermission.SCHEDULE_DRAFTS);
  if (canEdit && new URLSearchParams(search).has("workload")) return <Navigate replace to={{ pathname: ROUTER.SCHEDULA_WORKLOAD, search }} />;
  return <PageFrame><Schedula /></PageFrame>;
}

export function PublicSchedulaArchivePage() {
  return <PageFrame><Schedula publicView /></PageFrame>;
}

export function SchedulaPlannerPage() {
  const departments = useScheduleDepartments();
  const user = useUserProvider((state) => state.user);
  if (!hasPermissions(user, [UserPermission.SCHEDULE_DRAFTS, UserPermission.SCHEDULE_ASSIGNMENTS])) return <PageFrame><p role="status">Нет доступа к планировщику расписания.</p></PageFrame>;
  if (departments.error) return <PageFrame><p role="alert">Не удалось загрузить подразделения MDM.</p></PageFrame>;
  if (!departments.ready) return <PageFrame><p role="status">Загружаю расписание…</p></PageFrame>;
  return <PageFrame><SchedulaPlanner /></PageFrame>;
}

export function SchedulaWorkloadPage() {
  const departments = useScheduleDepartments();
  const user = useUserProvider((state) => state.user);
  if (!hasPermissions(user, [UserPermission.SCHEDULE_DRAFTS])) return <PageFrame><p role="status">Нет доступа к нагрузке расписания.</p></PageFrame>;
  if (departments.error) return <PageFrame><p role="alert">Не удалось загрузить подразделения MDM.</p></PageFrame>;
  if (!departments.ready) return <PageFrame><p role="status">Загружаю расписание…</p></PageFrame>;
  return <PageFrame><SchedulaWorkload /></PageFrame>;
}

export function SchedulaTermsPage() {
  const departments = useScheduleDepartments();
  const user = useUserProvider((state) => state.user);
  if (!hasPermissions(user, [UserPermission.SCHEDULE_CATALOG])) return <PageFrame><p role="status">Нет доступа к справочникам расписания.</p></PageFrame>;
  if (departments.error) return <PageFrame><p role="alert">Не удалось загрузить подразделения MDM.</p></PageFrame>;
  if (!departments.ready) return <PageFrame><p role="status">Загружаю расписание…</p></PageFrame>;
  return <PageFrame><SchedulaTerms /></PageFrame>;
}

export function SchedulaFeedbackPage() {
  const departments = useScheduleDepartments();
  const user = useUserProvider((state) => state.user);
  if (!hasPermissions(user, [UserPermission.SCHEDULE_FEEDBACK])) return <PageFrame><p role="status">Нет доступа к отзывам по расписанию.</p></PageFrame>;
  if (departments.error) return <PageFrame><p role="alert">Не удалось загрузить подразделения MDM.</p></PageFrame>;
  if (!departments.ready) return <PageFrame><p role="status">Загружаю расписание…</p></PageFrame>;
  return <PageFrame><SchedulaFeedbackInbox /></PageFrame>;
}
