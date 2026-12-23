import { Field, FieldLabel } from "@/shared/ui/field";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select";
import { useEffect, useMemo, useState } from "react";
import type { FieldValues, Path, PathValue } from "react-hook-form";
import { useFormContext } from "react-hook-form";
import { parseDateParts } from "./parse-date-parts";

interface PromDateFieldProps<T extends FieldValues> {
    name: Path<T>;
    label?: string;
    description?: string;
    required?: boolean;
}
export const PromDateField = <T extends FieldValues>({
    name,
    label = "",
    description,
    required = true,
}: PromDateFieldProps<T>) => {
    const {
        setValue,
        getValues,
        formState: { errors },
    } = useFormContext<T>();
    const error = errors[name]?.message as string | undefined;

    const [selectedDay, setSelectedDay] = useState(() => parseDateParts(getValues(name)).day);
    const [selectedMonth, setSelectedMonth] = useState(() => parseDateParts(getValues(name)).month);
    const [selectedYear, setSelectedYear] = useState(() => parseDateParts(getValues(name)).year);

    const days = useMemo(
        () => Array.from({ length: 31 }, (_, i) => String(i + 1).padStart(2, "0")),
        [],
    );
    const months = useMemo(
        () => Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, "0")),
        [],
    );
    const years = useMemo(() => {
        const maxYear = new Date().getFullYear() + 5;
        return Array.from({ length: maxYear - 1940 + 1 }, (_, i) =>
            String(maxYear - i),
        );
    }, []);

    useEffect(() => {
        if (selectedDay && selectedMonth && selectedYear) {
            const dateString = `${selectedYear}-${selectedMonth}-${selectedDay}`;
            setValue(name, dateString as PathValue<T, Path<T>>, {
                shouldValidate: true,
                shouldDirty: true,
            });
        } else {
            setValue(name, "" as PathValue<T, Path<T>>, { shouldValidate: true, shouldDirty: true });
        }
    }, [selectedDay, selectedMonth, selectedYear, name, setValue]);

    return (
        <Field className="w-full">
            {label && (
                <FieldLabel className="mb-2 block text-sm font-medium text-foreground">
                    {label}
                    {required && <span className="text-destructive ml-1">*</span>}
                </FieldLabel>
            )}

            <div role="group" aria-label={label} className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,6.75rem),1fr))] gap-2">
                <div className="min-w-0">
                    <Select
                        value={selectedDay || undefined}
                        onValueChange={setSelectedDay}
                    >
                        <SelectTrigger aria-label={label + " · День"} aria-invalid={!!error} aria-describedby={error ? name + "-error" : undefined} className="w-full bg-background">
                            <SelectValue placeholder="День" />
                        </SelectTrigger>
                        <SelectContent>
                            <SelectGroup>
                                {days.map((d) => (
                                    <SelectItem key={d} value={d}>
                                        {d}
                                    </SelectItem>
                                ))}
                            </SelectGroup>
                        </SelectContent>
                    </Select>
                </div>

                <div className="min-w-0">
                    <Select
                        value={selectedMonth || undefined}
                        onValueChange={setSelectedMonth}
                    >
                        <SelectTrigger aria-label={label + " · Месяц"} aria-invalid={!!error} aria-describedby={error ? name + "-error" : undefined} className="w-full bg-background">
                            <SelectValue placeholder="Месяц" />
                        </SelectTrigger>
                        <SelectContent>
                            <SelectGroup>
                                {months.map((m) => (
                                    <SelectItem key={m} value={m}>
                                        {m}
                                    </SelectItem>
                                ))}
                            </SelectGroup>
                        </SelectContent>
                    </Select>
                </div>

                <div className="min-w-0">
                    <Select
                        value={selectedYear || undefined}
                        onValueChange={setSelectedYear}
                    >
                        <SelectTrigger aria-label={label + " · Год"} aria-invalid={!!error} aria-describedby={error ? name + "-error" : undefined} className="w-full bg-background">
                            <SelectValue placeholder="Год" />
                        </SelectTrigger>
                        <SelectContent>
                            <SelectGroup>
                                {years.map((y) => (
                                    <SelectItem key={y} value={y}>
                                        {y}
                                    </SelectItem>
                                ))}
                            </SelectGroup>
                        </SelectContent>
                    </Select>
                </div>
            </div>

            {description && !error && (
                <span className="text-muted-foreground text-xs mt-1.5 block px-1">
                    {description}
                </span>
            )}

            {error && (
                <span id={name + "-error"} role="alert" className="text-destructive text-xs font-medium mt-1.5 block px-1">
                    {error}
                </span>
            )}
        </Field>
    );
};