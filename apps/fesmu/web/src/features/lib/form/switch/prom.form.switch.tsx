import { Switch } from "@/shared/ui/switch";
import { Label } from "@/shared/ui/label";
import type { FieldValues, Path } from "react-hook-form";
import { useFormField } from "../prom.form";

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
  const { setValue, error, value } = useFormField<T>({ name });

  const handleCheckedChange = (checked: boolean) => {
    setValue(checked);
    if (onCheckedChange) {
      onCheckedChange(checked);
    }
  };

  const currentValue = value ?? false;

  return (
    <div aria-disabled={disabled} className="portal-action-row flex min-h-11 items-center gap-3 rounded-xl p-2">
      <Switch
        id={name}
        checked={currentValue}
        disabled={disabled}
        onCheckedChange={handleCheckedChange}
        className={className}
      />

      {label && (
        <Label htmlFor={name} className="min-w-0 flex-1 cursor-pointer font-medium leading-snug">
          {label}
        </Label>
      )}

      {error && <span className="text-destructive text-sm">{error}</span>}
    </div>
  );
};
