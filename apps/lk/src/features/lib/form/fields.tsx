import { useMemo, useState } from "react";
import { Controller, FormProvider, useFormContext, type FieldValues, type Path, type PathValue } from "react-hook-form";
import { Input } from "@/shared/ui/input";
import { Textarea } from "@/shared/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select";

export { FormProvider };

function useField<T extends FieldValues>(name: Path<T>) {
    const { register, formState: { errors } } = useFormContext<T>();
    const error = errors[name]?.message?.toString();
    return { register: register(name), error };
}

export function PromFieldInput<T extends FieldValues>({ name, label, required, placeholder, className }: {
    name: Path<T>; label: string; required?: boolean; placeholder?: string; className?: string;
}) {
    const { register, error } = useField<T>(name);
    return <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={name} className="font-medium">{label}{required && " *"}</label>
        <Input id={name} className={className ?? "min-h-11 h-auto w-full rounded-md border border-input bg-background p-2 text-base"} placeholder={placeholder} aria-invalid={!!error} {...register} />
        {error && <span id={`${name}-error`} role="alert" className="text-sm text-destructive">{error}</span>}
    </div>;
}

export function PromFieldTextArea<T extends FieldValues>({ name, label, placeholder, rows = 3 }: {
    name: Path<T>; label: string; placeholder?: string; rows?: number;
}) {
    const { register, error } = useField<T>(name);
    return <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={name} className="font-medium">{label}</label>
        <Textarea id={name} rows={rows} className="min-h-11 w-full resize-y rounded-md border border-input bg-background p-2 text-base" placeholder={placeholder} aria-invalid={!!error} {...register} />
        {error && <span id={`${name}-error`} role="alert" className="text-sm text-destructive">{error}</span>}
    </div>;
}

export function PromFieldSelect<T extends FieldValues>({ name, label, options, placeholder = "Выберите значение..." }: {
    name: Path<T>; label: string; options: { value: string | number; label: string }[]; placeholder?: string;
}) {
    const { register, error } = useField<T>(name);
    return <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={name} className="font-medium">{label}</label>
        <select id={name} className="min-h-11 w-full max-w-full rounded-md border border-input bg-background p-2 text-base" aria-invalid={!!error} {...register} defaultValue="">
            <option value="" disabled hidden>{placeholder}</option>
            {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
        {error && <span id={`${name}-error`} role="alert" className="text-sm text-destructive">{error}</span>}
    </div>;
}

export function PromDateField<T extends FieldValues>({ name, label, required = true }: { name: Path<T>; label: string; required?: boolean }) {
    const { control, getValues, setValue } = useFormContext<T>();
    const current = String(getValues(name) ?? "");
    const [day, setDay] = useState(current ? current.slice(8, 10) : "");
    const [month, setMonth] = useState(current ? current.slice(5, 7) : "");
    const [year, setYear] = useState(current ? current.slice(0, 4) : "");
    const days = useMemo(() => Array.from({ length: 31 }, (_, i) => String(i + 1).padStart(2, "0")), []);
    const months = useMemo(() => Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, "0")), []);
    const years = useMemo(() => {
        const max = new Date().getFullYear() + 5;
        return Array.from({ length: max - 1940 + 1 }, (_, i) => String(max - i));
    }, []);
    const update = (part: "day" | "month" | "year", value: string) => {
        const next = { day, month, year, [part]: value };
        setDay(next.day); setMonth(next.month); setYear(next.year);
        setValue(name, (next.day && next.month && next.year ? `${next.year}-${next.month}-${next.day}` : "") as PathValue<T, Path<T>>, { shouldValidate: true, shouldDirty: true });
    };
    return <Controller control={control} name={name} render={() => <div className="grid min-w-0 gap-1">
        <span className="font-medium">{label}{required && " *"}</span>
        <div role="group" aria-label={label} className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,6.75rem),1fr))] gap-2">
            {([["day", "День", day, days], ["month", "Месяц", month, months], ["year", "Год", year, years]] as const).map(([part, labelText, value, options]) =>
                <Select key={part} value={value || undefined} onValueChange={next => update(part, next)}>
                    <SelectTrigger aria-label={`${label} · ${labelText}`} className="w-full rounded-md bg-background"><SelectValue placeholder={labelText} /></SelectTrigger>
                    <SelectContent>{options.map(option => <SelectItem key={option} value={option}>{option}</SelectItem>)}</SelectContent>
                </Select>)}
        </div>
    </div>} />;
}
