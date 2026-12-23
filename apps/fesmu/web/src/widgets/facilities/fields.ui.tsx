import { useId, type ReactNode } from "react";
import { SearchableFilterSelect } from "@/shared/components/filter";

export function Field({ title, children }: { title: string; children: ReactNode }) {
    return <label className="grid min-w-0 grid-cols-1 gap-1 text-sm font-medium in-[.portal-filters]:text-muted-foreground">{title}{children}</label>;
}

export function SiteField({ label, allLabel, labels, value, disabled, onChange }: {
    label: string; allLabel: string; labels: Map<string, string>; value: string; disabled: boolean; onChange: (value: string) => void;
}) {
    const id = useId();
    return <div className="grid min-w-0 grid-cols-1 gap-1">
        <label htmlFor={id} className="font-medium">{label}</label>
        <SearchableFilterSelect id={id} label={label} allLabel={allLabel} modal wrap disabled={disabled}
            options={Array.from(labels, ([value, label]) => ({ value, label }))}
            values={value ? [value] : []} onChange={([next = ""]) => { if (next !== value) onChange(next); }} />
    </div>;
}

export const selectClass = "min-h-11 min-w-0 max-w-full rounded-md border border-input bg-background px-2 text-base";
