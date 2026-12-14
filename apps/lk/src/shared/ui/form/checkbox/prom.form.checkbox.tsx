import type { ReactNode } from "react";
import type { FieldValues, Path } from "react-hook-form";
import { useFormField } from "../prom.form";

interface PromFieldCheckboxProps<T extends FieldValues> {
  name: Path<T>;
  /** May hold links, e.g. "I agree to the <a>privacy policy</a>". */
  label?: ReactNode;
  className?: string;
  disabled?: boolean;
}

export const PromFieldCheckbox = <T extends FieldValues>({
  name,
  label,
  className = "",
  disabled = false,
}: PromFieldCheckboxProps<T>) => {
  const { setValue, error, value } = useFormField<T>({ name });

  return (
    <div className={`flex flex-col gap-1 ${className}`}>
      <div className="flex items-start gap-2">
        <input
          id={name}
          type="checkbox"
          checked={value === true}
          disabled={disabled}
          aria-invalid={Boolean(error)}
          onChange={(event) => setValue(event.target.checked)}
          className="mt-0.5 size-4 shrink-0 accent-blue-700"
        />

        {label && (
          <label htmlFor={name} className="cursor-pointer text-sm font-normal leading-snug">
            {label}
          </label>
        )}
      </div>

      {error && <span className="text-red-500 text-sm">{error}</span>}
    </div>
  );
};
