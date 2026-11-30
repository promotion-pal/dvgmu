import { useId, useState } from "react";
import { CalendarIcon } from "lucide-react";
import { ru } from "react-day-picker/locale";
import { Calendar } from "@/shared/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover";
import { Button } from "@/shared/ui/button";
import { today } from "./schedula.utils";

const localDate = (value: string) => new Date(value + "T00:00:00");
const isoDateFormat = new Intl.DateTimeFormat("sv-SE");

export function SchedulaDateField({ label, value, min, max, disabled, onChange }: {
    label: string; value: string; min: string; max: string; disabled: boolean; onChange: (value: string) => void;
}) {
    const id = useId();
    const [open, setOpen] = useState(false);
    const selected = localDate(value);
    return <div className="grid min-w-0 gap-1 text-sm">
        <label htmlFor={id}>{label}</label>
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
                <Button id={id} type="button" variant="outline" disabled={disabled} className="w-full justify-between gap-3 px-3 font-normal tabular-nums">
                    {selected.toLocaleDateString("ru-RU")}<CalendarIcon className="text-muted-foreground" />
                </Button>
            </PopoverTrigger>
            <PopoverContent align="start" collisionPadding={12} className="w-auto rounded-lg p-0" aria-label={label}>
                <Calendar mode="single" required autoFocus locale={ru} today={localDate(today())}
                    selected={selected} defaultMonth={localDate(value < min ? min : value)}
                    startMonth={localDate(min)} endMonth={localDate(max)} disabled={[{ before: localDate(min) }, { after: localDate(max) }]}
                    onSelect={(day) => { onChange(isoDateFormat.format(day)); setOpen(false); }} />
            </PopoverContent>
        </Popover>
    </div>;
}
