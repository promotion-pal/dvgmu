import type { StateCreator } from "zustand";
import type { User } from "@fesmu/contract/mdm/entity/user.entity_pb";
import { fetchSessionUserId, loginRequest, logoutRequest } from "@/widgets/auth/auth.api";
import { clearLegacyAuthStorage } from "@/widgets/auth/auth.session";
import { fetchUserById } from "@/widgets/users/users.api";

export type UserStatus = "idle" | "checking" | "loading" | "ready" | "unauthenticated" | "error";

export interface UserProvider {
  status: UserStatus;
  user: User | null;
  userId: bigint | null;
  error: Error | null;
  me: () => Promise<void>;
  fetchById: (id: bigint) => Promise<User>;
  login: (login: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshSession: () => Promise<void>;
  expireSession: () => void;
  reset: () => void;
}

export function userProvider<T extends UserProvider>(): StateCreator<T, [], [], UserProvider> {
  return (set, get) => ({
    status: "idle",
    user: null,
    userId: null,
    error: null,

    me: async () => {
      if (["checking", "loading", "ready"].includes(get().status)) return;
      clearLegacyAuthStorage();
      set({ status: "checking", user: null, userId: null, error: null } as Partial<T>);
      try {
        const userId = await fetchSessionUserId();
        if (userId === null) {
          set({ status: "unauthenticated", user: null, userId: null, error: null } as Partial<T>);
          return;
        }
        await get().fetchById(userId);
      } catch (cause) {
        const error = cause instanceof Error ? cause : new Error("Не удалось проверить сессию");
        set({ status: "error", user: null, userId: null, error } as Partial<T>);
      }
    },

    fetchById: async (id) => {
      set({ status: "loading", userId: id, error: null } as Partial<T>);
      try {
        const user = await fetchUserById(id);
        set({ status: "ready", user, userId: id, error: null } as Partial<T>);
        return user;
      } catch (cause) {
        const error = cause instanceof Error ? cause : new Error("Не удалось получить пользователя");
        set({ status: "error", user: null, userId: id, error } as Partial<T>);
        throw error;
      }
    },

    login: async (login, password) => {
      set({ status: "loading", error: null } as Partial<T>);
      try {
        const userId = await loginRequest(login, password);
        clearLegacyAuthStorage();
        await get().fetchById(userId);
      } catch (cause) {
        const error = cause instanceof Error ? cause : new Error("Не удалось войти");
        set({ status: "unauthenticated", user: null, userId: null, error } as Partial<T>);
        throw error;
      }
    },

    logout: async () => {
      try {
        await logoutRequest();
      } finally {
        clearLegacyAuthStorage();
        set({ status: "unauthenticated", user: null, userId: null, error: null } as Partial<T>);
      }
    },

    refreshSession: async () => {
      if (get().status !== "ready") return;
      try {
        const refreshedId = await fetchSessionUserId();
        if (refreshedId === null) {
          get().expireSession();
          return;
        }
        const user = await fetchUserById(refreshedId);
        set({ status: "ready", user, userId: refreshedId, error: null } as Partial<T>);
      } catch (cause) {
        set({ error: cause instanceof Error ? cause : new Error("Не удалось обновить сессию") } as Partial<T>);
      }
    },

    expireSession: () => {
      clearLegacyAuthStorage();
      set({ status: "unauthenticated", user: null, userId: null, error: null } as Partial<T>);
    },

    reset: () => {
      clearLegacyAuthStorage();
      set({ status: "idle", user: null, userId: null, error: null } as Partial<T>);
    },
  });
}

export type { User };
