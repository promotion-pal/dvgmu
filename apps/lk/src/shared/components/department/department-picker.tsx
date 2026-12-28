import { handleOptionKeys } from "../filter/option-keys";
import { useState } from "react";
import type { FC, ReactNode } from "react";
import { CheckIcon, ChevronDownIcon } from "lucide-react";
import type { UserEmployeeDepartment } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { DEPARTMENT_FILTER_OPTIONS, departmentOptionLabel } from "@/shared/config/departments";
import { cn } from "@/shared/lib/utils";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover";
import type { DepartmentFilterValue } from "./department-filter";

/** Список подразделений с поиском — общая часть выбора одного и нескольких. */
const DepartmentList: FC<{
    isSelected: (d: UserEmployeeDepartment) => boolean;
    onPick: (d: UserEmployeeDepartment) => void;
    top?: ReactNode;
    filter?: boolean;
}> = ({ isSelected, onPick, top, filter }) => {
    const [query, setQuery] = useState("");
    const q = query.trim().toLowerCase();
    const options = DEPARTMENT_FILTER_OPTIONS.filter(o =>
        (filter || !o.legacy || isSelected(o.value)) &&
        (o.label.toLowerCase().includes(q) || String(o.value).includes(q)));

    return (
        <div className="flex min-h-0 flex-col gap-2" onKeyDown={handleOptionKeys}>
            <Input type="search" autoFocus aria-label="Поиск подразделения" placeholder="Поиск…" value={query} onChange={(e) => setQuery(e.target.value)} />
            <div className="max-h-72 overflow-y-auto p-1">
                {!query && top}
                {options.length === 0 && <p role="status" className="px-2 py-3 text-sm text-muted-foreground">Ничего не найдено</p>}
                {options.map((o) => (
                    <OptionRow key={o.value} selected={isSelected(o.value)} onClick={() => onPick(o.value)}>
                        {o.label}
                    </OptionRow>
                ))}
            </div>
        </div>
    );
};

const OptionRow: FC<{ selected: boolean; onClick: () => void; children: ReactNode }> = ({ selected, onClick, children }) => (
    <button
        type="button" data-option aria-pressed={selected}
        onClick={onClick}
        className={cn(
            "flex min-h-11 w-full items-start gap-2 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent hover:text-accent-foreground",
            selected && "font-medium",
        )}
    >
        <span className="min-w-0 wrap-anywhere">{children}</span>
        {selected && <CheckIcon aria-hidden="true" className="ms-auto size-4 shrink-0" />}
    </button>
);

interface DepartmentMultiPickerProps {
    value: UserEmployeeDepartment[];
    onChange: (value: UserEmployeeDepartment[]) => void;
    disabled?: boolean;
    placeholder?: string;
    className?: string;
}

/** Несколько подразделений: человек в подразделениях, доступ для подразделений. */
export const DepartmentMultiPicker: FC<DepartmentMultiPickerProps> = ({ value, onChange, disabled, placeholder = "—", className }) => {
    const toggle = (d: UserEmployeeDepartment) =>
        onChange(value.includes(d) ? value.filter((x) => x !== d) : [...value, d].sort((a, b) => a - b));
    const summary =
        value.length === 0 ? placeholder : value.length === 1 ? departmentOptionLabel(value[0]) : `${value.length} подразделения`;

    return (
        <Popover>
            <PopoverTrigger asChild>
                <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={disabled}
                    title={value.map(departmentOptionLabel).join("\n")}
                    className={cn("h-auto min-h-8 max-w-64 justify-between gap-1 px-2 py-1 text-left font-normal", className)}
                >
                    <span className={cn("wrap-anywhere whitespace-normal", value.length === 0 && "text-muted-foreground")}>{summary}</span>
                    <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground" />
                </Button>
            </PopoverTrigger>
            <PopoverContent align="start" aria-label="Выбор подразделения" className="portal-picker">
                <DepartmentList isSelected={(d) => value.includes(d)} onPick={toggle} />
                {value.length > 0 && (
                    <Button type="button" variant="ghost" size="sm" className="mt-2 w-full" onClick={() => onChange([])}>
                        Убрать все ({value.length})
                    </Button>
                )}
            </PopoverContent>
        </Popover>
    );
};

interface DepartmentFilterProps {
    id?: string;
    className?: string;
    value: DepartmentFilterValue;
    onChange: (value: DepartmentFilterValue) => void;
    /** false — только подразделения, без «Все»/«Без подразделения» (выбор одного). */
    withAll?: boolean;
}

/** Фильтр списка по одному подразделению. */
export const DepartmentFilter: FC<DepartmentFilterProps> = ({ value, onChange, withAll = true, id, className }) => {
    const [open, setOpen] = useState(false);
    const pick = (v: DepartmentFilterValue) => {
        onChange(v);
        setOpen(false);
    };
    const label =
        value === "all" ? (withAll ? "Все подразделения" : "Выберите подразделение") : value === "none" ? "Без подразделения" : departmentOptionLabel(value);

    return (
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
                <Button id={id} type="button" title={label} variant="outline" className={cn("w-auto h-auto gap-1.5 rounded-md py-2 pr-2 pl-2.5 text-base min-w-[min(12rem,100%)] max-w-[min(18rem,100%)] justify-between text-left font-normal", className)}>
                    <span className="min-w-0 wrap-anywhere">{label}</span>
                    <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground" />
                </Button>
            </PopoverTrigger>
            <PopoverContent align="start" aria-label="Выбор подразделения" className="portal-picker">
                <DepartmentList
                    filter={withAll}
                    isSelected={(d) => value === d}
                    onPick={pick}
                    top={
                        withAll && (
                        <>
                            <OptionRow selected={value === "all"} onClick={() => pick("all")}>Все подразделения</OptionRow>
                            <OptionRow selected={value === "none"} onClick={() => pick("none")}>Без подразделения</OptionRow>
                        </>
                        )
                    }
                />
            </PopoverContent>
        </Popover>
    );
};
