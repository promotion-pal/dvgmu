import { UserStudentCourse, UserStudentFaculty } from "@fesmu/contract/mdm/enum/user.enum_pb";

export const educationFacultyLabels: Partial<Record<UserStudentFaculty, string>> = {
  [UserStudentFaculty.MEDICAL]: "Лечебный факультет",
  [UserStudentFaculty.PEDIATRIC]: "Педиатрический факультет",
  [UserStudentFaculty.DENTISTRY]: "Стоматологический факультет",
  [UserStudentFaculty.PHARMACY]: "Фармацевтический факультет",
  [UserStudentFaculty.MGF]: "Медико-гуманитарный факультет",
};

export const educationFacultyOptions = Object.entries(educationFacultyLabels).map(([value, label]) => ({
  value: Number(value) as UserStudentFaculty,
  label: label ?? "Факультет",
}));

const coursesOneToFive = [
  UserStudentCourse.FIRST,
  UserStudentCourse.SECOND,
  UserStudentCourse.THIRD,
  UserStudentCourse.FOURTH,
  UserStudentCourse.FIFTH,
] as const;
const coursesOneToSix = [...coursesOneToFive, UserStudentCourse.SIXTH] as const;

// Course ranges follow the registered programs; MDM derives the same range from record-book codes.
export const educationCoursesByFaculty: Partial<Record<UserStudentFaculty, readonly UserStudentCourse[]>> = {
  [UserStudentFaculty.MEDICAL]: coursesOneToSix,
  [UserStudentFaculty.PEDIATRIC]: coursesOneToSix,
  [UserStudentFaculty.DENTISTRY]: coursesOneToFive,
  [UserStudentFaculty.PHARMACY]: coursesOneToFive,
  [UserStudentFaculty.MGF]: coursesOneToSix,
};

export function educationCourseTitle(course: UserStudentCourse): string {
  const labels: Partial<Record<UserStudentCourse, string>> = {
    [UserStudentCourse.FIRST]: "1 курс",
    [UserStudentCourse.SECOND]: "2 курс",
    [UserStudentCourse.THIRD]: "3 курс",
    [UserStudentCourse.FOURTH]: "4 курс",
    [UserStudentCourse.FIFTH]: "5 курс",
    [UserStudentCourse.SIXTH]: "6 курс",
  };
  return labels[course] ?? "Курс не указан";
}
