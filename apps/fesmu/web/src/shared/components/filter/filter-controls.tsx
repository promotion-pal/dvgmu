import { useState, type FC, type ReactNode } from "react";
import { CheckIcon, ChevronsUpDownIcon } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select";

interface FieldProps {
    label: string;
    className?: string;
    children: ReactNode;
}

/** Small caption-over-control wrapper shared by the filter controls. */
const CommonFilterField: FC<FieldProps> = ({ label, className, children }) => (
    <div className={cn("flex flex-col gap-1", className)}>
        <span className="text-xs font-medium text-muted-foreground">{label}</span>
        {children}
    </div>
);

// Radix Select can't have an empty-string item, so "no selection" is a sentinel.
const ALL_VALUE = "__all__";

interface CommonFilterSelectProps {
    label: string;
    value?: string;
    onChange: (value: string | undefined) => void;
    options: { value: string; label: string }[];
    /** Label of the "nothing chosen" option; omit to make a choice mandatory. */
    allLabel?: string;
    className?: string;
    searchable?: boolean;
    compact?: boolean;
    disabled?: boolean;
}

export const CommonFilterSelect: FC<CommonFilterSelectProps> = ({ label, value, onChange, options, allLabel, className, searchable, compact, disabled }) => (
    <CommonFilterField label={label} className={className}>
        {searchable ? <SearchableFilterSelect {...{ label, options, allLabel, compact, disabled }}
            values={value === undefined ? [] : [value]} onChange={([next]) => onChange(next)} /> : <Select value={value ?? ALL_VALUE} disabled={disabled} onValueChange={(next) => onChange(next === ALL_VALUE ? undefined : next)}>
            <SelectTrigger size={compact ? "sm" : "default"} className={cn("bg-background", compact ? "w-full min-w-0 text-xs" : "h-9 min-w-40")}>
                <SelectValue />
            </SelectTrigger>
            <SelectContent>
                {allLabel && <SelectItem value={ALL_VALUE}>{allLabel}</SelectItem>}
                {options.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                        {option.label}
                    </SelectItem>
                ))}
            </SelectContent>
        </Select>}
    </CommonFilterField>
);

interface CommonFilterMultiSelectProps extends Omit<CommonFilterSelectProps, "value" | "onChange" | "searchable"> {
    values: string[];
    onChange: (values: string[]) => void;
    emptyLabel?: string;
}

export const CommonFilterMultiSelect: FC<CommonFilterMultiSelectProps> = ({ className, ...props }) => (
    <CommonFilterField label={props.label} className={className}>
        <SearchableFilterSelect {...props} multiple />
    </CommonFilterField>
);

function SearchableFilterSelect({ label, values, onChange, options, allLabel, emptyLabel, compact, disabled, multiple }:
    CommonFilterMultiSelectProps & { multiple?: boolean }) {
    const [open, setOpen] = useState(false);
    const [search, setSearch] = useState("");
    const query = search.trim().toLocaleLowerCase("ru");
    const matches = options.filter((option) => option.label.toLocaleLowerCase("ru").includes(query));
    const inputLabel = values.length ? values.map((value) => options.find((option) => option.value === value)?.label ?? value).join(", ")
        : emptyLabel ?? allLabel ?? "Выбрать";
    const renderOption = (text: string, next?: string) => {
        const selected = next === undefined ? values.length === 0 : values.includes(next);
        return <Button key={next} type="button" variant="ghost" size="sm" className="w-full justify-between font-normal"
            aria-pressed={selected} onClick={() => {
                if (next === undefined) onChange([]);
                else if (!multiple) onChange([next]);
                else onChange(selected ? values.filter((value) => value !== next) : [...values, next]);
                if (!multiple) setOpen(false);
            }}>
            <span className="truncate">{text}</span>
            {selected && <CheckIcon aria-hidden="true" />}
        </Button>;
    };

    return (
        <Popover open={open} onOpenChange={(next) => {
            setOpen(next);
            if (next) setSearch("");
        }}>
            <PopoverTrigger asChild>
                <Button type="button" variant="outline" size={compact ? "sm" : "default"} disabled={disabled}
                    className={cn("justify-between font-normal", compact ? "w-full min-w-0 text-xs" : "min-w-40 max-w-64")} aria-label={`${label}: ${inputLabel}`}>
                    <span className="truncate">{inputLabel}</span>
                    <ChevronsUpDownIcon className="text-muted-foreground" />
                </Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="max-w-[calc(100vw-2rem)] gap-2 p-2" aria-label={label}>
                <Input type="search" aria-label={`Поиск: ${label}`} placeholder="Поиск…" value={search} onChange={(event) => setSearch(event.target.value)} />
                <div className="max-h-56 overflow-y-auto">
                    {allLabel && renderOption(allLabel)}
                    {matches.map((option) => renderOption(option.label, option.value))}
                    {!matches.length && <p className="p-2 text-sm text-muted-foreground">Ничего не найдено</p>}
                </div>
            </PopoverContent>
        </Popover>
    );
}

interface CommonFilterChipsProps<T extends string | number> {
    label: string;
    options: { value: T; label: string }[];
    value: T[];
    onChange: (value: T[]) => void;
    className?: string;
}

/** Multi-select as a row of toggle chips — for short option lists (weekdays,
 * a dozen subjects) where a dropdown would hide what's on offer. An empty
 * selection means "no restriction". */
export function CommonFilterChips<T extends string | number>({ label, options, value, onChange, className }: CommonFilterChipsProps<T>) {
    const toggle = (option: T) => onChange(value.includes(option) ? value.filter((item) => item !== option) : [...value, option]);

    return (
        <CommonFilterField label={label} className={className}>
            <div className="flex flex-wrap gap-1.5">
                {options.map((option) => {
                    const active = value.includes(option.value);
                    return (
                        <button
                            key={option.value}
                            type="button"
                            aria-pressed={active}
                            onClick={() => toggle(option.value)}
                            className={cn(
                                "rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
                                active
                                    ? "border-primary bg-primary text-primary-foreground"
                                    : "border-border bg-background text-muted-foreground hover:bg-accent hover:text-accent-foreground",
                            )}
                        >
                            {option.label}
                        </button>
                    );
                })}
            </div>
        </CommonFilterField>
    );
}

interface CommonFilterDateRangeProps {
    label: string;
    from?: string;
    to?: string;
    min?: string;
    max?: string;
    onChange: (range: { from?: string; to?: string }) => void;
    className?: string;
}

/** Two native date inputs (ISO `YYYY-MM-DD`). A `from` without a `to` is a single day. */
export const CommonFilterDateRange: FC<CommonFilterDateRangeProps> = ({ label, from, to, min, max, onChange, className }) => (
    <CommonFilterField label={label} className={className}>
        <div className="flex items-center gap-1.5">
            <Input
                type="date"
                aria-label={`${label}: с`}
                value={from ?? ""}
                min={min}
                max={max}
                onChange={(event) => onChange({ from: event.target.value || undefined, to })}
                className="h-9 w-auto bg-background"
            />
            <span className="text-muted-foreground">–</span>
            <Input
                type="date"
                aria-label={`${label}: по`}
                value={to ?? ""}
                min={from ?? min}
                max={max}
                onChange={(event) => onChange({ from, to: event.target.value || undefined })}
                className="h-9 w-auto bg-background"
            />
        </div>
    </CommonFilterField>
);
