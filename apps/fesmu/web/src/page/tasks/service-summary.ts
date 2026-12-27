import { defaultTitleLabel, defaultDescriptionLabel } from "@/features/tasks/task-basic-fields";
import { TaskTitleMode, type FormField, type TaskBasicFields } from "@fesmu/contract/tasks/entity/service_form_pb";

export const audiences = {
  all: "Все пользователи портала",
  student: "Студенты",
  staff: "Сотрудники",
  teacher: "Преподаватели",
};
export const sections = {
  info: "Название и доступ",
  form: "Форма заявки",
  routes: "Кто обрабатывает заявки",
  process: "Как проходит заявка",
  deadline: "Срок и уведомления",
  result: "Результат и документы",
  templates: "Шаблоны документов",
  access: "Исполнители и права направления",
  stages: "Этапы обработки",
  review: "Уточнение, проверка и оспаривание",
  rooms: "Помещения",
  priority: "Правила приоритета",
};
export type Section = keyof typeof sections;

export function duration(minutes = 0) {
  if (!minutes) return "Без срока";
  if (minutes % 1440 === 0) return minutes / 1440 + " дн.";
  if (minutes % 60 === 0) return minutes / 60 + " ч";
  return minutes + " мин";
}

export function fieldsList(basic: TaskBasicFields | undefined, confidential: boolean, fields: FormField[]) {
  const names = [
    !confidential &&
      (!basic || basic.titleMode === TaskTitleMode.MANUAL) &&
      (basic?.titleLabel.trim() || defaultTitleLabel),
    !basic?.descriptionHidden && (basic?.descriptionLabel.trim() || defaultDescriptionLabel),
    ...fields.map((f) => f.name),
  ].filter(Boolean);
  return names.length
    ? names.slice(0, 4).join(", ") + (names.length > 4 ? " и ещё " + (names.length - 4) : "")
    : "Не нужно заполнять поля";
}
