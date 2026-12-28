import { FormFieldType, TaskTitleMode, type FormField, type TaskBasicFields } from "@fesmu/contract/tasks/entity/service_form_pb";
import { defaultTitleLabel } from "@/features/tasks/task-basic-fields";

export function titleProblem(value: TaskBasicFields, fields: FormField[]) {
  if (value.titleMode !== TaskTitleMode.TEMPLATE) return "";
  if (value.titleParts.some(p => p.fieldCode && !fields.some(f =>
    f.code === p.fieldCode && f.type !== FormFieldType.ATTACHMENT))) {
    return "Поле из шаблона темы удалено или стало вложением. Замените его или уберите из темы.";
  }
  if (!value.titleParts.some(p => p.fieldCode)) return "Добавьте хотя бы одно поле формы в шаблон темы.";
  if (value.titleParts.some(p => !p.fieldCode && !p.text.trim())) return "Заполните или удалите пустой фрагмент темы.";
  return "";
}

export function previewTitle(value: TaskBasicFields, fields: FormField[], name: string, confidential: boolean, room?: {code: string; name?: string}) {
  if (confidential) return "Конфиденциальное обращение";
  if (value.titleMode === TaskTitleMode.SERVICE) return name;
  if (value.titleMode === TaskTitleMode.MANUAL) return value.titleLabel.trim() || defaultTitleLabel;
  return value.titleParts.map(part => {
    if (!part.fieldCode) return part.text.trim();
    const field = fields.find(f => f.code === part.fieldCode);
    if (field?.type === FormFieldType.ROOM && room?.code === field.code && room.name) return room.name;
    return "{" + (field?.name || "Выберите поле") + "}";
  }).join(" ");
}
