import { UserStudentCourse, UserStudentFaculty } from "@fesmu/contract/mdm/enum/user.enum_pb";

export const educationFacultyLabels: Partial<Record<UserStudentFaculty, string>> = {
  [UserStudentFaculty.MEDICAL]: "Лечебный факультет",
  [UserStudentFaculty.MEDICAL_BIOCHEMISTRY]: "Факультет фармации и биомедицины",
  [UserStudentFaculty.PEDIATRIC]: "Педиатрический факультет",
  [UserStudentFaculty.DENTISTRY]: "Стоматологический факультет",
  [UserStudentFaculty.PHARMACY]: "Фармацевтический факультет",
  [UserStudentFaculty.CLINICAL_PSYCHOLOGY]: "Медико-гуманитарный факультет",
  [UserStudentFaculty.SOCIAL_WORK_FULL_TIME]: "Медико-гуманитарный факультет",
  [UserStudentFaculty.SOCIAL_WORK_DISTANCE]: "Медико-гуманитарный факультет",
  [UserStudentFaculty.COLLEGE_PHARMACY]: "Медико-фармацевтический колледж",
  [UserStudentFaculty.COLLEGE_PREVENTIVE_DENTISTRY]: "Медико-фармацевтический колледж",
  [UserStudentFaculty.COLLEGE_ORTHOPEDIC_DENTISTRY]: "Медико-фармацевтический колледж",
  [UserStudentFaculty.MGF]: "Медико-гуманитарный факультет",
};

export const educationProgramLabels: Partial<Record<UserStudentFaculty, string>> = {
  [UserStudentFaculty.MEDICAL]: "31.05.01 Лечебное дело",
  [UserStudentFaculty.MEDICAL_BIOCHEMISTRY]: "30.05.01 Медицинская биохимия",
  [UserStudentFaculty.PEDIATRIC]: "31.05.02 Педиатрия",
  [UserStudentFaculty.DENTISTRY]: "31.05.03 Стоматология",
  [UserStudentFaculty.PHARMACY]: "33.05.01 Фармация",
  [UserStudentFaculty.CLINICAL_PSYCHOLOGY]: "37.05.01 Клиническая психология",
  [UserStudentFaculty.SOCIAL_WORK_FULL_TIME]: "39.03.02 Социальная работа (очное)",
  [UserStudentFaculty.SOCIAL_WORK_DISTANCE]: "39.03.02 Социальная работа (заочное)",
  [UserStudentFaculty.COLLEGE_PHARMACY]: "33.02.01 Фармация",
  [UserStudentFaculty.COLLEGE_PREVENTIVE_DENTISTRY]: "31.02.06 Стоматология профилактическая",
  [UserStudentFaculty.COLLEGE_ORTHOPEDIC_DENTISTRY]: "31.02.05 Стоматология ортопедическая",
  [UserStudentFaculty.MGF]: "34.03.02 Сестринское дело очно-заочное",
};

export const educationSpecialtyOptions: { facultyCode: UserStudentFaculty; label: string }[] =
  Object.entries(educationProgramLabels).flatMap(([value, label]) =>
    label ? [{ facultyCode: Number(value) as UserStudentFaculty, label }] : [],
  );

export const educationFacultyOptionLabels: Partial<Record<UserStudentFaculty, string>> =
  Object.fromEntries(
    Object.entries(educationFacultyLabels).map(([value, faculty]) => {
      const code = Number(value) as UserStudentFaculty;
      return [
        code,
        `${faculty} · ${educationProgramLabels[code] ?? "Программа не указана"} (${code})`,
      ];
    }),
  );

export const educationFacultyOptions = Object.entries(educationFacultyOptionLabels).map(
  ([value, label]) => ({
    value: Number(value) as UserStudentFaculty,
    label: label ?? "Факультет",
  }),
);

const coursesOneToFive = [
  UserStudentCourse.FIRST,
  UserStudentCourse.SECOND,
  UserStudentCourse.THIRD,
  UserStudentCourse.FOURTH,
  UserStudentCourse.FIFTH,
] as const;
const coursesOneToSix = [...coursesOneToFive, UserStudentCourse.SIXTH] as const;
const coursesOneToFour = coursesOneToFive.slice(0, 4);
const coursesOneToTwo = coursesOneToFive.slice(0, 2);

// Course ranges follow the registered programs; MDM derives the same range from record-book codes.
export const educationCoursesByFaculty: Partial<
  Record<UserStudentFaculty, readonly UserStudentCourse[]>
> = {
  [UserStudentFaculty.MEDICAL]: coursesOneToSix,
  [UserStudentFaculty.MEDICAL_BIOCHEMISTRY]: coursesOneToSix,
  [UserStudentFaculty.PEDIATRIC]: coursesOneToSix,
  [UserStudentFaculty.DENTISTRY]: coursesOneToFive,
  [UserStudentFaculty.PHARMACY]: coursesOneToSix,
  [UserStudentFaculty.CLINICAL_PSYCHOLOGY]: coursesOneToSix,
  [UserStudentFaculty.SOCIAL_WORK_FULL_TIME]: coursesOneToFour,
  [UserStudentFaculty.SOCIAL_WORK_DISTANCE]: coursesOneToFive,
  [UserStudentFaculty.COLLEGE_PHARMACY]: coursesOneToTwo,
  [UserStudentFaculty.COLLEGE_PREVENTIVE_DENTISTRY]: coursesOneToTwo,
  [UserStudentFaculty.COLLEGE_ORTHOPEDIC_DENTISTRY]: coursesOneToTwo,
  [UserStudentFaculty.MGF]: coursesOneToFour,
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
