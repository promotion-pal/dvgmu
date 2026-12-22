import { DateTimeInput } from "@/shared/ui/date-time-input";
import { CommonInfo } from "@/shared/components/info";
import { cn } from "@/shared/lib/utils";
import { EyeIcon, EyeOffIcon } from "lucide-react";
import type { ComponentProps} from "react";
import { useState, useRef } from "react";
import type { FieldValues, Path } from "react-hook-form";
import { useFormField } from "../prom.form";

interface PromFieldInputProps<T extends FieldValues> {
  name: Path<T>;
  label?: string;
  className?: string;
  placeholder?: string;
  mask?: (value: string) => string;
  allowedPattern?: RegExp;
  maxLength?: number;
  info?: ComponentProps<typeof CommonInfo>;
  type?: "text" | "email" | "tel" | "password" | "date" | "time";
  /** Suggestions offered while typing (a <datalist>); any other value is allowed too. */
  suggestions?: string[];
  readOnly?: boolean;
  required?: boolean;
}

export const PromFieldInput = <T extends FieldValues>({
  name,
  mask,
  allowedPattern,
  maxLength,
  info,
  label,
  placeholder,
  type = "text",
  className = "min-h-11 w-full rounded-md border border-input bg-background p-2 text-base",
  suggestions,
  readOnly = false,
  required,
}: PromFieldInputProps<T>) => {
  const { register, error } = useFormField<T>({ name });
  const [passwordVisible, setPasswordVisible] = useState(false);

  const lastValidValue = useRef<string>("");

  const isPassword = type === "password";
  const Control = type === "time" || type === "date" ? DateTimeInput : "input";

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    let incomingValue = e.target.value;

    if (allowedPattern && incomingValue !== "" && !allowedPattern.test(incomingValue)) {
      e.target.value = lastValidValue.current;
      return;
    }

    if (mask) {
      incomingValue = mask(incomingValue);
    }

    if (maxLength !== undefined && incomingValue.length > maxLength) {
      incomingValue = incomingValue.substring(0, maxLength);
    }

    e.target.value = incomingValue;
    lastValidValue.current = incomingValue;

    register.onChange(e);
  };

  return (
    <div className="flex min-w-0 flex-col gap-1">
      {label && (
        <label htmlFor={name} className="font-medium">
          {label}{required && " *"}
        </label>
      )}
      <div className="relative w-full flex gap-3">
        <Control
          id={name}
          type={isPassword ? (passwordVisible ? "text" : "password") : type}
          {...register}
          readOnly={readOnly}
          aria-required={required}
          aria-invalid={!!error}
          aria-describedby={error ? name + "-error" : undefined}
          onChange={handleChange}
          placeholder={placeholder}
          className={cn(className, isPassword && "pr-10")}
          list={suggestions?.length ? `${name}-suggestions` : undefined}
        />
        {suggestions && suggestions.length > 0 && (
          <datalist id={`${name}-suggestions`}>
            {suggestions.map((suggestion) => (
              <option key={suggestion} value={suggestion} />
            ))}
          </datalist>
        )}

        {isPassword && (
          <button
            type="button"
            onClick={() => setPasswordVisible(!passwordVisible)}
            className="absolute inset-y-0 right-0 flex items-center justify-center w-11 text-muted-foreground hover:text-brand"
            aria-label={passwordVisible ? "Скрыть пароль" : "Показать пароль"}
          >
            {passwordVisible ? (
              <EyeOffIcon className="w-5 h-5" />
            ) : (
              <EyeIcon className="w-5 h-5" />
            )}
          </button>
        )}

        {info && <CommonInfo {...info} />}
      </div>

      {error && <span id={name + "-error"} role="alert" className="text-sm text-destructive">{error}</span>}
    </div>
  );
};

interface PromFieldTextareaProps<T extends FieldValues> {
  name: Path<T>;
  label?: string;
  placeholder?: string;
  rows?: number;
  className?: string;
}

export const PromFieldTextArea = <T extends FieldValues>({
  name,
  label,
  placeholder,
  rows = 3,
  className = "min-h-11 w-full rounded-md border border-input bg-background p-2 text-base resize-y",
}: PromFieldTextareaProps<T>) => {
  const { register, error } = useFormField<T>({ name });

  return (
    <div className="flex min-w-0 flex-col gap-1">
      {label && (
        <label htmlFor={name} className="font-medium">
          {label}
        </label>
      )}

      <textarea
        id={name}
        rows={rows}
        aria-invalid={!!error}
        aria-describedby={error ? name + "-error" : undefined}
        {...register}
        placeholder={placeholder}
        className={className}
      />

      {error && <span id={name + "-error"} role="alert" className="text-sm text-destructive">{error}</span>}
    </div>
  );
};
