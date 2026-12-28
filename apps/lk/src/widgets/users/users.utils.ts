import { UserDormitoryBuilding, UserEmployeeStatus, UserPermission, UserRole, UserStudentEducationForm } from "@fesmu/contract/mdm/enum/user.enum_pb";

export interface CreateUserInput {
  firstName: string;
  lastName: string;
  patronymic: string;
  email: string;
  phone: string;
  birthday: string;
  role: UserRole;
  studentGroup: string;
  recordBook: string;
  educationForm: UserStudentEducationForm;
  needsDormitory: boolean;
  dormitoryBuilding: UserDormitoryBuilding;
  dormitoryRoom: string;
  employeeStatus: UserEmployeeStatus;
  employeePosition: bigint;
}

export const userRoles = [
  { value: UserRole.STUDENT, label: "Студент" },
  { value: UserRole.EMPLOYEE, label: "Сотрудник" },
  { value: UserRole.ADMIN, label: "Администратор" },
] as const;

export const dormitoryBuildings = [
  { value: UserDormitoryBuilding.USER_DORMITORY_BUILDING_2, label: "2 общежитие" },
  { value: UserDormitoryBuilding.USER_DORMITORY_BUILDING_3, label: "3 общежитие" },
  { value: UserDormitoryBuilding.USER_DORMITORY_BUILDING_4, label: "4 общежитие" },
] as const;

export const userInputClass = "mt-1 h-12 w-full rounded-lg border border-slate-300 bg-white px-4 py-3 text-base text-slate-800 outline-none transition focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15";
export const userLabelClass = "block text-sm font-medium text-slate-700";

export function userRoleLabel(role: UserRole): string {
  return userRoles.find((option) => option.value === role)?.label ?? "Неизвестная роль";
}

export const permissionOptions = [
  { value: UserPermission.TASK_READ, label: "Чтение задач" },
  { value: UserPermission.TASK_CREATE, label: "Создание задач" },
  { value: UserPermission.TASK_UPDATE, label: "Изменение задач" },
  { value: UserPermission.TASK_DELETE, label: "Удаление задач" },
  { value: UserPermission.PURCHASE_READ, label: "Просмотр закупок" },
  { value: UserPermission.PURCHASE_CREATE, label: "Создание закупок" },
  { value: UserPermission.PURCHASE_UPDATE, label: "Изменение закупок" },
  { value: UserPermission.PURCHASE_DELETE, label: "Удаление закупок" },
  { value: UserPermission.DORMITORY_MANAGE, label: "Управление дежурствами" },
  { value: UserPermission.DORMITORY_EDIT, label: "Редактирование дежурств" },
  { value: UserPermission.DORMITORY_GENERATE_DOCS, label: "Формирование документов общежития" },
  { value: UserPermission.DORMITORY_VIEW, label: "Просмотр записавшихся на дежурство" },
  { value: UserPermission.DORMITORY_REGISTER, label: "Запись на дежурство и просмотр своих записей" },
  { value: UserPermission.DORMITORY_EMPLOYEE_REGISTER, label: "Запись сотрудника на дежурство" },
  { value: UserPermission.DEAN_STUDENTS_VIEW, label: "Просмотр студентов деканата" },
  { value: UserPermission.TEST_CURRENT_MANAGE, label: "Управление текущими тестами кафедры" },
  { value: UserPermission.TEST_RESULTS_APPROVE, label: "Просмотр результатов экзаменов" },
  { value: UserPermission.TEST_MANAGE, label: "Управление всеми тестами" },
  { value: UserPermission.CLINIC_CONTENT_MANAGE, label: "Управление содержимым клиники" },
  { value: UserPermission.SCHEDULE_VIEW, label: "Просмотр расписания" },
  { value: UserPermission.SCHEDULE_PERSONAL, label: "Личное расписание сотрудника" },
  { value: UserPermission.SCHEDULE_DRAFTS, label: "Редактирование черновиков расписания" },
  { value: UserPermission.SCHEDULE_PUBLICATION, label: "Публикация расписания" },
  { value: UserPermission.SCHEDULE_CHANGES, label: "Изменения расписания" },
  { value: UserPermission.SCHEDULE_ASSIGNMENTS, label: "Назначение занятий кафедры" },
  { value: UserPermission.SCHEDULE_CATALOG, label: "Справочники расписания" },
  { value: UserPermission.SCHEDULE_REPORTS, label: "Отчёты расписания" },
  { value: UserPermission.SCHEDULE_FEEDBACK, label: "Обратная связь по расписанию" },
  { value: UserPermission.SCHEDULE_TESTING, label: "Проверка расписания" },
  { value: UserPermission.SCHEDULE_TRANSFER_REVIEW, label: "Согласование переносов расписания" },
  { value: UserPermission.FACILITIES_READ, label: "Просмотр кабинетов" },
  { value: UserPermission.FACILITIES_MANAGE, label: "Управление кабинетами" },
  { value: UserPermission.INVENTORY_READ, label: "Просмотр инвентаря" },
  { value: UserPermission.INVENTORY_MANAGE, label: "Управление инвентарём" },
] as const;

