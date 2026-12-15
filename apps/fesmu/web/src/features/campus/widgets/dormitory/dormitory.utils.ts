import { UserStudentStatus } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { create } from "@bufbuild/protobuf";
import { TimestampSchema } from "@bufbuild/protobuf/wkt";
import type { Timestamp } from "@bufbuild/protobuf/wkt";

export interface DutyDateRange {
  min: string;
  max: string;
  label: string;
}

export function activeResidentStudent(status?: UserStudentStatus) {
  return status === UserStudentStatus.STUDYING || status === UserStudentStatus.RESTORED;
}

export function historicalDuty(date: string, now = new Date()) {
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Vladivostok" }).format(now);
  return !!date && date < today;
}

export function nextDutyDateRange(now = new Date()): DutyDateRange {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Vladivostok",
    year: "numeric",
    month: "numeric",
  }).formatToParts(now);
  const year = Number(parts.find((part) => part.type === "year")?.value);
  const month = Number(parts.find((part) => part.type === "month")?.value);
  const start = new Date(Date.UTC(year, month, 1));
  const end = new Date(Date.UTC(year, month + 1, 0));

  return {
    min: start.toISOString().slice(0, 10),
    max: end.toISOString().slice(0, 10),
    label: new Intl.DateTimeFormat("ru-RU", {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }).format(start),
  };
}

export function availableDutyDate(preferred: string, range: DutyDateRange, occupied: string[]) {
  if (preferred >= range.min && preferred <= range.max && !occupied.includes(preferred)) return preferred;
  const candidate = new Date(range.min + "T00:00:00Z");
  while (candidate.toISOString().slice(0, 10) <= range.max) {
    const date = candidate.toISOString().slice(0, 10);
    if (!occupied.includes(date)) return date;
    candidate.setUTCDate(candidate.getUTCDate() + 1);
  }
  return "";
}

export function dateKey(value?: Timestamp): string {
  if (!value) return "";
  return new Date(Number(value.seconds) * 1000).toISOString().slice(0, 10);
}

export function formatDutyDate(value?: Timestamp): string {
  if (!value) return "Дата не указана";
  return new Intl.DateTimeFormat("ru-RU", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Asia/Vladivostok",
  }).format(new Date(Number(value.seconds) * 1000));
}

export function dutyDateTimestamp(value: string): Timestamp {
  return create(TimestampSchema, {
    seconds: BigInt(Math.floor(Date.parse(`${value}T00:00:00Z`) / 1000)),
    nanos: 0,
  });
}

export function roomFloor(room: number): number {
  return Math.floor(room / 100);
}

export function dormitoryErrorMessage(cause: unknown): string {
  const message = cause instanceof Error ? cause.message : "Не удалось выполнить запрос";
  const normalized = message.toLowerCase();

  if (normalized.includes("на этом этаже эта дата уже занята"))
    return "На этом этаже в выбранную дату уже есть дежурный.";
  if (normalized.includes("дежурство назначается на следующий месяц"))
    return "Выберите дату следующего месяца.";
  if (normalized.includes("student profile not found"))
    return "Не найден активный профиль студента.";
  if (normalized.includes("permission denied")) return "Для этого действия недостаточно прав.";
  return message;
}
