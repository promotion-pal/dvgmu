import { UserDormitoryBuilding, UserEmployeeDepartment, UserEmployeeStatus, UserRole, UserStudentEducationForm } from "@fesmu/contract/mdm/enum/user.enum_pb";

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
  employeeDepartment: UserEmployeeDepartment;
  employeeStatus: UserEmployeeStatus;
  employeePosition: string;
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
