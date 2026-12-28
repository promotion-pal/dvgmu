import { useId, useState } from "react";
import { SearchableFilterSelect } from "@/widgets/schedula/shared/components/filter";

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
    modal?: boolean;
}

export function SchedulaSelect<T extends string | number>(props: SelectFieldProps<T>) {
    const { label, options, value, defaultValue, onChange, name, placeholder, required, disabled, modal } = props;
    const id = useId();
    const [selection, setSelection] = useState(defaultValue);
    const selected = "value" in props ? value : selection;
    return <div data-schedula-field className="grid min-w-0 gap-1 text-sm">
        <label htmlFor={id}>{label}</label>
        <SearchableFilterSelect id={id} label={label} name={name} required={required} disabled={disabled} emptyLabel={placeholder} modal={modal}
            values={selected === undefined ? [] : [String(selected)]} triggerClassName="w-full min-w-0 max-w-none"
            options={options.map((option) => ({ ...option, value: String(option.value) }))}
            onChange={([next]) => {
                const option = options.find((entry) => String(entry.value) === next);
                if (option) {
                    setSelection(option.value);
                    onChange?.(option.value);
                }
            }} />
    </div>;
}
