import { useState } from "react";
import { useController, type FieldValues, type Path } from "react-hook-form";

const empty = { year: "", month: "", day: "" };

export function useDateParts<T extends FieldValues>(name: Path<T>) {
    const { field, fieldState } = useController<T>({ name });
    const [partial, setPartial] = useState(empty);
    const match = typeof field.value === "string" && /^(\d{4})-(\d{2})-(\d{2})/.exec(field.value);
    const parts = match ? { year: match[1], month: match[2], day: match[3] } : partial;

    function select(part: keyof typeof empty, value: string) {
        const next = { ...parts, [part]: value };
        const complete = next.year && next.month && next.day;
        setPartial(complete ? empty : next);
        field.onChange(complete ? `${next.year}-${next.month}-${next.day}` : "");
    }

    return { parts, select, error: fieldState.error?.message };
}
