import { handleOptionKeys } from "./option-keys";
import { useId, useRef, useState, type FC, type ReactNode } from "react";
import { CheckIcon, ChevronDownIcon } from "lucide-react";
import { cn } from "@/widgets/schedula/shared/lib/utils";
import { Button } from "@/widgets/schedula/shared/ui/button";
import { Input } from "@/widgets/schedula/shared/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/widgets/schedula/shared/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/widgets/schedula/shared/ui/select";

interface FieldProps {
    label: string;
    className?: string;
    children: ReactNode;
}

/** Small caption-over-control wrapper shared by the filter controls. */
const CommonFilterField: FC<FieldProps> = ({ label, className, children }) => (
    <div className={cn("flex min-w-0 max-w-full flex-col gap-1", className)}>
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
    options: { value: string; label: string; selectedLabel?: string }[];
    /** Label of the "nothing chosen" option; omit to make a choice mandatory. */
    allLabel?: string;
    className?: string;
    searchable?: boolean;
    wrap?: boolean;
    compact?: boolean;
    disabled?: boolean;
}

export const CommonFilterSelect: FC<CommonFilterSelectProps> = ({ label, value, onChange, options, allLabel, className, searchable, wrap, compact, disabled }) => (
    <CommonFilterField label={label} className={className}>
        {searchable ? <SearchableFilterSelect {...{ label, options, allLabel, wrap, compact, disabled }}
            values={value === undefined ? [] : [value]} onChange={([next]) => onChange(next)} /> : <Select value={value ?? ALL_VALUE} disabled={disabled} onValueChange={(next) => onChange(next === ALL_VALUE ? undefined : next)}>
            <SelectTrigger aria-label={label} size={compact ? "sm" : "default"} className={cn("bg-background", compact ? "w-full min-w-0 text-xs" : "max-w-full min-w-[min(100%,10rem)]")}>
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

export function SearchableFilterSelect({
    label, values, onChange, options, allLabel, emptyLabel, wrap, compact, disabled, multiple, id, name, required, triggerClassName, modal, fieldErrorId,
}: CommonFilterMultiSelectProps & { multiple?: boolean; id?: string; name?: string; required?: boolean; triggerClassName?: string; modal?: boolean; fieldErrorId?: string }) {
    const [open, setOpen] = useState(false);
    const [search, setSearch] = useState("");
    const [invalid, setInvalid] = useState(false);
    const errorId = useId();
    const searchRef = useRef<HTMLInputElement>(null);
    const query = search.trim().toLocaleLowerCase("ru");
    const matches = options.filter((option) => option.label.toLocaleLowerCase("ru").includes(query));
    const inputLabel = values.length ? values.map((value) => {
        const option = options.find((option) => option.value === value);
        return option?.selectedLabel ?? option?.label ?? value;
    }).join(", ") : emptyLabel ?? allLabel ?? "Выбрать";
    const renderOption = (text: string, next?: string) => {
        const selected = next === undefined ? values.length === 0 : values.includes(next);
        return <Button data-option key={next ?? "__all__"} type="button" variant="ghost" size="sm" className="h-auto min-h-11 w-full justify-between rounded-md py-1.5 text-left font-normal"
            aria-pressed={selected} onClick={() => {
                setInvalid(false);
                if (next === undefined) onChange([]);
                else if (!multiple) onChange([next]);
                else onChange(selected ? values.filter((value) => value !== next) : [...values, next]);
                if (!multiple) setOpen(false);
            }}>
            <span className="min-w-0 wrap-anywhere whitespace-normal">{text}</span>
            {selected && <CheckIcon aria-hidden="true" />}
        </Button>;
    };

    return <>
        {(name || required) && <input className="sr-only" aria-hidden="true" tabIndex={-1} name={name} disabled={disabled}
            value={values[0] ?? ""} onChange={() => {}} required={required}
            onInvalid={(event) => {
                event.preventDefault();
                if (event.currentTarget.form?.querySelector("input:invalid, select:invalid, textarea:invalid") !== event.currentTarget) return;
                setInvalid(true);
                setSearch("");
                setOpen(true);
            }} />}
        <Popover modal={modal} open={open} onOpenChange={(next) => {
            setOpen(next);
            if (next) setSearch("");
        }}>
            <PopoverTrigger asChild>
                <Button id={id} type="button" variant="outline" size={compact ? "sm" : "default"} disabled={disabled}
                    className={cn("justify-between gap-1.5 rounded-md py-2 pr-2 pl-2.5 text-base font-normal", compact ? "w-full min-w-0 text-xs" : "min-w-[min(100%,10rem)] max-w-[min(100%,16rem)]",
                        wrap && "h-auto w-full min-w-0 max-w-none whitespace-normal", triggerClassName)}
                    aria-label={`${label}: ${inputLabel}`} aria-invalid={!!fieldErrorId || (invalid && !values[0]) || undefined}
                    aria-describedby={invalid && !values[0] && open ? errorId : fieldErrorId}>
                    <span className="min-w-0 text-start wrap-anywhere">{inputLabel}</span>
                    <ChevronDownIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                </Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="portal-picker" aria-label={label}
                onKeyDown={handleOptionKeys}
                onOpenAutoFocus={(event) => { event.preventDefault(); searchRef.current?.focus(); }}>
                <Input ref={searchRef} type="search" aria-label={`Поиск: ${label}`} placeholder="Поиск…" value={search} onChange={(event) => setSearch(event.target.value)}
                    aria-describedby={invalid && !values[0] ? errorId : undefined} />
                {invalid && !values[0] && <p id={errorId} role="alert" className="px-2 text-sm text-destructive">Выберите значение</p>}
                <div className="max-h-56 overflow-y-auto p-1">
                    {allLabel && !query && renderOption(allLabel)}
                    {matches.map((option) => renderOption(option.label, option.value))}
                    {!matches.length && <p role="status" className="p-2 text-sm text-muted-foreground">Ничего не найдено</p>}
                </div>
            </PopoverContent>
        </Popover>
    </>;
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
                        <Button
                            key={option.value}
                            type="button"
                            aria-pressed={active}
                            variant={active ? "default" : "outline"}
                            className="min-w-11 px-3"
                            onClick={() => toggle(option.value)}
                        >
                            {option.label}
                        </Button>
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
        <div className="flex flex-wrap items-center gap-1.5">
            <Input
                type="date"
                aria-label={`${label}: с`}
                value={from ?? ""}
                min={min}
                max={max}
                onChange={(event) => onChange({ from: event.target.value || undefined, to })}
                className="w-auto max-w-full flex-auto bg-background"
            />
            <Input
                type="date"
                aria-label={`${label}: по`}
                value={to ?? ""}
                min={from ?? min}
                max={max}
                onChange={(event) => onChange({ from, to: event.target.value || undefined })}
                className="w-auto max-w-full flex-auto bg-background"
            />
        </div>
    </CommonFilterField>
);
