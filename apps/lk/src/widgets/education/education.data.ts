import { UserStudentAbsenceReason, UserStudentAttendanceStatus, UserStudentFaculty } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { educationFacultyLabels } from "./education.catalog";
import { isMissed } from "./education.fn";
import type { Lesson, StudentRow } from "./education.types";

const demoSubjects = ["Анатомия человека", "Физиология", "Биохимия", "Гистология", "Медицинская информатика"];
const demoNames = ["Александрова Мария", "Белов Иван", "Васильева Анна", "Громов Михаил", "Демидова Елена", "Егоров Артём", "Жукова София", "Захаров Павел", "Ильина Дарья", "Козлов Никита", "Лебедева Полина", "Морозов Андрей"];
const demoFaculties = [UserStudentFaculty.MEDICAL, UserStudentFaculty.MEDICAL, UserStudentFaculty.PEDIATRIC, UserStudentFaculty.MEDICAL, UserStudentFaculty.DENTISTRY, UserStudentFaculty.PEDIATRIC, UserStudentFaculty.PHARMACY, UserStudentFaculty.MEDICAL, UserStudentFaculty.MGF, UserStudentFaculty.DENTISTRY, UserStudentFaculty.PHARMACY, UserStudentFaculty.MEDICAL];
const demoTeachers = ["доц. Соколова Н. А.", "проф. Иванов П. В.", "доц. Ким Е. С."];
const absenceReasons = [UserStudentAbsenceReason.ILLNESS, UserStudentAbsenceReason.FAMILY, UserStudentAbsenceReason.UNIVERSITY_EVENT, UserStudentAbsenceReason.TRANSPORT, UserStudentAbsenceReason.UNEXCUSED, UserStudentAbsenceReason.OTHER];

function createDemoStudents(now = new Date()): StudentRow[] {
  const schoolYearStart = now.getMonth() < 7 ? now.getFullYear() - 1 : now.getFullYear();
  const semesterStart = new Date(schoolYearStart, 8, 1);
  return demoNames.map((name, studentIndex) => {
    const facultyCode = demoFaculties[studentIndex];
    const records: Lesson[] = [];
    demoSubjects.forEach((subject, subjectIndex) => {
      for (let week = 0; week < 13; week++) {
        const date = new Date(semesterStart.getTime() + (week * 7 + subjectIndex) * 86400000);
        if (date > now) continue;
        const hash = (studentIndex * 13 + subjectIndex * 7 + week * 5) % 23;
        const attendance = hash < 2 ? UserStudentAttendanceStatus.ABSENT : hash < 4 ? UserStudentAttendanceStatus.EXCUSED : hash < 6 ? UserStudentAttendanceStatus.LATE : UserStudentAttendanceStatus.PRESENT;
        const grade = attendance === UserStudentAttendanceStatus.PRESENT && hash % 3 !== 0 ? 2 + ((studentIndex + subjectIndex + week) % 4) : 0;
        records.push({ subject, teacher: demoTeachers[subjectIndex % demoTeachers.length], semester: `${schoolYearStart}/${schoolYearStart + 1}, осень`, date, grade, attendance, reason: isMissed(attendance) ? absenceReasons[(studentIndex + subjectIndex + week) % absenceReasons.length] : UserStudentAbsenceReason.UNSPECIFIED, note: "" });
      }
    });
    const facultyCodePrefix = String(facultyCode).padStart(2, "0");
    return { id: `demo-${studentIndex}`, name, facultyCode, faculty: educationFacultyLabels[facultyCode] ?? "Факультет не указан", group: `${facultyCodePrefix}-06${studentIndex % 3 + 1}`, recordBook: `${facultyCodePrefix}24${String(studentIndex + 1).padStart(3, "0")}`, records };
  });
}

export const demoStudents = createDemoStudents();
