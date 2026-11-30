import { useId, useState } from "react";
import { CalendarIcon } from "lucide-react";
import { ru } from "react-day-picker/locale";
import { Calendar } from "@/shared/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover";
import { Button } from "@/shared/ui/button";
import { today } from "./schedula.utils";

const localDate = (value: string) => new Date(value + "T00:00:00");
const isoDateFormat = new Intl.DateTimeFormat("sv-SE");

export function SchedulaDateField({ label, value, min, max, disabled, hideLabel, clearable, onChange }: {
    label: string; value?: string; min?: string; max?: string; disabled?: boolean;
    hideLabel?: boolean; clearable?: boolean; onChange: (value: string) => void;
}) {
    const id = useId();
    const [open, setOpen] = useState(false);
    const selected = value ? localDate(value) : undefined;
    const firstMonth = min ? localDate(min) : undefined;
    const lastMonth = max ? localDate(max) : undefined;
    const reference = selected ?? localDate(today());
    const month = firstMonth && reference < firstMonth ? firstMonth : lastMonth && reference > lastMonth ? lastMonth : reference;
    const choose = (next: string) => { onChange(next); setOpen(false); };
    return <div className="grid min-w-0 gap-1 text-sm">
        <label htmlFor={id} className={hideLabel ? "sr-only" : undefined}>{label}</label>
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
                <Button id={id} type="button" variant="outline" disabled={disabled} className="w-full justify-between gap-3 px-3 font-normal tabular-nums">
                    {selected ? selected.toLocaleDateString("ru-RU") : "Выбрать дату"}<CalendarIcon className="text-muted-foreground" />
                </Button>
            </PopoverTrigger>
            <PopoverContent align="start" collisionPadding={12} className="w-auto rounded-lg p-0" aria-label={label}>
                <Calendar mode="single" required autoFocus locale={ru} today={localDate(today())}
                    selected={selected} defaultMonth={month} startMonth={firstMonth} endMonth={lastMonth}
                    disabled={(day) => Boolean((firstMonth && day < firstMonth) || (lastMonth && day > lastMonth))}
                    onSelect={(day) => choose(isoDateFormat.format(day))} />
                {clearable && selected && <Button type="button" variant="ghost" className="w-full" onClick={() => choose("")}>Очистить дату</Button>}
            </PopoverContent>
        </Popover>
    </div>;
}
