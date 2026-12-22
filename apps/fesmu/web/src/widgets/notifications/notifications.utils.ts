import type { Notice } from "@fesmu/contract/notification/service/center.service_pb";

export function noticeId(value: string | null) {
  if (!value || !/^[1-9]\d{0,18}$/.test(value)) return 0n;
  const id = BigInt(value);
  return id <= 9223372036854775807n ? id : 0n;
}

export function inboxQuery(params: URLSearchParams) {
  return {
    beforeId: noticeId(params.get("before")),
    limit: 20,
    unreadOnly: params.get("filter") === "unread",
    pendingAckOnly: params.get("filter") === "pending",
    category: params.get("category") ?? "",
    source: params.get("source") ?? "",
  };
}

export function noticeState(notice: Notice, now: number) {
  const { content, acknowledgedAt, resolvedAt } = notice;
  const expired = !!content?.expiresAt && Number(content.expiresAt) * 1000 <= now;
  const active = !resolvedAt && !expired;
  return {
    active,
    expired,
    pending: active && !!content?.requireAck && !acknowledgedAt,
    overdue: active && !!content?.dueAt && Number(content.dueAt) * 1000 <= now,
  };
}

export function actionPath(path: string) {
  if (!path.startsWith("/") || /[\\\s]/.test(path)) return "";
  try {
    const pathname = decodeURIComponent(path.split(/[?#]/, 1)[0]);
    if (pathname.includes("//") || /[\\%\p{Cc}]/u.test(pathname) ||
      pathname.split("/").some((part) => part === "." || part === "..")) return "";
    return pathname.startsWith("/lk/") || pathname === "/lk" || pathname === "/cabinet" ? path : "";
  } catch (error) {
    if (error instanceof URIError) return "";
    throw error;
  }
}

const dateTime = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
});

export const formatTime = (seconds: bigint) => dateTime.format(Number(seconds) * 1000);
export const sourceLabel = (source: string) => source === "portal" ? "Портал" : source;
export const categoryLabel = (category: string) => category === "announcements" ? "Объявления" : category;
