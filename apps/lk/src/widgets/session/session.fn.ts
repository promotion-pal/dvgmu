import { DocumentRequestStatus, DocumentType } from "@fesmu/contract/file/enum/file.enum_pb";
import type { DocumentRequest, File as StoredFile } from "@fesmu/contract/file/entity/file.entity_pb";
import type { PermissionGroup, User, UserFull } from "@fesmu/contract/mdm/entity/user.entity_pb";
import type { Student, StudentEducationRecord } from "@fesmu/contract/mdm/entity/student.entity_pb";
import type { Employee } from "@fesmu/contract/mdm/entity/employee.entity_pb";
import type { Dormitory } from "@fesmu/contract/mdm/entity/dormitory.entity_pb";
import { UserDormitoryBuilding, UserEmployeeStatus, UserPermission, UserRole, UserStatus as MDMUserStatus, UserStudentEducationForm, UserStudentStatus } from "@fesmu/contract/mdm/enum/user.enum_pb";
import type { EmployeeDepartment } from "@fesmu/contract/mdm/entity/employee.entity_pb";
import { fetchEmployeeOrganization, saveEmployeeDepartment, saveEmployeeSector, saveEmployeePosition } from "@/widgets/users/users.api";
import { create } from "zustand";
import { setUserPasswordRequest } from "@/widgets/auth/auth.api";
import * as usersAPI from "@/widgets/users/users.api";
import * as documentsAPI from "@/widgets/docs/docs.api";
import type { StudentGroupMember } from "@/widgets/users/users.api";
import { userProvider, type UserProvider, type UserStatus } from "@/features/provider/user.provider";

export type { StudentGroupMember };

interface UserProviderState extends UserProvider {
  availableUsers: User[];
  fetchFullByID: (id: bigint) => Promise<UserFull>;
  fetchUsers: () => Promise<User[]>;
  searchStudentProfiles: (query: string, facultyCode?: number, studentGroup?: string) => Promise<{ students: UserFull[]; faculties: { code: number; name: string }[]; groups: string[] }>;
  listStudentGroups: (facultyCode: number, course: number) => Promise<string[]>;
  listStudentGroupMembers: (facultyCode: number, course: number, groupCodes?: string[]) => Promise<StudentGroupMember[]>;
  generateStudentDocument: (userId: bigint, type: DocumentType, documentRequestId?: bigint) => Promise<StoredFile>;
  createDocumentRequest: (type: DocumentType, quantity: number) => Promise<DocumentRequest>;
  fetchMyDocumentRequests: () => Promise<DocumentRequest[]>;
  fetchAllDocumentRequests: () => Promise<DocumentRequest[]>;
  setDocumentRequestStatus: (id: bigint, status: DocumentRequestStatus) => Promise<DocumentRequest>;
  fetchUserDocuments: (userId: bigint) => Promise<StoredFile[]>;
  downloadUserDocument: (id: bigint) => Promise<Uint8Array>;
  createUser: (input: { firstName: string; lastName: string; patronymic?: string; email: string; phone?: string; birthday?: { seconds: bigint; nanos: number } }) => Promise<User>;
  updateUser: (input: { id: bigint; firstName: string; lastName: string; patronymic?: string; email: string; phone?: string; birthday?: { seconds: bigint; nanos: number }; status: MDMUserStatus }) => Promise<User>;
  setUserRoles: (id: bigint, roles: UserRole[]) => Promise<User>;
  setUserPermissions: (id: bigint, permissions: UserPermission[]) => Promise<User>;
  fetchPermissionGroups: () => Promise<PermissionGroup[]>;
  savePermissionGroup: (input: { id?: bigint; name: string; description: string; permissions: UserPermission[] }) => Promise<PermissionGroup>;
  deletePermissionGroup: (id: bigint) => Promise<void>;
  setUserPermissionGroups: (userId: bigint, groupIds: bigint[], clearDirectPermissions?: boolean) => Promise<User>;
  setUserPassword: (id: bigint, password: string) => Promise<void>;
  upsertStudent: (input: { id?: bigint; userId: bigint; group: string; recordBook: string; status: UserStudentStatus; educationForm: UserStudentEducationForm; education?: StudentEducationRecord[] }) => Promise<Student>;
  fetchStudentsByUserID: (userId: bigint) => Promise<Student[]>;
  upsertEmployee: (input: { userId: bigint; positionId: bigint; status: UserEmployeeStatus }) => Promise<Employee>;
  fetchEmployeeOrganization: () => Promise<EmployeeDepartment[]>;
  saveEmployeeDepartment: (input:{id?:bigint;name:string}) => Promise<unknown>;
  saveEmployeeSector: (input:{id?:bigint;departmentId:bigint;name:string}) => Promise<unknown>;
  saveEmployeePosition: (input:{id?:bigint;sectorId:bigint;name:string}) => Promise<unknown>;
  upsertDormitory: (input: { userId: bigint; building?: UserDormitoryBuilding; room?: string; isResident: boolean }) => Promise<Dormitory | undefined>;
}

