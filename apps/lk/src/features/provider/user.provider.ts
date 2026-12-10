import { createClient } from "@connectrpc/connect";
import { UserService } from "@fesmu/contract/mdm/service/user.service_pb";
import { FileService } from "@fesmu/contract/file/service/file.service_pb";
import { DocumentRequestStatus, DocumentType } from "@fesmu/contract/file/enum/file.enum_pb";
import type { DocumentRequest, File as StoredFile } from "@fesmu/contract/file/entity/file.entity_pb";
import type { PermissionGroup, User, UserFull } from "@fesmu/contract/mdm/entity/user.entity_pb";
import type { Student, StudentEducationRecord } from "@fesmu/contract/mdm/entity/student.entity_pb";
import type { Employee } from "@fesmu/contract/mdm/entity/employee.entity_pb";
import type { Dormitory } from "@fesmu/contract/mdm/entity/dormitory.entity_pb";
import { UserDormitoryBuilding, UserEmployeeDepartment, UserEmployeeStatus, UserPermission, UserRole, UserStatus as MDMUserStatus, UserStudentEducationForm, UserStudentStatus } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { create } from "zustand";
import { ENV } from "@/shared/config/env";
import { createAuthenticatedTransport } from "@/shared/lib/connect-transport";
import { clearLegacyAuthStorage } from "./auth.session";

const userClient = createClient(
  UserService,
  createAuthenticatedTransport(ENV.MDM),
);
const fileClient = createClient(FileService, createAuthenticatedTransport(ENV.FILE));

type UserStatus = "idle" | "checking" | "loading" | "ready" | "unauthenticated" | "error";

