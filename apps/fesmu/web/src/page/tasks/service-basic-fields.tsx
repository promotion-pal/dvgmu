import type { ReactNode } from "react";
import { previewTitle, titleProblem } from "./service-title";
import { create } from "@bufbuild/protobuf";
import {
  FormFieldType, TaskTitleMode, TaskTitlePartSchema,
  type FormField, type TaskBasicFields, type TaskTitlePart,
} from "@fesmu/contract/tasks/entity/service_form_pb";
import { Trash2Icon } from "lucide-react";
import { defaultDescriptionLabel, defaultTitleLabel } from "@/features/tasks/task-basic-fields";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { dictionaryCard, selectClass } from "./dictionary-shared";

const labelClass = "grid min-w-0 gap-1.5 text-sm font-medium";
const hintClass = "text-sm text-muted-foreground";

type Props = {
  action?: ReactNode;
  value: TaskBasicFields;
  onChange: (value: TaskBasicFields) => void;
  fields: FormField[];
  confidential: boolean;
  required: boolean;
  onRequired: (required: boolean) => void;
};

export function ServiceBasicFields({ action, value, onChange, fields, confidential, required, onRequired }: Props) {
  const update = (patch: Partial<TaskBasicFields>) => onChange({ ...value, ...patch });
  const available = fields.filter(f => f.type !== FormFieldType.ATTACHMENT);
  const parts = value.titleParts;
  const replace = (index: number, patch: Partial<TaskTitlePart>) =>
    update({ titleParts: parts.map((p, i) => i === index ? { ...p, ...patch } : p) });
  const problem = titleProblem(value, fields);
  function captions(title: boolean) {
    const label = title ? "titleLabel" : "descriptionLabel";
    const hint = title ? "titleHint" : "descriptionHint";
    return (
      <div className="grid gap-3 @min-[45rem]/page:grid-cols-2">
        <label className={labelClass}>{title ? "Название поля темы" : "Название поля описания"}
          <Input maxLength={150} value={value[label]} placeholder={title ? defaultTitleLabel : defaultDescriptionLabel}
            onChange={e => update({ [label]: e.target.value })} />
        </label>
        <label className={labelClass}>{title ? "Подсказка для темы" : "Подсказка для описания"}
          <Input maxLength={150} value={value[hint]} placeholder={title ? "Например, компьютер не включается" : "Например, укажите, когда возникла проблема"}
            onChange={e => update({ [hint]: e.target.value })} />
        </label>
      </div>
    );
  }
  return (
    <section className={dictionaryCard + " grid gap-4"} aria-labelledby="task-service-fields">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-semibold" id="task-service-fields">Основные поля</h2>
        {action}
      </div>
      {confidential ? <p className={hintClass}>Для конфиденциальных обращений тема всегда «Конфиденциальное обращение».</p> : <>
        <label className={labelClass}>Тема заявки
          <select className={selectClass} value={value.titleMode} onChange={e => update({ titleMode: Number(e.target.value) })}>
            <option value={TaskTitleMode.MANUAL}>Вводит заявитель</option>
            <option value={TaskTitleMode.SERVICE}>Название услуги</option>
            <option value={TaskTitleMode.TEMPLATE}>По шаблону из полей формы</option>
          </select>
        </label>
        {value.titleMode === TaskTitleMode.MANUAL && captions(true)}
        {value.titleMode === TaskTitleMode.SERVICE && <p className={hintClass}>Тема совпадёт с названием услуги. Заявителю не придётся её вводить.</p>}
        {value.titleMode === TaskTitleMode.TEMPLATE && <>
          <p className={hintClass}>Добавьте текст и поля в нужном порядке. Между частями появятся пробелы. Тема видна в списках и уведомлениях, поэтому не включайте личные данные.</p>
          {parts.map((part, i) => (
            <div key={i} className="flex min-w-0 items-center gap-2">
              {part.fieldCode ? (
                <select className={selectClass + " min-w-0 flex-1"} aria-label={`Поле темы ${i+1}`}
                  value={part.fieldCode} onChange={e => replace(i, { fieldCode: e.target.value })}>
                  {!available.some(f => f.code === part.fieldCode) && <option value={part.fieldCode} disabled>Поле недоступно</option>}
                  {available.map((f, index) => <option key={f.code} value={f.code}>{f.name || "Поле " + (index + 1)}</option>)}
                </select>
              ) : (
                <Input className="min-w-0 flex-1" aria-label={`Текст темы ${i+1}`} placeholder="Например, аудитория" maxLength={150}
                  value={part.text} onChange={e => replace(i, { text: e.target.value })} />
              )}
              <Button type="button" size="icon" variant="ghost" aria-label={`Удалить часть темы ${i+1}`}
                onClick={() => update({ titleParts: parts.filter((_, n) => n !== i) })}><Trash2Icon /></Button>
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => update({ titleParts: [...parts, create(TaskTitlePartSchema)] })}>Добавить текст</Button>
            <Button type="button" variant="outline" disabled={!available.length}
              onClick={() => update({ titleParts: [...parts, create(TaskTitlePartSchema, { fieldCode: available[0].code })] })}>Вставить поле</Button>
          </div>
          {!available.length && <p className={hintClass}>Сначала добавьте ниже поле формы любого типа, кроме вложения.</p>}
          {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : (
            <div className="rounded-xl bg-muted p-3 wrap-anywhere">
              <p className="font-medium">{previewTitle(value, fields, "", false)}</p>
              <p className={hintClass}>Пустые ответы пропускаются. Если тема пустая, используется название услуги. Темы длиннее 150 символов сокращаются.</p>
            </div>
          )}
        </>}
      </>}
      <label className={labelClass}>Описание заявки
        <select className={selectClass} value={value.descriptionHidden ? "hidden" : required ? "required" : "optional"}
          onChange={e => {
            update({ descriptionHidden: e.target.value === "hidden" });
            onRequired(e.target.value === "required");
          }}>
          <option value="optional">Необязательное</option>
          <option value="required">Обязательное</option>
          <option value="hidden">Скрыто</option>
        </select>
      </label>
      {!value.descriptionHidden && captions(false)}
    </section>
  );
}
