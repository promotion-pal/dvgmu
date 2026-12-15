import type { StudentGroupMember } from "../session";
import type { SessionStatistics } from "./test.api";

type Enrollment = Pick<StudentGroupMember, "userId" | "recordBook">;

export function enrollmentKey(student: Enrollment) {
  return `${student.userId}:${student.recordBook}`;
}

export function selectEnrollment<T extends Enrollment>(current: T[], student: T, checked: boolean) {
  if (!checked) return current.filter((entry) => enrollmentKey(entry) !== enrollmentKey(student));
  if (!current.some((entry) => entry.userId === student.userId)) return [...current, student];
  return current.map((entry) => entry.userId === student.userId ? student : entry);
}

export const maxSessionStudents = 100;

export function eligibleEnrollments<T extends Enrollment>(candidates: T[]) {
  const count = new Map<string, number>();
  for (const { recordBook } of candidates) count.set(recordBook, (count.get(recordBook) ?? 0) + 1);
  return candidates.filter(({ recordBook }) => /^\d{7}$/.test(recordBook) && count.get(recordBook) === 1);
}

export function canSelectEnrollment(current: Enrollment[], student: Enrollment) {
  return current.length < maxSessionStudents || current.some((entry) => entry.userId === student.userId);
}

type SessionAttempt = SessionStatistics["attempts"][number];
export type SessionLearner = StudentGroupMember & { attempt?: SessionAttempt };

export function sessionLearners(students: StudentGroupMember[], attempts: SessionAttempt[]) {
  const rows = new Map<bigint, SessionLearner>();
  const byStudent = new Map(attempts.map((attempt) => [attempt.userId, attempt]));
  for (const student of students) {
    const current = rows.get(student.userId);
    const group = byStudent.get(student.userId)?.groupCode;
    if (!current || (group && group !== current.groupCode && group === student.groupCode)) {
      rows.set(student.userId, { ...student });
    }
  }
  for (const attempt of attempts) {
    const row = rows.get(attempt.userId);
    rows.set(attempt.userId, {
      userId: attempt.userId,
      fullName: row?.fullName || `Студент · ID ${attempt.userId}`,
      groupCode: attempt.groupCode || row?.groupCode || "",
      recordBook: row && (!attempt.groupCode || row.groupCode === attempt.groupCode) ? row.recordBook : "",
      attempt,
    });
  }
  return [...rows.values()].sort(
    (a, b) =>
      a.groupCode.localeCompare(b.groupCode, "ru") || a.fullName.localeCompare(b.fullName, "ru"),
  );
}
