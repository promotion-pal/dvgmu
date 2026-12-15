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
import { fetchSessionUserId, loginRequest, logoutRequest, setUserPasswordRequest } from "@/widgets/auth/auth.api";
import * as usersAPI from "@/widgets/users/users.api";
import * as documentsAPI from "@/widgets/docs/docs.api";
import type { StudentGroupMember } from "@/widgets/users/users.api";
import { clearLegacyAuthStorage } from "@/widgets/auth/auth.session";

type UserStatus = "idle" | "checking" | "loading" | "ready" | "unauthenticated" | "error";

export type { StudentGroupMember };

interface UserProviderState {
  status: UserStatus;
  user: User | null;
  availableUsers: User[];
  userId: bigint | null;
  error: Error | null;
  me: () => Promise<void>;
  fetchById: (id: bigint) => Promise<User>;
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
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshSession: () => Promise<void>;
  expireSession: () => void;
  reset: () => void;
}

export const useUserProvider = create<UserProviderState>((set, get) => ({
  status: "idle",
  user: null,
  availableUsers: [],
  userId: null,
  error: null,

  me: async () => {
    if (["checking", "loading", "ready"].includes(get().status)) return;
    clearLegacyAuthStorage();
    set({ status: "checking", user: null, userId: null, error: null });
    try {
      const sessionUserId = await fetchSessionUserId();
      if (sessionUserId === null) {
        set({ status: "unauthenticated", user: null, userId: null, error: null });
        return;
      }
      await get().fetchById(sessionUserId);
    } catch (cause) {
      const error = cause instanceof Error ? cause : new Error("Не удалось проверить сессию");
      set({ status: "error", user: null, userId: null, error });
    }
  },

  fetchById: async (id) => {
    set({ status: "loading", userId: id, error: null });
    try {
      const user = await usersAPI.fetchUserById(id);
      set({ status: "ready", user, userId: id });
      return user;
    } catch (cause) {
      const error = cause instanceof Error ? cause : new Error("Не удалось получить пользователя");
      set({ status: "error", user: null, userId: id, error });
      throw error;
    }
  },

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

  login: async (login, password) => {
    set({ status: "loading", error: null });
    try {
      const userId = await loginRequest(login, password);
      clearLegacyAuthStorage();
      await get().fetchById(userId);
    } catch (cause) {
      const error = cause instanceof Error ? cause : new Error("Не удалось войти");
      set({ status: "unauthenticated", user: null, userId: null, error });
      throw error;
    }
  },

  logout: async () => {
    try {
      await logoutRequest();
    } catch {
    } finally {
      clearLegacyAuthStorage();
      set({ status: "unauthenticated", user: null, userId: null, error: null });
    }
  },

  refreshSession: async () => {
    if (get().status !== "ready") return;
    try {
      const refreshedID = await fetchSessionUserId();
      if (refreshedID === null) {
        get().expireSession();
        return;
      }
      const currentID = get().userId;
      const user = await usersAPI.fetchUserById(refreshedID);
      set({ status: "ready", user, userId: refreshedID, error: null });
      if (currentID !== refreshedID) set({ availableUsers: [] });
    } catch (cause) {
      set({ error: cause instanceof Error ? cause : new Error("Не удалось обновить сессию") });
    }
  },

  expireSession: () => {
    clearLegacyAuthStorage();
    set({ status: "unauthenticated", user: null, userId: null, error: null });
  },

  reset: () => {
    clearLegacyAuthStorage();
    set({ status: "idle", user: null, userId: null, error: null });
  },
}));

export type { User, UserStatus };

export function userHasPermission(user: User | null, permission: UserPermission): boolean {
  return user?.permission?.permissions.includes(permission) ?? false;
}
