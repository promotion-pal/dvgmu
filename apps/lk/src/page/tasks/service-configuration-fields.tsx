import { roomClient } from "@/widgets/facilities/facilities.api";
import { useTaskRequest } from "@/features/tasks/use-task-request";
import type { CallOptions } from "@connectrpc/connect";
import { attachmentFormats, attachmentFormatLabel, maxTaskAttachmentBytes } from "@/features/tasks/task-attachments";
import { newCode } from "./service-code";
import { ServiceRoomMode, type GetServiceRoomsResponse } from "@fesmu/contract/tasks/service/service_settings_service_pb";
import { TaskToggleRow } from "@/features/tasks/task-toggle-row";
import { create } from "@bufbuild/protobuf";
import {
  FormAttachmentSettingsSchema,
  FormChoiceOptionSchema,
  FormChoiceSettingsSchema,
  FormFieldSchema,
  FormFieldType,
  FormFieldWidth,
  FormNumberSettingsSchema,
  FormTextSettingsSchema,
  type FormAttachmentSettings,
  type FormChoiceOption,
  type FormField,
} from "@fesmu/contract/tasks/entity/service_form_pb";
import { PlusIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { dictionaryCard, selectClass } from "./dictionary-shared";

const labelClass = "grid min-w-0 gap-1.5 text-sm font-medium";
const itemClass = "grid min-w-0 gap-3 rounded-lg border bg-background p-3";
const fieldTypes = [
  [FormFieldType.SHORT_TEXT, "Строка"],
  [FormFieldType.LONG_TEXT, "Текст"],
  [FormFieldType.NUMBER, "Число"],
  [FormFieldType.ROOM, "Помещение из справочника"],
  [FormFieldType.DATE, "Дата"],
  [FormFieldType.TIME, "Время"],
  [FormFieldType.BOOLEAN, "Да / нет"],
  [FormFieldType.SINGLE_CHOICE, "Список значений"],
  [FormFieldType.MULTIPLE_CHOICE, "Список с множественным выбором"],
  [FormFieldType.ATTACHMENT, "Вложение"],
] as const;

export function ServiceFormFields({
  roomPolicy,
  fields,
  onChange,
}: {
  roomPolicy?: GetServiceRoomsResponse;
  fields: FormField[];
  onChange: (fields: FormField[]) => void;
}) {
  function addField() {
    const lastOrder = fields.reduce((max, field) => Math.max(max, field.sortOrder), -1);
    const field = create(FormFieldSchema, {
      code: newCode("field-"),
      type: FormFieldType.SHORT_TEXT,
      required: false,
      sortOrder: Math.min(lastOrder + 1, 2147483647),
    });
    onChange([...fields, field]);
  }

  return (
    <section className={`${dictionaryCard} grid gap-3`} aria-labelledby="task-extra-fields">
      <h2 id="task-extra-fields" className="text-xl font-semibold">
        Дополнительные поля
      </h2>
      {fields.length === 0 && (
        <p className="text-sm text-muted-foreground">Дополнительных полей пока нет.</p>
      )}
      {fields.map((field, index) => (
        <FieldEditor fields={fields} roomPolicy={roomPolicy}
          key={field.code}
          field={field}
          index={index}
          onChange={(updated) =>
            onChange(fields.map((item) => (item.code === field.code ? updated : item)))
          }
          onRemove={() => onChange(fields.filter((item) => item.code !== field.code))}
        />
      ))}
      <Button variant="outline" type="button" className="w-fit" onClick={addField}>
        <PlusIcon />
        Добавить поле
      </Button>
    </section>
  );
}

function FieldEditor({
  roomPolicy,
  fields,
  field,
  index,
  onChange,
  onRemove,
}: {
  roomPolicy?: GetServiceRoomsResponse;
  fields: FormField[];
  field: FormField;
  index: number;
  onChange: (field: FormField) => void;
  onRemove: () => void;
}) {
  const { settings } = field;
  const isRoom = field.type === FormFieldType.ROOM;
  const forcedRoom = isRoom && (roomPolicy?.mode === ServiceRoomMode.ANY || roomPolicy?.mode === ServiceRoomMode.SELECTED);
  const otherRoom = fields.some(f => f !== field && f.type === FormFieldType.ROOM);
  const isText = field.type === FormFieldType.SHORT_TEXT || field.type === FormFieldType.LONG_TEXT;

  function changeType(type: FormFieldType) {
    const isChoice = type === FormFieldType.SINGLE_CHOICE || type === FormFieldType.MULTIPLE_CHOICE;
    const isText = type === FormFieldType.SHORT_TEXT || type === FormFieldType.LONG_TEXT;
    let nextSettings: FormField["settings"] = { case: undefined };
    if (isChoice) {
      nextSettings =
        settings.case === "choice"
          ? settings
          : {
              case: "choice",
              value: create(FormChoiceSettingsSchema),
            };
    } else if (isText && settings.case === "text") {
      nextSettings = settings;
    } else if (type === FormFieldType.ATTACHMENT) {
      nextSettings = {
        case: "attachment",
        value: create(FormAttachmentSettingsSchema, { maxFiles: 1, maxFileSizeBytes: BigInt(maxTaskAttachmentBytes) }),
      };
    }
    const name = type === FormFieldType.ROOM && !field.name.trim() ? "Помещение" : field.name;
    onChange({ ...field, name, type, roomTypeCodes: [], afterTimeField: "", settings: nextSettings });
  }

  return (
    <div className={itemClass} role="group" aria-label={`Поле ${index + 1}`}>
      <div className="grid gap-3 @min-[45rem]/page:grid-cols-2">
        <label className={labelClass}>
          Название поля
          <Input
            value={field.name}
            placeholder="Например, номер аудитории"
            onChange={(event) => onChange({ ...field, name: event.target.value })}
            maxLength={150}
            required
          />
        </label>
        <label className={labelClass}>
          Тип поля
          <select
            className={selectClass}
            value={field.type}
            onChange={(event) => changeType(Number(event.target.value))}
          >
            {fieldTypes.map(([type, label]) => (
              <option key={type} value={type} disabled={type === FormFieldType.ROOM && otherRoom}>
                {label}{type === FormFieldType.ROOM && otherRoom ? " (уже добавлено)" : ""}
              </option>
            ))}
          </select>
        </label>
      </div>
      {isRoom && (
        <p className="text-sm text-muted-foreground">
          Заявитель сможет выбрать одно помещение по номеру, названию или корпусу.
          {forcedRoom && " Выбор обязателен по настройкам услуги."}
          {roomPolicy?.mode === ServiceRoomMode.SELECTED && " Доступны только помещения из списка услуги."}
        </p>
      )}
      {isRoom && <RoomTypeFilter selected={field.roomTypeCodes ?? []}
        onChange={roomTypeCodes => onChange({ ...field, roomTypeCodes })} />}
      {field.type === FormFieldType.TIME && (
        <label className={labelClass}>Начало интервала
          <select className={selectClass} value={field.afterTimeField}
            onChange={e => onChange({ ...field, afterTimeField: e.target.value })}>
            <option value="">Отдельное время</option>
            {fields.filter(f => f !== field && f.type === FormFieldType.TIME && !f.afterTimeField)
              .map(f => <option key={f.code} value={f.code}>{f.name || f.code}</option>)}
          </select>
          {field.afterTimeField && <span>Окончание должно быть позже начала в тот же день.</span>}
        </label>
      )}
      {settings.case === "choice" && (
        <ChoiceEditor
          options={settings.value.options}
          onChange={(options) =>
            onChange({
              ...field,
              settings: { case: "choice", value: { ...settings.value, options } },
            })
          }
        />
      )}
      {isText && (
        <label className={labelClass}>
          Максимальная длина текста
          <Input
            type="number"
            min={1}
            max={2147483647}
            step={1}
            placeholder="Без ограничения"
            value={settings.case === "text" ? settings.value.maxLength : ""}
            onChange={({ target }) => {
              const nextSettings: FormField["settings"] = target.value === ""
                ? { case: undefined }
                : { case: "text", value: create(FormTextSettingsSchema, { maxLength: target.valueAsNumber }) };
              onChange({ ...field, settings: nextSettings });
            }}
          />
        </label>
      )}
      {field.type === FormFieldType.NUMBER && (
        <div className="grid gap-3 @min-[45rem]/page:grid-cols-2">
          {([['min', 'Минимум'], ['max', 'Максимум']] as const).map(([bound, label]) => (
            <label key={bound} className={labelClass}>
              {label}
              <Input
                type="number"
                step="any"
                placeholder="Без ограничения"
                value={(settings.case === "number" ? settings.value[bound] : undefined) ?? ""}
                onChange={({ target }) => {
                  const bounds = settings.case === "number" ? settings.value : undefined;
                  const value = create(FormNumberSettingsSchema, {
                    ...bounds,
                    [bound]: target.value === "" ? undefined : target.valueAsNumber,
                  });
                  onChange({ ...field, settings: { case: "number", value } });
                }}
              />
            </label>
          ))}
        </div>
      )}
      {settings.case === "attachment" && (
        <AttachmentEditor
          settings={settings.value}
          onChange={(value) => onChange({ ...field, settings: { case: "attachment", value } })}
        />
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="grid gap-1 text-sm font-medium">
          Ширина поля
          <select className={selectClass} value={field.width}
            onChange={event => onChange({ ...field, width: Number(event.target.value) })}>
            <option value={FormFieldWidth.AUTO}>Авто</option>
            <option value={FormFieldWidth.FULL}>Вся строка</option>
            <option value={FormFieldWidth.HALF}>Половина строки</option>
          </select>
        </label>
        <TaskToggleRow>
          <input
            type="checkbox"
            disabled={forcedRoom}
            checked={forcedRoom || !!field.required}
            onChange={(event) => onChange({ ...field, required: event.target.checked })}
          />
          Обязательное поле
        </TaskToggleRow>
        <Button type="button" variant="ghost" className="text-destructive" onClick={onRemove}>
          Удалить поле
        </Button>
      </div>
    </div>
  );
}

function AttachmentEditor({
  settings,
  onChange,
}: {
  settings: FormAttachmentSettings;
  onChange: (settings: FormAttachmentSettings) => void;
}) {
  const [formats] = useState(() => [
    ...attachmentFormats,
    ...settings.allowedMimeTypes
      .filter(type => !attachmentFormats.some(format => format.type === type))
      .map(type => ({ type, label: attachmentFormatLabel(type) })),
  ]);

  return (
    <div className="grid gap-3">
      <fieldset className="grid min-w-0 gap-2">
        <legend className="mb-1 text-sm font-medium">Какие файлы можно прикрепить?</legend>
        <div className="grid gap-1 @min-[30rem]/page:grid-cols-2">
          {formats.map(({ type, label }) => (
            <TaskToggleRow key={type} className="has-checked:bg-muted">
              <input
                type="checkbox"
                checked={settings.allowedMimeTypes.includes(type)}
                onChange={event => {
                  const types = event.target.checked
                    ? [...settings.allowedMimeTypes, type]
                    : settings.allowedMimeTypes.filter(value => value !== type);
                  onChange({ ...settings, allowedMimeTypes: types });
                }}
              />
              {label}
            </TaskToggleRow>
          ))}
        </div>
      </fieldset>
      <div className="max-w-xs">
        <label className={labelClass}>
          Максимум файлов
          <Input
            type="number"
            min={1}
            max={2147483647}
            step={1}
            required
            value={settings.maxFiles || ""}
            onChange={({ target }) => onChange({ ...settings, maxFiles: target.valueAsNumber || 0 })}
          />
        </label>
      </div>
      <p className="text-sm text-muted-foreground">
        Все файлы в заявке вместе могут занимать до 5 МБ.
      </p>
    </div>
  );
}

function ChoiceEditor({
  options,
  onChange,
}: {
  options: FormChoiceOption[];
  onChange: (options: FormChoiceOption[]) => void;
}) {
  return (
    <div className="grid gap-2" role="group" aria-label="Варианты списка">
      {options.map(({ code, name }, index) => (
        <div key={code} className="flex flex-wrap items-end gap-2">
          <label className={`${labelClass} flex-1`}>
            Вариант {index + 1}
            <Input
              value={name}
              maxLength={150}
              required
              onChange={(event) =>
                onChange(
                  options.map((item) =>
                    item.code === code ? { ...item, name: event.target.value } : item,
                  ),
                )
              }
            />
          </label>
          <Button
            variant="ghost"
            type="button"
            className="text-destructive"
            onClick={() => onChange(options.filter((item) => item.code !== code))}
            aria-label={`Удалить вариант ${index + 1}`}
          >
            Удалить
          </Button>
        </div>
      ))}
      <Button
        variant="outline"
        type="button"
        size="sm"
        className="w-fit"
        onClick={() =>
          onChange([...options, create(FormChoiceOptionSchema, { code: newCode("option-") })])
        }
      >
        <PlusIcon />
        Добавить вариант
      </Button>
    </div>
  );
}

const fetchRoomTypes = (_: string, { signal }: CallOptions) => roomClient.roomTypeFetch({}, { signal });

function RoomTypeFilter({ selected, onChange }: { selected: string[]; onChange: (codes: string[]) => void }) {
  const { state, retry } = useTaskRequest(fetchRoomTypes, "");
  const types = new Map(state.status === "ready" ? state.data.types.map(t => [t.code, t.name]) : []);
  for (const code of selected) if (!types.has(code)) types.set(code, code);
  return (
    <details className="text-sm">
      <summary className="cursor-pointer py-2 font-medium">
        Типы помещений · {selected.length ? selected.map(code => types.get(code)).join(", ") : "Все типы"}
      </summary>
      {state.status === "loading" && <p role="status">Загружаем типы…</p>}
      {(state.status === "error" || state.status === "missing") && (
        <button type="button" className="underline" onClick={retry}>Не удалось загрузить типы. Повторить</button>
      )}
      <div className="grid @min-[45rem]/page:grid-cols-2">
        {Array.from(types, ([code, name]) => (
          <TaskToggleRow key={code}>
            <input type="checkbox" checked={selected.includes(code)}
              onChange={e => onChange(e.target.checked ? [...selected, code] : selected.filter(c => c !== code))} />
            {name}
          </TaskToggleRow>
        ))}
      </div>
      <p className="text-muted-foreground">Если ничего не выбрано, доступны все типы помещений.</p>
    </details>
  );
}