export type StudentGroupMember = { userId: bigint; fullName: string; groupCode: string; recordBook: string };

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
  upsertEmployee: (input: { userId: bigint; department: UserEmployeeDepartment; status: UserEmployeeStatus; position: string }) => Promise<Employee>;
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
      const response = await fetch(`${ENV.AUTH}/v1/auth/session`, { credentials: "include" });
      if (response.status === 401) {
        set({ status: "unauthenticated", user: null, userId: null, error: null });
        return;
      }
      if (!response.ok) throw new Error((await response.text()) || "Не удалось проверить сессию");
      const payload = (await response.json()) as { user_id?: string };
      if (!payload.user_id || !/^\d+$/.test(payload.user_id)) throw new Error("Auth вернул некорректный ID пользователя");
      await get().fetchById(BigInt(payload.user_id));
    } catch (cause) {
      const error = cause instanceof Error ? cause : new Error("Не удалось проверить сессию");
      set({ status: "error", user: null, userId: null, error });
    }
  },

  fetchById: async (id) => {
    set({ status: "loading", userId: id, error: null });
    try {
      const response = await userClient.userFetchByID({ id });
      if (!response.user) throw new Error("MDM не вернул пользователя");
      set({ status: "ready", user: response.user, userId: id });
      return response.user;
    } catch (cause) {
      const error = cause instanceof Error ? cause : new Error("Не удалось получить пользователя");
      set({ status: "error", user: null, userId: id, error });
      throw error;
    }
  },

  fetchFullByID: async (id) => {
    const response = await userClient.userFullFetchByID({ id });
    if (!response.userFull) throw new Error("MDM не вернул полный профиль пользователя");
    return response.userFull;
  },

  fetchUsers: async () => {
    const response = await userClient.userFetch({});
    set({ availableUsers: response.users });
    return response.users;
  },

  searchStudentProfiles: async (query, facultyCode = 0, studentGroup = "") => {
    const response = await userClient.studentDirectorySearch({ query, limit: 100, facultyCode, studentGroup });
    return {
      students: response.students,
      faculties: response.faculties.map(({ code, name }) => ({ code, name })),
      groups: response.groups,
    };
  },

  listStudentGroups: async (facultyCode, course) => (await userClient.studentGroupsList({ faculty: facultyCode, course })).groups,
  listStudentGroupMembers: async (facultyCode, course, groupCodes = []) => (await userClient.studentGroupMembersList({ faculty: facultyCode, course, groupCodes })).students.map(({ userId, fullName, groupCode, recordBook }) => ({ userId, fullName, groupCode, recordBook })),

  generateStudentDocument: async (userId, type, documentRequestId = 0n) => {
    const response = await fileClient.generateDocument({ userId, type, documentRequestId });
    if (!response.file) throw new Error("Файловый сервис не вернул созданную справку");
    return response.file;
  },

  createDocumentRequest: async (type, quantity) => {
    const response = await fileClient.documentRequestCreate({ type, quantity });
    if (!response.request) throw new Error("File не вернул созданную заявку");
    return response.request;
  },

  fetchMyDocumentRequests: async () => {
    const response = await fileClient.documentRequestFetchMine({});
    return response.requests;
  },

  fetchAllDocumentRequests: async () => {
    const response = await fileClient.documentRequestFetchAll({});
    return response.requests;
  },

  setDocumentRequestStatus: async (id, status) => {
    const response = await fileClient.documentRequestSetStatus({ id, status });
    if (!response.request) throw new Error("File не вернул обновлённую заявку");
    return response.request;
  },

  fetchUserDocuments: async (userId) => {
    const response = await fileClient.fetchUserDocuments({ userId });
    return response.files;
  },

  downloadUserDocument: async (id) => {
    const chunks: Uint8Array[] = [];
    for await (const response of fileClient.downloadDocument({ id })) chunks.push(response.chunkContent);
    const size = chunks.reduce((total, chunk) => total + chunk.length, 0);
    const result = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.length; }
    return result;
  },

  createUser: async (input) => {
    const response = await userClient.userCreate(input);
    if (!response.user) throw new Error("MDM не вернул созданный профиль");
    set((state) => ({ availableUsers: [response.user!, ...state.availableUsers] }));
    return response.user;
  },

  updateUser: async (input) => {
    const response = await userClient.userUpdate(input);
    if (!response.user) throw new Error("MDM не вернул обновлённый профиль");
    set((state) => ({
      user: state.user?.id === input.id ? response.user! : state.user,
      availableUsers: state.availableUsers.map((user) => user.id === input.id ? response.user! : user),
    }));
    return response.user;
  },

  setUserRoles: async (id, roles) => {
    const response = await userClient.userRolesSet({ id, roles });
    if (!response.user) throw new Error("MDM не вернул профиль с назначенной ролью");
    set((state) => ({ availableUsers: state.availableUsers.map((user) => user.id === id ? response.user! : user) }));
    return response.user;
  },

  setUserPermissions: async (id, permissions) => {
    const response = await userClient.userPermissionsSet({ id, permissions });
    if (!response.user) throw new Error("MDM не вернул профиль с назначенными доступами");
    set((state) => ({
      user: state.user?.id === id ? response.user! : state.user,
      availableUsers: state.availableUsers.map((user) => user.id === id ? response.user! : user),
    }));
    return response.user;
  },
  fetchPermissionGroups: async () => (await userClient.permissionGroupsFetch({})).groups,
  savePermissionGroup: async (input) => {
    const response = await userClient.permissionGroupSave({ id: input.id ?? 0n, name: input.name, description: input.description, permissions: input.permissions });
    if (!response.group) throw new Error("MDM не вернул группу доступов");
    return response.group;
  },
  deletePermissionGroup: async (id) => { await userClient.permissionGroupDelete({ id }); },
  setUserPermissionGroups: async (userId, groupIds, clearDirectPermissions = false) => {
    const response = await userClient.userPermissionGroupsSet({ userId, groupIds, clearDirectPermissions });
    if (!response.user) throw new Error("MDM не вернул пользователя с назначенными группами");
    set((state) => ({
      user: state.user?.id === userId ? response.user! : state.user,
      availableUsers: state.availableUsers.map((candidate) => candidate.id === userId ? response.user! : candidate),
    }));
    return response.user;
  },
  setUserPassword: async (id, password) => {
    const response = await fetch(`${ENV.AUTH}/v1/admin/users/${id}/password`, {
      method: "PUT",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password }),
    });
    if (!response.ok) {
      const message = (await response.text()).trim();
      throw new Error(message || "Не удалось задать пароль");
    }
  },

  upsertStudent: async (input) => {
    const response = await userClient.studentUpsert({ ...input, education: input.education ?? [], id: input.id ?? 0n });
    if (!response.student) throw new Error("MDM не вернул профиль студента");
    return response.student;
  },

  fetchStudentsByUserID: async (userId) => {
    const response = await userClient.studentFetchByUserID({ userId });
    return response.students;
  },

  upsertEmployee: async (input) => {
    const response = await userClient.employeeUpsert(input);
    if (!response.employee) throw new Error("MDM не вернул профиль сотрудника");
    return response.employee;
  },

  upsertDormitory: async (input) => {
    const response = await userClient.dormitoryUpsert({ userId: input.userId, building: input.building ?? UserDormitoryBuilding.USER_DORMITORY_BUILDING_UNSPECIFIED, room: input.room ?? "", isResident: input.isResident });
    return response.dormitory;
  },

  login: async (email, password) => {
    set({ status: "loading", error: null });
    try {
      const response = await fetch(`${ENV.AUTH}/v1/auth/token`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      if (!response.ok) {
        const message = await response.text();
        throw new Error(message || "Не удалось войти");
      }
      const payload = (await response.json()) as { user_id?: string };
      if (!payload.user_id || !/^\d+$/.test(payload.user_id)) {
        throw new Error("Auth вернул некорректный ответ");
      }
      clearLegacyAuthStorage();
      await get().fetchById(BigInt(payload.user_id));
    } catch (cause) {
      const error = cause instanceof Error ? cause : new Error("Не удалось войти");
      set({ status: "unauthenticated", user: null, userId: null, error });
      throw error;
    }
  },

  logout: async () => {
    try {
      await fetch(`${ENV.AUTH}/v1/auth/logout`, { method: "POST", credentials: "include" });
    } catch {
    } finally {
      clearLegacyAuthStorage();
      set({ status: "unauthenticated", user: null, userId: null, error: null });
    }
  },

  refreshSession: async () => {
    if (get().status !== "ready") return;
    try {
      const response = await fetch(`${ENV.AUTH}/v1/auth/session`, { credentials: "include" });
      if (response.status === 401) {
        get().expireSession();
        return;
      }
      if (!response.ok) throw new Error((await response.text()) || "Не удалось обновить сессию");
      const payload = (await response.json()) as { user_id?: string };
      if (!payload.user_id || !/^\d+$/.test(payload.user_id)) throw new Error("Auth вернул некорректный ID пользователя");
      const currentID = get().userId;
      const refreshedID = BigInt(payload.user_id);
      const profile = await userClient.userFetchByID({ id: refreshedID });
      if (!profile.user) throw new Error("MDM не вернул пользователя");
      set({ status: "ready", user: profile.user, userId: refreshedID, error: null });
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
