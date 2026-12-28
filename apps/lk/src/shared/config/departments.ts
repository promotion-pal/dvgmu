import { UserEmployeeDepartment } from "@fesmu/contract/mdm/enum/user.enum_pb";

export const DEPARTMENT_LABEL: Partial<Record<UserEmployeeDepartment, string>> = {
  [UserEmployeeDepartment.UNSPECIFIED]: "Не указано",
  [UserEmployeeDepartment.IT]: "ИТ-отдел",
};

export function departmentOptionLabel(id: UserEmployeeDepartment) {
  return DEPARTMENT_LABEL[id] ?? `Подразделение ${id}`;
}

export const DEPARTMENT_OPTIONS = [
  { value: UserEmployeeDepartment.IT, label: "ИТ-отдел" },
];
export const DEPARTMENT_FILTER_OPTIONS = DEPARTMENT_OPTIONS;
export const TEACHING_DEPARTMENT_OPTIONS: typeof DEPARTMENT_OPTIONS = [];
export const TEACHING_DEPARTMENT_FILTER_OPTIONS: typeof DEPARTMENT_OPTIONS = [];
export function teachingDepartmentLabel(id: number) {
  return departmentOptionLabel(id as UserEmployeeDepartment);
}