export const useUserProvider = create<UserProviderState>((set, get, api) => ({
  ...userProvider<UserProviderState>()(set, get, api),
  availableUsers: [],

  fetchFullByID: async (id) => {
    return usersAPI.fetchFullUserById(id);
  },

  fetchUsers: async () => {
    const users = await usersAPI.fetchUsers();
    set({ availableUsers: users });
    return users;
  },

  searchStudentProfiles: async (query, facultyCode = 0, studentGroup = "") => {
    return usersAPI.searchStudentProfiles(query, facultyCode, studentGroup);
  },

  listStudentGroups: usersAPI.listStudentGroups,
  listStudentGroupMembers: usersAPI.listStudentGroupMembers,

  generateStudentDocument: async (userId, type, documentRequestId = 0n) => {
    return documentsAPI.generateStudentDocument(userId, type, documentRequestId);
  },

  createDocumentRequest: async (type, quantity) => {
    return documentsAPI.createDocumentRequest(type, quantity);
  },

  fetchMyDocumentRequests: async () => {
    return documentsAPI.fetchMyDocumentRequests();
  },

  fetchAllDocumentRequests: async () => {
    return documentsAPI.fetchAllDocumentRequests();
  },

  setDocumentRequestStatus: async (id, status) => {
    return documentsAPI.setDocumentRequestStatus(id, status);
  },

  fetchUserDocuments: async (userId) => {
    return documentsAPI.fetchUserDocuments(userId);
  },

  downloadUserDocument: async (id) => {
    return documentsAPI.downloadUserDocument(id);
  },

  createUser: async (input) => {
    const user = await usersAPI.createUser(input);
    set((state) => ({ availableUsers: [user, ...state.availableUsers] }));
    return user;
  },

  updateUser: async (input) => {
    const user = await usersAPI.updateUser(input);
    set((state) => ({
      user: state.user?.id === input.id ? user : state.user,
      availableUsers: state.availableUsers.map((candidate) => candidate.id === input.id ? user : candidate),
    }));
    return user;
  },

  setUserRoles: async (id, roles) => {
    const user = await usersAPI.setUserRoles(id, roles);
    set((state) => ({ availableUsers: state.availableUsers.map((candidate) => candidate.id === id ? user : candidate) }));
    return user;
  },

  setUserPermissions: async (id, permissions) => {
    const user = await usersAPI.setUserPermissions(id, permissions);
    set((state) => ({
      user: state.user?.id === id ? user : state.user,
      availableUsers: state.availableUsers.map((candidate) => candidate.id === id ? user : candidate),
    }));
    return user;
  },
  fetchPermissionGroups: usersAPI.fetchPermissionGroups,
  savePermissionGroup: async (input) => {
    return usersAPI.savePermissionGroup(input);
  },
  deletePermissionGroup: usersAPI.deletePermissionGroup,
  setUserPermissionGroups: async (userId, groupIds, clearDirectPermissions = false) => {
    const user = await usersAPI.setUserPermissionGroups(userId, groupIds, clearDirectPermissions);
    set((state) => ({
      user: state.user?.id === userId ? user : state.user,
      availableUsers: state.availableUsers.map((candidate) => candidate.id === userId ? user : candidate),
    }));
    return user;
  },
  setUserPassword: setUserPasswordRequest,

  upsertStudent: async (input) => {
    return usersAPI.upsertStudent(input);
  },

  fetchStudentsByUserID: async (userId) => {
    return usersAPI.fetchStudentsByUserId(userId);
  },

  upsertEmployee: async (input) => {
    return usersAPI.upsertEmployee(input);
  },
  fetchEmployeeOrganization,
  saveEmployeeDepartment,
  saveEmployeeSector,
  saveEmployeePosition,

  upsertDormitory: async (input) => {
    return usersAPI.upsertDormitory(input);
  },

}));

