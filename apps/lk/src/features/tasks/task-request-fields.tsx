import { TaskRoomField } from "./task-room-field";
import { ServiceRoomMode, type GetServiceRoomsResponse } from "@fesmu/contract/tasks/service/service_settings_service_pb";
import { TaskToggleRow } from "./task-toggle-row";
import type { JsonValue } from "@bufbuild/protobuf";
import { FormFieldType, type FormField } from "@fesmu/contract/tasks/entity/service_form_pb";
import { useId } from "react";
import { Input } from "@/shared/ui/input";
import { TaskFileInput } from "./task-file-input";
import { Textarea } from "@/shared/ui/textarea";

export function TaskRequestField({
  field,
  name,
  error,
  defaultValue,
  roomPolicy,
  initialRoom,
  bookingRequired, onRoomChange, bookableOnly, onDateChange, equipment, waitingForRoom,
}: {
  roomPolicy?: GetServiceRoomsResponse;
  initialRoom?: { id: string; name: string };
  bookingRequired?: boolean;
  bookableOnly?: boolean;
  onDateChange?: (date: string) => void;
  equipment?: string[];
  waitingForRoom?: boolean;
  onRoomChange?: (name?: string, id?: string) => void;
  field: FormField;
  name: string;
  error?: string;
  defaultValue?: JsonValue;
}) {
  const { type, settings } = field;
  const required = bookingRequired || field.required;
  const label = field.name + (required ? " *" : "");
  const options = settings.case === "choice" ? settings.value.options.filter(o => !equipment || equipment.includes(o.name)) : [];
  const id = useId();
  const errorId = error ? `${id}-error` : undefined;
  const errorMessage = error && (
    <p id={errorId} role="alert" className="text-sm text-destructive">{error}</p>
  );

  if (type === FormFieldType.ROOM) {
    return <TaskRoomField roomTypeCodes={field.roomTypeCodes} bookableOnly={bookableOnly} name={name} label={field.name} initial={initialRoom} policy={roomPolicy}
      required={!!required || roomPolicy?.mode === ServiceRoomMode.SELECTED || roomPolicy?.mode === ServiceRoomMode.ANY}
      onChange={onRoomChange} error={error} />;
  }

  if (type === FormFieldType.MULTIPLE_CHOICE) {
    return (
      <fieldset className="grid min-w-0 gap-2">
        <legend className="mb-2 text-sm font-medium">{label}</legend>
        {equipment && !options.length && <span className="text-sm text-muted-foreground">{waitingForRoom ? "Сначала выберите помещение и дату." : "В этом помещении нет оборудования из списка."}</span>}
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
    const { maxFiles, allowedMimeTypes } = settings.value;
    return (
      <div className="grid gap-1.5 text-sm">
        <TaskFileInput id={id} name={name} label={label} required={required}
          maxFiles={maxFiles} formats={allowedMimeTypes} errorId={errorId} />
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
        control = <Input {...controlProps} type="date" onChange={e => onDateChange?.(e.target.value)} />;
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
