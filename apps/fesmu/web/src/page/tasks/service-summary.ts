import { ServiceRoomMode } from "@fesmu/contract/tasks/service/service_settings_service_pb";
import {
  FormFieldType,
  TaskTitleMode,
  type FormField,
  type TaskBasicFields,
} from "@fesmu/contract/tasks/entity/service_form_pb";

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

export function formSummary(
  basic: TaskBasicFields | undefined,
  confidential: boolean,
  fields: FormField[],
  descriptionRequired: boolean,
  roomMode?: ServiceRoomMode,
) {
  const title = !confidential && (!basic || basic.titleMode === TaskTitleMode.MANUAL);
  const description = !basic?.descriptionHidden;
  const total = fields.length + Number(title) + Number(description);
  if (!total) return "Заявку можно отправить без заполнения полей.";
  const roomRequired = roomMode === ServiceRoomMode.ANY || roomMode === ServiceRoomMode.SELECTED;
  const required =
    fields.filter((field) => field.required || (roomRequired && field.type === FormFieldType.ROOM)).length +
    Number(title) +
    Number(description && descriptionRequired);
  const noun = new Intl.PluralRules("ru").select(total);
  const count = `${total} ${noun === "one" ? "поле" : noun === "few" ? "поля" : "полей"}`;
  if (total === 1) return required ? "Заявителю нужно заполнить одно поле." : "В форме одно необязательное поле.";
  if (!required) return `В форме ${count}. Все поля можно пропустить.`;
  if (required === total) return `Заявителю нужно заполнить все ${count}.`;
  return `Заявителю нужно заполнить ${required} из ${total} полей.`;
}
