import type { FieldValues, Path, PathValue} from "react-hook-form";
import { useFormContext } from "react-hook-form";
import { useFormField } from "../prom.form";

export interface PromSelectOption {
  value: string | number;
  label: string;
}

interface PromFieldMultiSelectProps<T extends FieldValues> {
  name: Path<T>;
  label?: string;
  options: PromSelectOption[];
  placeholder?: string;
  required?: boolean;
}
export const PromFieldMultiSelect = <T extends FieldValues>({
  name,
  label,
  options,
  placeholder = "Выберите значения...",
  required = false,
}: PromFieldMultiSelectProps<T>) => {
  const {
    watch,
    setValue,
    formState: { errors },
  } = useFormContext<T>();

  const selectedValues: (string | number)[] = watch(name) || [];
  const error = errors[name]?.message as string | undefined;

  const handleSelect = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const val = e.target.value;
    if (!val) return;

    const selectedOption = options.find((opt) => String(opt.value) === val);
    if (!selectedOption) return;

    const newValue = [...selectedValues, selectedOption.value];
    setValue(name, newValue as PathValue<T, Path<T>>, {
      shouldValidate: true,
      shouldDirty: true,
    });

    e.target.value = "";
  };

  const handleRemove = (valueToRemove: string | number) => {
    const newValue = selectedValues.filter((v) => v !== valueToRemove);
    setValue(name, newValue as PathValue<T, Path<T>>, {
      shouldValidate: true,
      shouldDirty: true,
    });
  };

  const availableOptions = options.filter(
    (opt) => !selectedValues.includes(opt.value),
  );

  return (
    <div className="flex flex-col gap-1.5 w-full">
      {label && (
        <label htmlFor={name} className="text-sm font-medium text-foreground">
          {label}
          {required && <span className="text-destructive ml-1">*</span>}
        </label>
      )}

      <div className="flex flex-wrap gap-1.5 p-2 border border-input rounded-md bg-background min-h-11">
        {selectedValues.map((val) => {
          const option = options.find((opt) => opt.value === val);
          return option ? (
            <span
              key={val}
              className="portal-action-row flex max-w-full items-center gap-1 rounded-xl bg-muted py-0.5 ps-3 pe-1 text-sm text-brand wrap-anywhere"
            >
              {option.label}
              <button
                type="button"
                onClick={() => handleRemove(val)}
                className="min-h-8 min-w-8 shrink-0 rounded-full text-brand" aria-label={`Убрать ${option.label}`}
              >
                ×
              </button>
            </span>
          ) : null;
        })}

        <select
          onChange={handleSelect} id={name} aria-invalid={!!error} aria-describedby={error ? name + "-error" : undefined}
          value=""
          disabled={availableOptions.length === 0}
          className="flex-1 bg-transparent outline-none text-base min-w-0 max-w-full"
        >
          <option value="" disabled>
            {availableOptions.length === 0 ? "Все выбраны" : placeholder}
          </option>
          {availableOptions.map((opt) => (
            <option key={opt.value} value={String(opt.value)}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>

      {error && <span id={name + "-error"} role="alert" className="text-sm text-destructive">{error}</span>}
    </div>
  );
};

interface PromFieldSelectProps<T extends FieldValues> {
  name: Path<T>;
  label?: string;
  options: PromSelectOption[];
  placeholder?: string;
  className?: string;
}
export const PromFieldSelect = <T extends FieldValues>({
  name,
  label,
  options,
  placeholder = "Выберите значение...",
  className = "min-h-11 w-full max-w-full rounded-md border border-input bg-background p-2 text-base",
}: PromFieldSelectProps<T>) => {
  const { register, error } = useFormField<T>({ name });

  return (
    <div className="flex flex-col gap-1">
      {label && (
        <label htmlFor={name} className="font-medium">
          {label}
        </label>
      )}

      <select id={name} aria-invalid={!!error} aria-describedby={error ? name + "-error" : undefined} {...register} className={className} defaultValue="">
        {placeholder && (
          <option value="" disabled hidden>
            {placeholder}
          </option>
        )}

        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>

      {error && <span id={name + "-error"} role="alert" className="text-sm text-destructive">{error}</span>}
    </div>
  );
};
