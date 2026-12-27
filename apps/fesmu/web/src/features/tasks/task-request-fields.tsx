import { TaskRoomField } from "./task-room-field";
import { ServiceRoomMode, type GetServiceRoomsResponse } from "@fesmu/contract/tasks/service/service_settings_service_pb";
import { TaskToggleRow } from "./task-toggle-row";
import type { JsonValue } from "@bufbuild/protobuf";
import { FormFieldType, type FormField } from "@fesmu/contract/tasks/entity/service_form_pb";
import { useId } from "react";
import { Input } from "@/shared/ui/input";
import { maxTaskAttachmentBytes } from "./task-attachments";
import { Textarea } from "@/shared/ui/textarea";

export function TaskRequestField({
  field,
  name,
  error,
  defaultValue,
  roomPolicy,
  initialRoom,
  onRoomChange,
}: {
  roomPolicy?: GetServiceRoomsResponse;
  initialRoom?: { id: string; name: string };
  onRoomChange?: (name?: string) => void;
  field: FormField;
  name: string;
  error?: string;
  defaultValue?: JsonValue;
}) {
  const { type, required, settings } = field;
  const label = field.name + (required ? " *" : "");
  const options = settings.case === "choice" ? settings.value.options : [];
  const id = useId();
  const errorId = error ? `${id}-error` : undefined;
  const errorMessage = error && (
    <p id={errorId} role="alert" className="text-sm text-destructive">{error}</p>
  );

  if (type === FormFieldType.ROOM) {
    return <TaskRoomField name={name} label={field.name} initial={initialRoom} policy={roomPolicy}
      required={!!required || roomPolicy?.mode === ServiceRoomMode.SELECTED || roomPolicy?.mode === ServiceRoomMode.ANY}
      onChange={onRoomChange} error={error} />;
  }

  if (type === FormFieldType.MULTIPLE_CHOICE) {
    return (
      <fieldset className="grid min-w-0 gap-2">
        <legend className="mb-2 text-sm font-medium">{label}</legend>
        {options.map((option, index) => (
          <TaskToggleRow key={option.code}>
            <input
              type="checkbox"
              name={name}
              value={option.code}
              defaultChecked={Array.isArray(defaultValue) && defaultValue.includes(option.code)}
              aria-invalid={error && index === 0 ? true : undefined}
              aria-describedby={index === 0 ? errorId : undefined}
            />
            {option.name}
          </TaskToggleRow>
        ))}
        {errorMessage}
      </fieldset>
    );
  }

  if (type === FormFieldType.ATTACHMENT && settings.case === "attachment") {
    const { maxFiles, maxFileSizeBytes, allowedMimeTypes } = settings.value;
    const fileLimit = Math.min(Number(maxFileSizeBytes), maxTaskAttachmentBytes);
    return (
      <div className="grid gap-1.5 text-sm">
        <label className="grid min-w-0 gap-1.5 font-medium">
          {label}
          <span id={`${id}-limits`} className="text-sm font-normal text-muted-foreground">
            До {maxFiles} файлов по {fileLimit.toLocaleString("ru-RU")} байт, до 5 МБ на заявку.
            {allowedMimeTypes.length > 0 && ` Допустимые форматы — ${allowedMimeTypes.join(", ")}.`}
          </span>
          <Input
            name={name}
            type="file"
            multiple={maxFiles > 1}
            accept={allowedMimeTypes.join(",")}
            required={required}
            aria-invalid={error ? true : undefined}
            aria-describedby={[`${id}-limits`, errorId].filter(Boolean).join(" ")}
          />
        </label>
        {errorMessage}
      </div>
    );
  }

  const bounds = settings.case === "number" ? settings.value : undefined;
  const hint = settings.case === "text"
    ? `Макс. ${settings.value.maxLength} симв.`
    : [bounds?.min !== undefined ? `от ${bounds.min}` : "", bounds?.max !== undefined ? `до ${bounds.max}` : ""]
      .filter(Boolean).join(" ");
  const hintId = hint ? `${id}-hint` : undefined;
  const controlProps = {
    name,
    required,
    defaultValue:
      typeof defaultValue === "string" || typeof defaultValue === "number" || typeof defaultValue === "boolean"
        ? String(defaultValue)
        : "",
    "aria-invalid": error ? true : undefined,
    "aria-describedby": [hintId, errorId].filter(Boolean).join(" ") || undefined,
  };

  let control;
  if (type === FormFieldType.BOOLEAN || type === FormFieldType.SINGLE_CHOICE) {
    control = (
      <select
        {...controlProps}
        className="min-h-11 w-full min-w-0 text-base rounded-md border border-input bg-background px-2.5 focus-visible:ring-2 focus-visible:ring-ring"
      >
        <option value="">Выберите значение</option>
        {type === FormFieldType.BOOLEAN ? (
          <>
            <option value="true">Да</option>
            <option value="false">Нет</option>
          </>
        ) : (
          options.map((option) => (
            <option key={option.code} value={option.code}>{option.name}</option>
          ))
        )}
      </select>
    );
  } else {
    switch (type) {
      case FormFieldType.SHORT_TEXT:
        control = <Input {...controlProps} />;
        break;
      case FormFieldType.LONG_TEXT:
        control = <Textarea {...controlProps} rows={3} />;
        break;
      case FormFieldType.NUMBER:
        control = <Input {...controlProps} type="number" step="any" min={bounds?.min} max={bounds?.max} />;
        break;
      case FormFieldType.TIME:
        control = <Input {...controlProps} type="time" step={60} />;
        break;
      case FormFieldType.DATE:
        control = <Input {...controlProps} type="date" />;
        break;
      default:
        return <p className="text-sm text-muted-foreground">Поле «{label}» недоступно.</p>;
    }
  }

  return (
    <div className="grid min-w-0 gap-1.5">
      <label className="grid min-w-0 gap-1.5 text-sm font-medium">
        {label}
        {hint && <span id={hintId} className="text-sm font-normal text-muted-foreground">{hint}</span>}
        {control}
      </label>
      {errorMessage}
    </div>
  );
}
