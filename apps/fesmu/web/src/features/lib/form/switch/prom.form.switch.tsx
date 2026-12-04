import { Label } from "@/shared/ui/label";
import type { FieldValues, Path } from "react-hook-form";
import { useController } from "react-hook-form";

interface PromFieldSwitchProps<T extends FieldValues> {
  name: Path<T>;
  label?: string;
  className?: string;
  disabled?: boolean;
  onCheckedChange?: (checked: boolean) => void;
}
export const PromFieldSwitch = <T extends FieldValues>({
  name,
  label,
  className = "",
  disabled = false,
  onCheckedChange,
}: PromFieldSwitchProps<T>) => {
  const { field, fieldState: { error } } = useController<T>({ name });

  const handleCheckedChange = (checked: boolean) => {
    field.onChange(checked);
    if (onCheckedChange) {
      onCheckedChange(checked);
    }
  };

  const currentValue = Boolean(field.value);

  return (
    <div className="flex items-center gap-3">
      <button
        type="button"
        id={name}
        role="switch"
        aria-checked={currentValue}
        disabled={disabled}
        onClick={() => handleCheckedChange(!currentValue)}
        className={`
          relative inline-flex h-5 w-9 items-center rounded-full transition-colors
          focus:outline-none focus:ring-2 focus:ring-primary/50 focus:ring-offset-2
          ${currentValue ? "bg-primary" : "bg-gray-300"}
          ${disabled ? "opacity-50 cursor-not-allowed" : "cursor-pointer"}
          ${className}
        `}
      >
        <span
          className={`
            inline-block h-3 w-3 transform rounded-full bg-white transition-transform
             ${currentValue ? "translate-x-5" : "translate-x-1"}
          `}
        />
      </button>

      {label && (
        <Label htmlFor={name} className="font-medium cursor-pointer">
          {label}
        </Label>
      )}

      {error && <span className="text-red-500 text-sm">{error.message}</span>}
    </div>
  );
};
