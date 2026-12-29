import { ENV } from "@/shared/config/env";

type SessionResponse = { user_id?: string };

async function readUserId(response: Response, fallback: string): Promise<bigint> {
  if (!response.ok) throw new Error((await response.text()).trim() || fallback);
  const payload = (await response.json()) as SessionResponse;
  if (!payload.user_id || !/^\d+$/.test(payload.user_id)) {
    throw new Error("Auth вернул некорректный ID пользователя");
  }
  return BigInt(payload.user_id);
}

export async function fetchSessionUserId(): Promise<bigint | null> {
  const response = await fetch(`${ENV.AUTH}/v1/auth/session`, { credentials: "include" });
  if (response.status === 401) return null;
  return readUserId(response, "Не удалось проверить сессию");
}

export async function loginRequest(login: string, password: string): Promise<bigint> {
  const response = await fetch(`${ENV.AUTH}/v1/auth/token`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    // Keep `email` for Auth instances that have not yet been redeployed with
    // the `login` (email or record book) contract.
    body: JSON.stringify({ login, email: login, password }),
  });
  return readUserId(response, "Не удалось войти");
}

export async function requestStudentActivation(login: string, email: string): Promise<void> {
  const response = await fetch(`${ENV.AUTH}/v1/auth/student/activation`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ login, email }),
  });
  if (!response.ok) throw new Error((await response.text()).trim() || "Не удалось отправить ссылку");
}

export async function completeStudentActivation(token: string, password: string, passwordConfirmation: string): Promise<void> {
  const response = await fetch(`${ENV.AUTH}/v1/auth/student/activation/complete`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token, password, password_confirmation: passwordConfirmation }),
  });
  if (!response.ok) throw new Error((await response.text()).trim() || "Не удалось активировать аккаунт");
}

export async function logoutRequest(): Promise<void> {
  await fetch(`${ENV.AUTH}/v1/auth/logout`, { method: "POST", credentials: "include" });
}

export async function setUserPasswordRequest(id: bigint, password: string): Promise<void> {
  const response = await fetch(`${ENV.AUTH}/v1/admin/users/${id}/password`, {
    method: "PUT",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password }),
  });
  if (!response.ok) throw new Error((await response.text()).trim() || "Не удалось задать пароль");
}

export async function changeMyPasswordRequest(currentPassword: string, newPassword: string): Promise<void> {
  const response = await fetch(`${ENV.AUTH}/v1/auth/password`, {
    method: "PUT",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }),
  });
  if (!response.ok) throw new Error((await response.text()).trim() || "Не удалось изменить пароль");
}
