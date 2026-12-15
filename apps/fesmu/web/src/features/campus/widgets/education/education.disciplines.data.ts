import { UserStudentFaculty } from "@fesmu/contract/mdm/enum/user.enum_pb";

export type EducationDiscipline = {
  facultyCode: UserStudentFaculty;
  course: number;
  semester: number;
  subject: string;
};

// Match curriculum entries to MDM student courses; only medical and pediatric
// use the same course numbering as the source curriculum.
function course(
  facultyCode: UserStudentFaculty,
  curriculumCourse: number,
  subjects: string[],
): EducationDiscipline[] {
  const offset =
    facultyCode === UserStudentFaculty.MEDICAL || facultyCode === UserStudentFaculty.PEDIATRIC
      ? 0
      : -1;
  const course = Math.max(1, curriculumCourse + offset);
  return subjects.map((subject) => ({ facultyCode, course, semester: course * 2 - 1, subject }));
}

// Transcribed from the winter curriculum document (columns 1/1 … 6/11).
export const educationDisciplineCatalog: EducationDiscipline[] = [
  ...course(UserStudentFaculty.MEDICAL, 1, ["Основы общего ухода за больными"]),
  ...course(UserStudentFaculty.MEDICAL, 2, ["Анатомия", "Гистология, эмбриология, цитология"]),
  ...course(UserStudentFaculty.MEDICAL, 3, ["Микробиология, вирусология", "Гигиена"]),
  ...course(UserStudentFaculty.MEDICAL, 4, ["Топографическая анатомия и оперативная хирургия"]),
  ...course(UserStudentFaculty.MEDICAL, 5, [
    "Психиатрия, медицинская психология",
    "Общественное здоровье и здравоохранение, экономика здравоохранения",
  ]),
  ...course(UserStudentFaculty.MEDICAL, 6, [
    "Судебная медицина",
    "Поликлиническая терапия",
    "Госпитальная хирургия",
    "Безопасность жизнедеятельности",
  ]),

  ...course(UserStudentFaculty.MEDICAL_BIOCHEMISTRY, 1, ["Медицинская биохимия"]),
  ...course(UserStudentFaculty.MEDICAL_BIOCHEMISTRY, 2, ["Неорганическая химия"]),
  ...course(UserStudentFaculty.MEDICAL_BIOCHEMISTRY, 3, [
    "Теория вероятности и математическая статистика",
    "Информатика, медицинская информатика",
  ]),
  ...course(UserStudentFaculty.MEDICAL_BIOCHEMISTRY, 4, [
    "Общая генетика",
    "Микробиология, вирусология",
  ]),
  ...course(UserStudentFaculty.MEDICAL_BIOCHEMISTRY, 5, ["Общая и медицинская биофизика"]),
  ...course(UserStudentFaculty.MEDICAL_BIOCHEMISTRY, 6, [
    "Гигиена и экология человека",
    "Введение в судебно-медицинскую экспертизу",
    "Клиническая лабораторная диагностика: лабораторная аналитика. Менеджмент качества. Клиническая диагностика",
    "Медицинские технологии",
  ]),

  ...course(UserStudentFaculty.PEDIATRIC, 1, ["Основы общего ухода за больными"]),
  ...course(UserStudentFaculty.PEDIATRIC, 2, ["Анатомия", "Гистология, эмбриология, цитология"]),
  ...course(UserStudentFaculty.PEDIATRIC, 3, [
    "Микробиология, вирусология",
    "Пропедевтика внутренних болезней",
    "Гигиена",
    "Общая хирургия",
  ]),
  ...course(UserStudentFaculty.PEDIATRIC, 4, [
    "Факультетская хирургия",
    "Топографическая анатомия и оперативная хирургия",
  ]),
  ...course(UserStudentFaculty.PEDIATRIC, 5, [
    "Психиатрия, медицинская психология",
    "Госпитальная терапия",
    "Инфекционные болезни",
  ]),
  ...course(UserStudentFaculty.PEDIATRIC, 6, [
    "Детская хирургия",
    "Госпитальная педиатрия",
    "Инфекционные болезни у детей",
    "Поликлиническая и неотложная педиатрия",
  ]),

  ...course(UserStudentFaculty.DENTISTRY, 1, ["Биоорганическая химия", "Биология"]),
  ...course(UserStudentFaculty.DENTISTRY, 2, ["Биологическая химия", "Физиология"]),
  ...course(UserStudentFaculty.DENTISTRY, 3, ["Безопасность жизнедеятельности"]),
  ...course(UserStudentFaculty.DENTISTRY, 4, ["Внутренние болезни", "Хирургическая стоматология"]),
  ...course(UserStudentFaculty.DENTISTRY, 5, [
    "Детская стоматология",
    "Ортодонтия и детское протезирование",
  ]),

  ...course(UserStudentFaculty.PHARMACY, 1, ["Фармация"]),
  ...course(UserStudentFaculty.PHARMACY, 2, ["Латинский язык", "Биология"]),
  ...course(UserStudentFaculty.PHARMACY, 3, ["Физическая и коллоидная химия", "Микробиология"]),
  ...course(UserStudentFaculty.PHARMACY, 4, ["Патология", "Биологическая химия"]),
  ...course(UserStudentFaculty.PHARMACY, 5, ["Фармакология", "Фармакогнозия"]),
  ...course(UserStudentFaculty.PHARMACY, 6, [
    "Фармацевтическая химия",
    "Фармацевтическая технология",
    "Управление и экономика фармации",
  ]),

  ...course(UserStudentFaculty.CLINICAL_PSYCHOLOGY, 2, [
    "Латинский язык",
    "Анатомия центральной нервной системы",
  ]),
  ...course(UserStudentFaculty.CLINICAL_PSYCHOLOGY, 3, [
    "Психофизиология",
    "Социальная психология",
    "Психология развития и возрастная психология",
    "Д/в: Практикум по профориентологии",
    "Д/в: Психология конфликтного поведения",
  ]),
  ...course(UserStudentFaculty.CLINICAL_PSYCHOLOGY, 4, [
    "Неврология",
    "Психиатрия",
    "Экспериментальная психология",
    "Супервизии",
  ]),
  ...course(UserStudentFaculty.CLINICAL_PSYCHOLOGY, 5, [
    "Психология здоровья",
    "Клиническая психодиагностика",
    "Психосоматика",
    "Психологическое консультирование",
  ]),
  ...course(UserStudentFaculty.CLINICAL_PSYCHOLOGY, 6, [
    "Нейропсихологическая реабилитация и восстановление психических функций",
    "Спецпрактикум по методам экспертной оценки в клинической психологии",
  ]),

  ...course(UserStudentFaculty.SOCIAL_WORK_FULL_TIME, 2, [
    "Математика",
    "Информатика",
    "Социальная демография и этнография",
  ]),
  ...course(UserStudentFaculty.SOCIAL_WORK_FULL_TIME, 3, [
    "Социология социальной работы",
    "Экономические основы социальной работы",
    "Социальное служение",
    "Д/в: Основы консультирования в социальной работе",
    "Д/в: Социальная безопасность",
    "Д/в: Организация добровольческой (волонтерской) деятельности и взаимодействия с социально ориентированными НКО",
    "Д/в: Арт-терапия в медицинских учреждениях",
  ]),
  ...course(UserStudentFaculty.SOCIAL_WORK_FULL_TIME, 4, [
    "Социальная педагогика",
    "Психология социальной работы",
    "Психолого-педагогические технологии социальной работы в учреждениях здравоохранения",
  ]),
  ...course(UserStudentFaculty.SOCIAL_WORK_FULL_TIME, 5, [
    "Управление в социальной работе",
    "Социальная работа в организациях и учреждениях различных профилей, организационно-правовых форм и форм собственности",
    "Профилактика и коррекция профессионального выгорания социальных работников в учреждениях здравоохранения",
    "Д/в: Фандрайзинг",
    "Д/в: Современные технологии социальной работы в здравоохранении",
  ]),

  ...course(UserStudentFaculty.SOCIAL_WORK_DISTANCE, 1, ["Математика", "Информатика"]),
  ...course(UserStudentFaculty.SOCIAL_WORK_DISTANCE, 2, [
    "Экономические основы социальной работы",
    "Основы консультирования в социальной работе",
  ]),
  ...course(UserStudentFaculty.SOCIAL_WORK_DISTANCE, 3, [
    "Социальная педагогика",
    "Социальное служение",
  ]),
  ...course(UserStudentFaculty.SOCIAL_WORK_DISTANCE, 4, [
    "Психология социальной работы",
    "Психолого-педагогические технологии в социальной работе",
    "Управление в социальной работе",
    "Фандрайзинг",
  ]),
  ...course(UserStudentFaculty.SOCIAL_WORK_DISTANCE, 5, [
    "Социально-медицинские технологии социальной работы в учреждениях здравоохранения",
    "Профилактика и коррекция профессионального выгорания социальных работников в учреждениях здравоохранения",
  ]),

  // The source lists 34.03.01; the portal's existing MDM faculty code 71 is labeled 34.03.02.
  ...course(UserStudentFaculty.MGF, 2, ["Психология в профессиональной деятельности"]),
  ...course(UserStudentFaculty.MGF, 3, [
    "Сестринское дело в терапии",
    "Сестринское дело в хирургии",
    "Сестринское дело в педиатрии",
  ]),
  ...course(UserStudentFaculty.MGF, 4, ["Педагогика с методикой преподавания"]),

  ...course(UserStudentFaculty.COLLEGE_PHARMACY, 2, [
    "Основы латинского языка с медицинской терминологией",
    "Общая и неорганическая химия",
  ]),
  ...course(UserStudentFaculty.COLLEGE_PHARMACY, 3, [
    "Технология изготовления лекарственных форм",
    "Лекарствоведение с основами фармакологии",
  ]),
  ...course(UserStudentFaculty.COLLEGE_ORTHOPEDIC_DENTISTRY, 3, [
    "Изготовление несъёмных и бюгельных протезов",
  ]),
  ...course(UserStudentFaculty.COLLEGE_PREVENTIVE_DENTISTRY, 3, [
    "Профессиональная гигиена полости рта",
  ]),
];
