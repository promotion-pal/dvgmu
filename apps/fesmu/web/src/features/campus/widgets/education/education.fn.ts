import {
  UserStudentAbsenceReason,
  UserStudentAttendanceStatus,
} from "@fesmu/contract/mdm/enum/user.enum_pb";
import type { UserFull } from "@fesmu/contract/mdm/entity/user.entity_pb";
import { educationFacultyLabels } from "./education.catalog";
import type { Lesson, StudentRow } from "./education.types";

export const attendanceLabels: Record<number, string> = {
  [UserStudentAttendanceStatus.PRESENT]: "Был на занятии",
  [UserStudentAttendanceStatus.ABSENT]: "Пропуск",
  [UserStudentAttendanceStatus.EXCUSED]: "Пропуск по уважительной причине",
  [UserStudentAttendanceStatus.LATE]: "Опоздание",
};

export const reasonLabels: Record<number, string> = {
  [UserStudentAbsenceReason.UNSPECIFIED]: "Причина не указана",
  [UserStudentAbsenceReason.ILLNESS]: "Болезнь",
  [UserStudentAbsenceReason.FAMILY]: "Семейные обстоятельства",
  [UserStudentAbsenceReason.UNIVERSITY_EVENT]: "Мероприятие университета",
  [UserStudentAbsenceReason.TRANSPORT]: "Проблемы с транспортом",
  [UserStudentAbsenceReason.UNEXCUSED]: "Без уважительной причины",
  [UserStudentAbsenceReason.OTHER]: "Другая причина",
};

export function isMissed(attendance: UserStudentAttendanceStatus): boolean {
  return (
    attendance === UserStudentAttendanceStatus.ABSENT ||
    attendance === UserStudentAttendanceStatus.EXCUSED
  );
}

export function attendanceTone(attendance: UserStudentAttendanceStatus): string {
  return attendance === UserStudentAttendanceStatus.PRESENT
    ? "bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300"
    : attendance === UserStudentAttendanceStatus.LATE
      ? "bg-amber-50 dark:bg-amber-950 text-amber-800 dark:text-amber-200"
      : "bg-rose-50 dark:bg-rose-950 text-rose-700 dark:text-rose-300";
}

export function mapStudentProfiles(profiles: UserFull[]): StudentRow[] {
  return profiles.flatMap((profile) => {
    const student = profile.student;
    if (!student) return [];

    const records: Lesson[] = student.education.map((record) => ({
      subject: record.subject,
      teacher: record.teacher,
      semester: record.semester,
      date: record.lessonDate ? new Date(Number(record.lessonDate.seconds) * 1000) : new Date(0),
      grade: record.grade,
      attendance: record.attendance,
      reason: record.absenceReason,
      note: record.note,
    }));

    return [
      {
        id: student.id.toString(),
        name:
          [profile.user?.lastName, profile.user?.firstName, profile.user?.patronymic]
            .filter(Boolean)
            .join(" ") || "ФИО не указано",
        group: student.group,
        facultyCode: student.facultyCode,
        faculty:
          (educationFacultyLabels[student.facultyCode] ?? student.faculty) || "Факультет не указан",
        recordBook: student.recordBook,
        records,
      },
    ];
  });
}

export function filterEducationStudents(
  students: StudentRow[],
  faculty: string,
  group: string,
  query: string,
): StudentRow[] {
  const normalizedQuery = query.trim().toLocaleLowerCase("ru");
  return students
    .filter((student) => faculty === "all" || String(student.facultyCode) === faculty)
    .filter((student) => group === "all" || student.group === group)
    .filter((student) => student.name.toLocaleLowerCase("ru").includes(normalizedQuery));
}

export function summarizeEducation(students: StudentRow[]) {
  const allRecords = students.flatMap((student) => student.records);
  const missed = allRecords.filter((record) => isMissed(record.attendance));
  const gradeValues = allRecords
    .map((record) => record.grade)
    .filter((grade) => grade >= 2 && grade <= 5);
  const averageGrade = gradeValues.length
    ? gradeValues.reduce((sum, grade) => sum + grade, 0) / gradeValues.length
    : 0;
  const attendedCount = allRecords.filter(
    (record) =>
      record.attendance === UserStudentAttendanceStatus.PRESENT ||
      record.attendance === UserStudentAttendanceStatus.LATE,
  ).length;
  const attendancePercent = allRecords.length
    ? Math.round((attendedCount / allRecords.length) * 100)
    : 0;
  const reasonCounts = Object.entries(reasonLabels)
    .map(([reason, label]) => ({
      reason: Number(reason),
      label,
      count: missed.filter((record) => record.reason === Number(reason)).length,
    }))
    .filter((item) => item.count > 0)
    .sort((left, right) => right.count - left.count);

  return { allRecords, missed, gradeValues, averageGrade, attendancePercent, reasonCounts };
}
