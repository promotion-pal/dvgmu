export type DepartmentOption = { value: number; label: string };

export const DEPARTMENT_LABEL: Record<number, string> = {};
export let DEPARTMENT_OPTIONS: DepartmentOption[] = [];
export let DEPARTMENT_FILTER_OPTIONS: (DepartmentOption & { legacy: boolean })[] = [];
export let TEACHING_DEPARTMENT_OPTIONS: DepartmentOption[] = [];
export let TEACHING_DEPARTMENT_FILTER_OPTIONS: DepartmentOption[] = [];

export function setScheduleDepartments(departments: readonly { id: bigint; name: string }[]) {
  const options = departments
    .map(({ id, name }) => ({ value: Number(id), label: name.trim() }))
    .filter(({ value, label }) => Number.isSafeInteger(value) && value > 0 && label)
    .sort((a, b) => a.label.localeCompare(b.label, "ru"));
  for (const key of Object.keys(DEPARTMENT_LABEL)) delete DEPARTMENT_LABEL[Number(key)];
  for (const option of options) DEPARTMENT_LABEL[option.value] = option.label;
  DEPARTMENT_OPTIONS = options;
  DEPARTMENT_FILTER_OPTIONS = options.map((option) => ({ ...option, legacy: false }));
  TEACHING_DEPARTMENT_OPTIONS = options.filter(({ label }) => /кафедр/i.test(label));
  TEACHING_DEPARTMENT_FILTER_OPTIONS = TEACHING_DEPARTMENT_OPTIONS;
}

export function departmentOptionLabel(id: number) {
  return DEPARTMENT_LABEL[id] ?? `Подразделение ${id}`;
}

export function teachingDepartmentChoices(currentId?: number) {
  if (!currentId || TEACHING_DEPARTMENT_OPTIONS.some(({ value }) => value === currentId)) return TEACHING_DEPARTMENT_OPTIONS;
  const current = TEACHING_DEPARTMENT_FILTER_OPTIONS.find(({ value }) => value === currentId);
  return current ? [current, ...TEACHING_DEPARTMENT_OPTIONS] : TEACHING_DEPARTMENT_OPTIONS;
}

export function teachingDepartmentLabel(id: number) {
  return DEPARTMENT_LABEL[id] ?? `Кафедра ${id}`;
}
