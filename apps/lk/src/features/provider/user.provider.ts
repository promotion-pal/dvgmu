import { createClient } from "@connectrpc/connect";
import { UserService } from "@fesmu/contract/mdm/service/user.service_pb";
import type { User, UserFull } from "@fesmu/contract/mdm/entity/user.entity_pb";
import type { Student } from "@fesmu/contract/mdm/entity/student.entity_pb";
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

type UserStatus = "idle" | "checking" | "loading" | "ready" | "unauthenticated" | "error";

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
  createUser: (input: { firstName: string; lastName: string; patronymic?: string; email: string; phone?: string; birthday?: { seconds: bigint; nanos: number } }) => Promise<User>;
  updateUser: (input: { id: bigint; firstName: string; lastName: string; patronymic?: string; email: string; phone?: string; birthday?: { seconds: bigint; nanos: number }; status: MDMUserStatus }) => Promise<User>;
  setUserRoles: (id: bigint, roles: UserRole[]) => Promise<User>;
  setUserPermissions: (id: bigint, permissions: UserPermission[]) => Promise<User>;
  setUserPassword: (id: bigint, password: string) => Promise<void>;
  upsertStudent: (input: { id?: bigint; userId: bigint; group: string; recordBook: string; status: UserStudentStatus; educationForm: UserStudentEducationForm }) => Promise<Student>;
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
    const response = await userClient.studentUpsert({ ...input, id: input.id ?? 0n });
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
