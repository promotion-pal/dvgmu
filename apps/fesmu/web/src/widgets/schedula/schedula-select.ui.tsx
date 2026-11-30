import { useId } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select";

interface SelectFieldProps<T extends string | number> {
    label: string;
    options: { value: T; label: string }[];
    value?: T;
    defaultValue?: T;
    onChange?: (value: T) => void;
    name?: string;
    placeholder?: string;
    required?: boolean;
    disabled?: boolean;
}

export function SchedulaSelect<T extends string | number>({
    label, options, value, defaultValue, onChange, name, placeholder, required, disabled,
}: SelectFieldProps<T>) {
    const id = useId();
    // Radix reserves the empty string for its placeholder. Optional filters have a selectable empty value.
    const itemValue = (option: T) => option === "" ? id : String(option);
    return <div className="grid min-w-0 gap-1 text-sm">
        <label htmlFor={id}>{label}</label>
        <Select name={name} required={required} disabled={disabled}
            value={value === undefined ? undefined : itemValue(value)}
            defaultValue={defaultValue === undefined ? undefined : itemValue(defaultValue)}
            onValueChange={(next) => {
                const option = options.find((entry) => itemValue(entry.value) === next);
                if (option) onChange?.(option.value);
            }}>
            <SelectTrigger id={id} className="w-full min-w-0 gap-2 px-3"><SelectValue placeholder={placeholder} /></SelectTrigger>
            <SelectContent position="popper" align="start" collisionPadding={8} className="w-(--radix-select-trigger-width)">
                {options.map((option) => <SelectItem key={option.value} value={itemValue(option.value)}>{option.label}</SelectItem>)}
            </SelectContent>
        </Select>
    </div>;
}
