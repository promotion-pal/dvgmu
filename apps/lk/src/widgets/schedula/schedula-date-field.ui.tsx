import { useId, useState } from "react";
import { CalendarIcon } from "lucide-react";
import { ru } from "react-day-picker/locale";
import { Calendar } from "@/widgets/schedula/shared/ui/calendar";
import { cn } from "@/widgets/schedula/shared/lib/utils";
import { Popover, PopoverContent, PopoverTrigger } from "@/widgets/schedula/shared/ui/popover";
import { Button } from "@/widgets/schedula/shared/ui/button";
import { today } from "./schedula.utils";

const localDate = (value: string) => new Date(value + "T00:00:00");
const isoDateFormat = new Intl.DateTimeFormat("sv-SE");

export function SchedulaDateField({ label, name, required, value, min, max, disabled, isDateDisabled, excludeSunday,
    hideLabel, clearable, onChange, compact, open: controlledOpen, onOpenChange }: {
    label: string; value?: string; min?: string; max?: string; disabled?: boolean;
    name?: string; required?: boolean; isDateDisabled?: (date: string) => boolean;
    excludeSunday?: boolean; hideLabel?: boolean; clearable?: boolean; onChange: (value: string) => void;
    compact?: boolean; open?: boolean; onOpenChange?: (open: boolean) => void;
}) {
    const id = useId();
    const [invalid, setInvalid] = useState(false);
    const [localOpen, setLocalOpen] = useState(false);
    const open = controlledOpen ?? localOpen;
    const setOpen = onOpenChange ?? setLocalOpen;
    const selected = value ? localDate(value) : undefined;
    const firstMonth = min ? localDate(min) : undefined;
    const lastMonth = max ? localDate(max) : undefined;
    const reference = selected ?? localDate(today());
    const month = firstMonth && reference < firstMonth ? firstMonth : lastMonth && reference > lastMonth ? lastMonth : reference;
    const choose = (next: string) => { setInvalid(false); setOpen(false); onChange(next); };
    return <div data-schedula-field className="grid min-w-0 gap-1 text-sm">
        <label htmlFor={id} className={hideLabel ? "sr-only" : compact ? "text-xs font-medium text-muted-foreground" : undefined}>{label}</label>
        {(name || required) && <input className="sr-only" aria-hidden="true" tabIndex={-1} name={name} disabled={disabled}
            value={value ?? ""} onChange={() => {}} required={required}
            onInvalid={(event) => {
                event.preventDefault();
                if (event.currentTarget.form?.querySelector("input:invalid, select:invalid, textarea:invalid") !== event.currentTarget) return;
                setInvalid(true);
                setOpen(true);
            }} />}
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
                <Button id={id} type="button" aria-invalid={invalid && !value || undefined} variant="outline" size={compact ? "sm" : "default"} disabled={disabled}
                    className={cn("w-full justify-between font-normal tabular-nums", compact ? "text-xs" : "gap-3 px-3")}>
                    {selected ? selected.toLocaleDateString("ru-RU") : "Выбрать дату"}<CalendarIcon className="text-muted-foreground" />
                </Button>
            </PopoverTrigger>
            <PopoverContent align="start" collisionPadding={12} className="w-auto rounded-lg p-0" aria-label={label}
                onCloseAutoFocus={(event) => { if (controlledOpen !== undefined && document.querySelector('[data-slot="popover-trigger"][data-state="open"]')) event.preventDefault(); }}>
                <Calendar mode="single" required autoFocus locale={ru} today={localDate(today())}
                    selected={selected} defaultMonth={month} startMonth={firstMonth} endMonth={lastMonth}
                    disabled={(day) => Boolean((excludeSunday && day.getDay() === 0) || (firstMonth && day < firstMonth) || (lastMonth && day > lastMonth)
                        || isDateDisabled?.(isoDateFormat.format(day)))}
                    onSelect={(day) => choose(isoDateFormat.format(day))} />
                {clearable && selected && <Button type="button" variant="ghost" className="w-full" onClick={() => choose("")}>Очистить дату</Button>}
            </PopoverContent>
        </Popover>
    </div>;
}
