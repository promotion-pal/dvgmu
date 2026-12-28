import { UserPermission, UserRole } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { useUserProvider } from "@/widgets/session";

export enum PermissionSection {
  SCHEDULE = "SCHEDULE",
  SCHEDULE_DRAFTS = "SCHEDULE_DRAFTS",
  SCHEDULE_PUBLICATION = "SCHEDULE_PUBLICATION",
  SCHEDULE_CHANGES = "SCHEDULE_CHANGES",
  SCHEDULE_TRANSFER_REVIEW = "SCHEDULE_TRANSFER_REVIEW",
  SCHEDULE_CATALOG = "SCHEDULE_CATALOG",
  SCHEDULE_REPORTS = "SCHEDULE_REPORTS",
  SCHEDULE_FEEDBACK = "SCHEDULE_FEEDBACK",
  SCHEDULE_ASSIGNMENTS = "SCHEDULE_ASSIGNMENTS",
  SCHEDULE_TESTING = "SCHEDULE_TESTING",
}

export enum PermissionAction {
  FETCH = "fetch",
  POST = "post",
}

const permissionBySection: Record<PermissionSection, UserPermission> = {
  [PermissionSection.SCHEDULE]: UserPermission.SCHEDULE_VIEW,
  [PermissionSection.SCHEDULE_DRAFTS]: UserPermission.SCHEDULE_DRAFTS,
  [PermissionSection.SCHEDULE_PUBLICATION]: UserPermission.SCHEDULE_PUBLICATION,
  [PermissionSection.SCHEDULE_CHANGES]: UserPermission.SCHEDULE_CHANGES,
  [PermissionSection.SCHEDULE_TRANSFER_REVIEW]: UserPermission.SCHEDULE_TRANSFER_REVIEW,
  [PermissionSection.SCHEDULE_CATALOG]: UserPermission.SCHEDULE_CATALOG,
  [PermissionSection.SCHEDULE_REPORTS]: UserPermission.SCHEDULE_REPORTS,
  [PermissionSection.SCHEDULE_FEEDBACK]: UserPermission.SCHEDULE_FEEDBACK,
  [PermissionSection.SCHEDULE_ASSIGNMENTS]: UserPermission.SCHEDULE_ASSIGNMENTS,
  [PermissionSection.SCHEDULE_TESTING]: UserPermission.SCHEDULE_TESTING,
};

export function useCan(section: PermissionSection, action = PermissionAction.POST) {
  const user = useUserProvider((state) => state.user);
  const isAdmin = user?.roles.includes(UserRole.ADMIN) === true;
  if (isAdmin) return true;
  if (action === PermissionAction.FETCH && section !== PermissionSection.SCHEDULE) {
    return user?.permission?.permissions.includes(UserPermission.SCHEDULE_VIEW) === true ||
      user?.permission?.permissions.includes(permissionBySection[section]) === true;
  }
  if (section === PermissionSection.SCHEDULE && user?.roles.includes(UserRole.STUDENT)) return true;
  return user?.permission?.permissions.includes(permissionBySection[section]) === true;
}
