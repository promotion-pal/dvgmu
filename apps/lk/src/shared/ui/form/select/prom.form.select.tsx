import { useMemo, useState } from "react";
import { CheckIcon, ChevronDownIcon } from "lucide-react";
import type { FieldValues, Path, PathValue, RegisterOptions} from "react-hook-form";
import { useController, useFormContext } from "react-hook-form";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover";
import { cn } from "@/shared/lib/utils";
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
        <label className="text-sm font-medium text-gray-700">
          {label}
          {required && <span className="text-red-500 ml-1">*</span>}
        </label>
      )}

      <div className="flex flex-wrap gap-1.5 p-2 border rounded-xl bg-white min-h-[42px]">
        {selectedValues.map((val) => {
          const option = options.find((opt) => opt.value === val);
          return option ? (
            <span
              key={val}
              className="flex items-center gap-1 bg-blue-50 text-blue-800 text-sm px-2 py-0.5 rounded"
            >
              {option.label}
              <button
                type="button"
                onClick={() => handleRemove(val)}
                className="text-blue-400 hover:text-blue-600"
              >
                ×
              </button>
            </span>
          ) : null;
        })}

        <select
          onChange={handleSelect}
          value=""
          disabled={availableOptions.length === 0}
          className="flex-1 bg-transparent outline-none text-base min-w-[60px]"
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

      {error && <span className="text-red-500 text-xs">{error}</span>}
    </div>
  );
};

interface PromFieldSelectProps<T extends FieldValues> {
  name: Path<T>;
  label?: string;
  options: PromSelectOption[];
  placeholder?: string;
  className?: string;
  rules?: RegisterOptions<T, Path<T>>;
}
export const PromFieldSelect = <T extends FieldValues>({
  name,
  label,
  options,
  placeholder = "Выберите значение...",
  className = "border rounded-lg p-2 w-full bg-background",
  rules,
}: PromFieldSelectProps<T>) => {
  const { register, error, value } = useFormField<T>({ name, rules });

  return (
    <div className="flex flex-col gap-1">
      {label && (
        <label htmlFor={name} className="font-medium">
          {label}
        </label>
      )}

      <select
        id={name}
        {...register}
        className={className}
        value={value === undefined || value === null ? "" : String(value)}
      >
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

      {error && <span className="text-red-500 text-sm">{error}</span>}
    </div>
  );
};

interface PromFieldSearchSelectProps<T extends FieldValues> {
  name: Path<T>;
  label?: string;
  options: PromSelectOption[];
  placeholder?: string;
  className?: string;
  rules?: RegisterOptions<T, Path<T>>;
}

/** Searchable single select for long option lists. */
export const PromFieldSearchSelect = <T extends FieldValues>({
  name,
  label,
  options,
  placeholder = "Выберите значение...",
  className = "w-full",
  rules,
}: PromFieldSearchSelectProps<T>) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const { control } = useFormContext<T>();
  const { field, fieldState } = useController({ control, name, rules });
  const selected = options.find((option) => String(option.value) === String(field.value ?? ""));
  const filteredOptions = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase("ru");
    return normalizedQuery
      ? options.filter((option) => option.label.toLocaleLowerCase("ru").includes(normalizedQuery))
      : options;
  }, [options, query]);

  return (
    <div className={cn("flex flex-col gap-1", className)}>
      {label && <label className="font-medium">{label}</label>}
      <Popover open={open} onOpenChange={(nextOpen) => { setOpen(nextOpen); if (!nextOpen) setQuery(""); }}>
        <PopoverTrigger asChild>
          <Button ref={field.ref} type="button" variant="outline" aria-invalid={fieldState.invalid} className="w-full justify-between font-normal">
            <span className={cn("truncate text-left", !selected && "text-muted-foreground")}>
              {selected?.label ?? placeholder}
            </span>
            <ChevronDownIcon className="size-4 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-[var(--radix-popover-trigger-width)] min-w-72 gap-0 p-2">
          <Input autoFocus placeholder="Поиск по отделу, сектору или должности" value={query} onChange={(event) => setQuery(event.target.value)} />
          <div className="max-h-72 overflow-y-auto">
            {filteredOptions.length === 0 && <p className="px-2 py-3 text-sm text-muted-foreground">Ничего не найдено</p>}
            {filteredOptions.map((option) => {
              const isSelected = String(option.value) === String(field.value ?? "");
              return (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => { field.onChange(option.value); field.onBlur(); setOpen(false); setQuery(""); }}
                  className="flex w-full items-start gap-2 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent hover:text-accent-foreground"
                >
                  <CheckIcon className={cn("mt-0.5 size-4 shrink-0", isSelected ? "opacity-100" : "opacity-0")} />
                  <span>{option.label}</span>
                </button>
              );
            })}
          </div>
        </PopoverContent>
      </Popover>
      {fieldState.error?.message && <span className="text-sm text-red-500">{String(fieldState.error.message)}</span>}
    </div>
  );
};