export type { User, UserStatus };

export interface ServiceAccessRule {
  permissions?: readonly UserPermission[];
  roles?: readonly UserRole[];
  allowStudents?: boolean;
}

export const SERVICE_ACCESS = {
  tasks: { permissions: [UserPermission.TASK_READ, UserPermission.TASK_CREATE] },
  facilities: { permissions: [UserPermission.FACILITIES_READ, UserPermission.FACILITIES_MANAGE], roles: [UserRole.ADMIN] },
  inventory: { permissions: [UserPermission.INVENTORY_READ, UserPermission.INVENTORY_MANAGE], roles: [UserRole.ADMIN] },
  purchase: { permissions: [UserPermission.PURCHASE_READ, UserPermission.PURCHASE_CREATE] },
  schedule: { permissions: [UserPermission.SCHEDULE_VIEW, UserPermission.SCHEDULE_PERSONAL, UserPermission.SCHEDULE_DRAFTS, UserPermission.SCHEDULE_PUBLICATION, UserPermission.SCHEDULE_CHANGES, UserPermission.SCHEDULE_ASSIGNMENTS, UserPermission.SCHEDULE_CATALOG, UserPermission.SCHEDULE_REPORTS, UserPermission.SCHEDULE_FEEDBACK, UserPermission.SCHEDULE_TESTING, UserPermission.SCHEDULE_TRANSFER_REVIEW], roles: [UserRole.EMPLOYEE], allowStudents: true },
  testingCurrent: { permissions: [UserPermission.TEST_MANAGE, UserPermission.TEST_CURRENT_MANAGE], roles: [UserRole.ADMIN], allowStudents: true },
  testingExam: { permissions: [UserPermission.TEST_RESULTS_APPROVE, UserPermission.TEST_MANAGE, UserPermission.TEST_EXAM_MANAGE], roles: [UserRole.ADMIN], allowStudents: true },
  testing: { permissions: [UserPermission.TEST_RESULTS_APPROVE, UserPermission.TEST_MANAGE, UserPermission.TEST_CURRENT_MANAGE, UserPermission.TEST_EXAM_MANAGE], roles: [UserRole.ADMIN], allowStudents: true },
  dormitory: { permissions: [UserPermission.DORMITORY_VIEW, UserPermission.DORMITORY_REGISTER, UserPermission.DORMITORY_MANAGE] },
  dean: { permissions: [UserPermission.DEAN_STUDENTS_VIEW] },
  users: { roles: [UserRole.ADMIN] },
} as const satisfies Record<string, ServiceAccessRule>;

export function hasServiceAccess(user: User | null, rule: ServiceAccessRule): boolean {
  const isAdmin = user?.roles.includes(UserRole.ADMIN) === true;
  const studentAccess = rule.allowStudents && !isAdmin && user?.roles.includes(UserRole.STUDENT) === true;
  const roleAccess = rule.roles?.some((role) => user?.roles.includes(role) === true) ?? false;
  const permissionAccess = rule.permissions?.some((permission) => userHasPermission(user, permission)) ?? false;
  return Boolean(studentAccess || roleAccess || permissionAccess);
}

export function userHasPermission(user: User | null, permission: UserPermission): boolean {
  return user?.permission?.permissions.includes(permission) ?? false;
}
