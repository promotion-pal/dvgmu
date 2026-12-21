import { create } from "@bufbuild/protobuf";
import {
  FormAttachmentSettingsSchema,
  FormChoiceOptionSchema,
  FormChoiceSettingsSchema,
  FormFieldSchema,
  FormFieldType,
  FormNumberSettingsSchema,
  FormTextSettingsSchema,
  type FormAttachmentSettings,
  type FormChoiceOption,
  type FormField,
} from "@fesmu/contract/tasks/entity/service_form_pb";
import type { Queue } from "@fesmu/contract/tasks/entity/queue_pb";
import { PlusIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/shared/ui/button";
import { Switch } from "@/shared/ui/switch";
import { Input } from "@/shared/ui/input";
import { dictionaryCard, selectClass } from "./dictionary-shared";

const labelClass = "grid min-w-0 gap-1.5 text-sm font-medium";
const itemClass = "grid min-w-0 gap-3 rounded-lg border bg-background p-3";
const fieldTypes = [
  [FormFieldType.SHORT_TEXT, "Строка"],
  [FormFieldType.LONG_TEXT, "Текст"],
  [FormFieldType.NUMBER, "Число"],
  [FormFieldType.DATE, "Дата"],
  [FormFieldType.TIME, "Время"],
  [FormFieldType.BOOLEAN, "Да / нет"],
  [FormFieldType.SINGLE_CHOICE, "Список значений"],
  [FormFieldType.MULTIPLE_CHOICE, "Список с множественным выбором"],
  [FormFieldType.ATTACHMENT, "Вложение"],
] as const;

function newCode(prefix: string) {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return prefix + Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function ServiceFormFields({
  fields,
  onChange,
}: {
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
    <section className={`${dictionaryCard} grid gap-3`} aria-labelledby="task-service-fields">
      <h2 id="task-service-fields" className="text-lg font-semibold">
        Поля формы
      </h2>
      {fields.length === 0 && (
        <p className="text-sm text-muted-foreground">Дополнительных полей пока нет.</p>
      )}
      {fields.map((field, index) => (
        <FieldEditor fields={fields}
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
  fields,
  field,
  index,
  onChange,
  onRemove,
}: {
  fields: FormField[];
  field: FormField;
  index: number;
  onChange: (field: FormField) => void;
  onRemove: () => void;
}) {
  const { settings } = field;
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
        value: create(FormAttachmentSettingsSchema, { maxFiles: 1 }),
      };
    }
    onChange({ ...field, type, afterTimeField: "", settings: nextSettings });
  }

  return (
    <div className={itemClass} role="group" aria-label={`Поле ${index + 1}`}>
      <div className="grid gap-3 @min-[45rem]/page:grid-cols-2">
        <label className={labelClass}>
          Название поля
          <Input
            value={field.name}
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
              <option key={type} value={type}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>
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
        <label className="flex w-fit items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={field.required ?? false}
            onChange={(event) => onChange({ ...field, required: event.target.checked })}
          />
          Обязательное поле
        </label>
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
  const [mimeTypes, setMimeTypes] = useState(() => settings.allowedMimeTypes.join(", "));
  const [fileSize, setFileSize] = useState(() => settings.maxFileSizeBytes.toString().replace(/^0$/, ""));

  return (
    <div className="grid gap-3">
      <label className={labelClass}>
        Допустимые MIME-типы через запятую
        <Input
          value={mimeTypes}
          placeholder="application/pdf, image/*"
          required
          onChange={({ target }) => {
            setMimeTypes(target.value);
            onChange({
              ...settings,
              allowedMimeTypes: target.value.toLowerCase().split(",").map((type) => type.trim()).filter(Boolean),
            });
          }}
        />
      </label>
      <div className="grid gap-3 @min-[45rem]/page:grid-cols-2">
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
        <label className={labelClass}>
          Максимальный размер файла, байт
          <Input
            inputMode="numeric"
            pattern="[0-9]+"
            maxLength={19}
            required
            value={fileSize}
            onChange={({ target }) => {
              setFileSize(target.value);
              const maxFileSizeBytes = /^\d{1,19}$/.test(target.value) ? BigInt(target.value) : 0n;
              onChange({ ...settings, maxFileSizeBytes });
            }}
          />
        </label>
      </div>
      <p className="text-sm text-muted-foreground">
        Общий размер вложений в одной заявке ограничен 5 МБ.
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

type RouteDraft = { key: string; applicantDepartmentId: string; queueId: string; active: boolean };

export function ServiceRouteFields({
  routes,
  queues,
  onChange,
  confidential,
  requiredRoute,
  onRequiredRouteChange,
}: {
  confidential: boolean;
  requiredRoute: boolean;
  onRequiredRouteChange: (value: boolean) => void;
  routes: RouteDraft[];
  queues: Queue[];
  onChange: (routes: RouteDraft[]) => void;
}) {
  function updateRoute(key: string, change: Partial<RouteDraft>) {
    onChange(routes.map((route) => (route.key === key ? { ...route, ...change } : route)));
  }

  return (
    <section className={`${dictionaryCard} grid gap-3`} aria-labelledby="task-service-routing">
      <h2 id="task-service-routing" className="text-lg font-semibold">
        Маршрутизация
      </h2>
      <label className="flex items-center gap-2 text-sm font-medium">
        <Switch checked={confidential || requiredRoute} disabled={confidential} onCheckedChange={onRequiredRouteChange} />
        Обязательный маршрут
      </label>
      <p className="text-sm text-muted-foreground">
        {confidential && "Для конфиденциальных обращений маршрут всегда обязателен. "}
        {confidential || requiredRoute
          ? "Если не удастся определить одну активную очередь, заявка не будет зарегистрирована."
          : "Если получатель не определён, заявка поступит в очередь разбора, если она настроена."}
      </p>
      <p className="text-sm text-muted-foreground">
        Оставьте ID подразделения пустым для маршрута по умолчанию.
        Для ручной передачи доступны только другие активные очереди из включённых маршрутов услуги.
      </p>
      {routes.map((route, index) => {
        const selected = queues.find(({ code }) => code === route.queueId);
        const invalid = route.active && !!route.queueId && !selected?.active;
        const errorId = `route-queue-error-${route.key}`;
        return (
          <div key={route.key} className={itemClass} role="group" aria-label={`Маршрут ${index + 1}`}>
            <div className="grid gap-3 @min-[45rem]/page:grid-cols-2">
              <label className={labelClass}>
                ID подразделения заявителя
                <Input
                  value={route.applicantDepartmentId}
                  placeholder="Любое подразделение"
                  onChange={(event) =>
                    updateRoute(route.key, { applicantDepartmentId: event.target.value })
                  }
                />
              </label>
              <label className={labelClass}>
                Очередь
                <select
                  className={`${selectClass} aria-invalid:border-destructive`}
                  value={route.queueId}
                  required
                  aria-invalid={invalid || undefined}
                  aria-describedby={invalid ? errorId : undefined}
                  onChange={(event) => updateRoute(route.key, { queueId: event.target.value })}
                >
                  <option value="" disabled>Выберите очередь</option>
                  {route.queueId && !selected && <option value={route.queueId}>{route.queueId} (нет в справочнике)</option>}
                  {queues.filter(({ active, code }) => active || !route.active || code === route.queueId)
                    .map(({ code, name, active }) => (
                      <option key={code} value={code} disabled={route.active && !active}>
                        {name}{active ? "" : " (неактивна)"}
                      </option>
                    ))}
                </select>
                {invalid && (
                  <span id={errorId} className="text-xs text-destructive">
                    {selected ? "Очередь деактивирована." : "Очередь отсутствует в справочнике."}
                  </span>
                )}
              </label>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex w-fit items-center gap-2 text-sm">
                <Switch
                  checked={route.active}
                  onCheckedChange={(active) => updateRoute(route.key, { active })}
                />
                Маршрут активен
              </label>
              <Button
                variant="ghost"
                type="button"
                className="text-destructive"
                onClick={() => onChange(routes.filter(({ key }) => key !== route.key))}
              >
                Удалить маршрут
              </Button>
            </div>
          </div>
        );
      })}
      <Button
        variant="outline"
        type="button"
        className="w-fit"
        onClick={() =>
          onChange([
            ...routes,
            { key: newCode("route-"), applicantDepartmentId: "", queueId: "", active: true },
          ])
        }
      >
        <PlusIcon />
        Добавить маршрут
      </Button>
    </section>
  );
}