const permissionModuleGroups = [
  { label: "Задачи", values: [UserPermission.TASK_READ, UserPermission.TASK_CREATE, UserPermission.TASK_UPDATE, UserPermission.TASK_DELETE] },
  { label: "Закупки", values: [UserPermission.PURCHASE_READ, UserPermission.PURCHASE_CREATE, UserPermission.PURCHASE_UPDATE, UserPermission.PURCHASE_DELETE] },
  { label: "Общежитие", values: [UserPermission.DORMITORY_MANAGE, UserPermission.DORMITORY_EDIT, UserPermission.DORMITORY_GENERATE_DOCS, UserPermission.DORMITORY_VIEW, UserPermission.DORMITORY_REGISTER, UserPermission.DORMITORY_EMPLOYEE_REGISTER] },
  { label: "Деканат", values: [UserPermission.DEAN_STUDENTS_VIEW] },
  { label: "Тестирование", values: [UserPermission.TEST_CURRENT_MANAGE, UserPermission.TEST_RESULTS_APPROVE, UserPermission.TEST_MANAGE] },
  { label: "Клиника", values: [UserPermission.CLINIC_CONTENT_MANAGE] },
  { label: "Расписание", values: [UserPermission.SCHEDULE_VIEW, UserPermission.SCHEDULE_PERSONAL, UserPermission.SCHEDULE_DRAFTS, UserPermission.SCHEDULE_PUBLICATION, UserPermission.SCHEDULE_CHANGES, UserPermission.SCHEDULE_ASSIGNMENTS, UserPermission.SCHEDULE_CATALOG, UserPermission.SCHEDULE_REPORTS, UserPermission.SCHEDULE_FEEDBACK, UserPermission.SCHEDULE_TESTING, UserPermission.SCHEDULE_TRANSFER_REVIEW] },
  { label: "Кабинеты", values: [UserPermission.FACILITIES_READ, UserPermission.FACILITIES_MANAGE] },
  { label: "Инвентарь", values: [UserPermission.INVENTORY_READ, UserPermission.INVENTORY_MANAGE] },
] as const;

export const permissionModules = permissionModuleGroups.map(({ label, values }) => ({
  label,
  options: permissionOptions.filter((option) => (values as readonly UserPermission[]).includes(option.value)),
}));

export function userPermissionLabel(permission: UserPermission): string {
  return permissionOptions.find((option) => option.value === permission)?.label ?? "Неизвестное разрешение";
}

const transliteration: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z", и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "kh", ц: "ts", ч: "ch", ш: "sh", щ: "shch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
};

function transliterate(value: string) {
  return Array.from(value.trim().toLocaleLowerCase("ru-RU"), (character) => transliteration[character] ?? (/[a-z0-9]/.test(character) ? character : "")).join("");
}

export function suggestedFesmuEmail(lastName: string, firstName: string, patronymic: string) {
  const last = transliterate(lastName);
  const first = transliterate(firstName);
  const middle = transliterate(patronymic);
  if (!last || !first) return "";
  return `${last}_${first[0]}${middle[0] ?? ""}@fesmu.ru`;
}
