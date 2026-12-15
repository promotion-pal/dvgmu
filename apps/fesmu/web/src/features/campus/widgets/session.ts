import { useMemo } from "react";
import { createClient } from "@connectrpc/connect";
import { PortalService } from "@fesmu/contract/fesmu/campus/portal/portal_pb";
import { UserRole, UserPermission as P } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { UserRole as Role } from "@fesmu/contract/fesmu/enum/v1/user.enum_pb";
import { connectTransport } from "@/shared/config/api";
import { useUserProvider as usePortal } from "@/features/provider/user.provider";

export type StudentGroupMember = {
  userId: bigint;
  fullName: string;
  groupCode: string;
  recordBook: string;
};
export const portal = createClient(PortalService, connectTransport);
const actions = {
  async fetchFullByID(id: bigint) {
    const { profile } = await portal.profile({});
    if (!profile || profile.user?.id !== id) throw new Error("Профиль недоступен");
    return profile;
  },
  async listStudentGroups(faculty: number, course: number) {
    const { students } = await portal.students({ faculty, course });
    return [
      ...new Set(students.flatMap((x) => (x.student?.group ? [x.student.group] : []))),
    ].sort();
  },
  searchStudentProfiles(query: string, faculty: number, group: string) {
    return portal.students({ query, faculty, groups: group ? [group] : [] });
  },
  async listStudentGroupMembers(faculty: number, course: number, groups: string[]) {
    const { students } = await portal.students({ faculty, course, groups });
    return students.flatMap(({ user, student }) =>
      user && student
        ? [
            {
              userId: user.id,
              fullName: [user.lastName, user.firstName, user.patronymic].filter(Boolean).join(" "),
              groupCode: student.group,
              recordBook: student.recordBook,
            },
          ]
        : [],
    );
  },
  async downloadUserDocument(id: bigint) {
    return (await portal.download({ id })).content;
  },
};
type Persona = { id: bigint; roles: UserRole[]; permissions: string[]; admin: boolean };
const rights: Partial<Record<P, string[]>> = {
  [P.DORMITORY_REGISTER]: ["dormitory.register"],
  [P.DORMITORY_EDIT]: ["dormitory.edit"],
  [P.DORMITORY_MANAGE]: ["dormitory.manage"],
  [P.DORMITORY_GENERATE_DOCS]: ["dormitory.generate_docs"],
  [P.DORMITORY_VIEW]: ["dormitory.view"],
  [P.TEST_MANAGE]: ["test.manage"],
  [P.TEST_CURRENT_MANAGE]: ["test.current_manage"],
  [P.TEST_EXAM_MANAGE]: ["test.exam_manage"],
  [P.TEST_RESULTS_APPROVE]: ["test.results_approve"],
};
export function userHasPermission(user: Persona | null, permission: P) {
  return (
    !!user && (user.admin || rights[permission]?.some((p) => user.permissions.includes(p)) === true)
  );
}
export function useUserProvider<T>(
  select: (store: typeof actions & { user: Persona | null }) => T,
): T {
  const account = usePortal((s) => s.user);
  const user = useMemo(
    () =>
      account && {
        id: account.mdmId,
        permissions: account.permissions,
        admin: account.roles.includes(Role.ADMIN),
        roles: account.roles.includes(Role.STUDENT) ? [UserRole.STUDENT] : [],
      },
    [account],
  );
  return select({ ...actions, user });
}
