import type { InventoryEmployee, InventoryEmployeeSearchResponse } from "@fesmu/contract/fesmu/service/v1/inventory.service_pb";
import { CheckIcon, ChevronDownIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { handleOptionKeys } from "@/shared/components/filter/option-keys";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover";
import { searchInventoryEmployees } from "./inventory.api";
import { responsibleLabel } from "./inventory.utils";

interface EmployeeRequest {
    query: string;
    offset: number;
    debounce: boolean;
    previous: InventoryEmployee[];
}

function EmployeeSearch({ value, onPick }: { value: string; onPick: (employee: InventoryEmployee) => void }) {
    const [request, setRequest] = useState<EmployeeRequest>({ query: "", offset: 0, debounce: false, previous: [] });
    const [result, setResult] = useState<{ request: EmployeeRequest; page?: InventoryEmployeeSearchResponse }>();
    const search = useRef<HTMLInputElement>(null);
    const lastOption = useRef<HTMLButtonElement>(null);
    useEffect(() => searchInventoryEmployees(request, page => setResult({ request, page })), [request]);

    const loading = result?.request !== request;
    const page = loading ? undefined : result.page;
    const employees = page ? request.previous.concat(page.employees) : request.previous;
    return <>
        <Input ref={search} type="search" aria-label="Поиск сотрудника" placeholder="Поиск по ФИО" maxLength={100}
            autoComplete="off" value={request.query} onChange={event => {
                setRequest({ query: event.target.value, offset: 0, debounce: true, previous: [] });
            }} />
        <div className="max-h-56 overflow-y-auto p-1" aria-busy={loading}>
            {employees.map((employee, index) => {
                const selected = String(employee.userId) === value;
                return <Button data-option key={String(employee.userId)} type="button" variant="ghost" size="sm"
                    ref={index === employees.length - 1 ? lastOption : undefined}
                    className="min-h-11 w-full justify-between text-left font-normal"
                    aria-pressed={selected} onClick={() => onPick(employee)}>
                    <span className="min-w-0 wrap-anywhere">{responsibleLabel(employee.userId, employee.fullName)}</span>
                    {selected && <CheckIcon aria-hidden="true" />}
                </Button>;
            })}
            {page && !employees.length && <p role="status" className="p-2 text-muted-foreground">Сотрудники не найдены</p>}
        </div>
        {loading && <p role="status" className="p-2 text-muted-foreground">Загрузка сотрудников…</p>}
        {!loading && !page && <>
            <p role="alert" className="p-2 text-destructive">Не удалось загрузить сотрудников.</p>
            <Button type="button" variant="outline" onClick={() => {
                (lastOption.current ?? search.current)?.focus();
                setRequest({ ...request, debounce: false });
            }}>Повторить</Button>
        </>}
        {!!page?.nextOffset && <Button type="button" variant="outline" onClick={() => {
            lastOption.current?.focus();
            setRequest({ query: request.query, offset: page.nextOffset, debounce: false, previous: employees });
        }}>Показать ещё</Button>}
    </>;
}

interface ResponsiblePickerProps {
    value: string;
    initialName?: string;
    onChange: (value: string) => void;
    error?: string;
}

export function ResponsiblePicker({ value, initialName, onChange, error }: ResponsiblePickerProps) {
    const [open, setOpen] = useState(false);
    const [name, setName] = useState(initialName);
    const trigger = useRef<HTMLButtonElement>(null);
    const label = responsibleLabel(value, name);
    return <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor="responsibleUserId" className="font-medium">Ответственный</label>
        <div className="flex min-w-0 gap-1">
            <Popover modal open={open} onOpenChange={setOpen}>
                <PopoverTrigger asChild>
                    <Button ref={trigger} id="responsibleUserId" type="button" variant="outline"
                        aria-label={`Ответственный: ${label}`} aria-invalid={!!error} aria-describedby={error ? "responsible-error" : undefined}
                        className="min-w-0 flex-1 justify-between rounded-md px-2.5 text-left text-base font-normal">
                        <span className="min-w-0 wrap-anywhere">{label}</span>
                        <ChevronDownIcon aria-hidden="true" className="text-muted-foreground" />
                    </Button>
                </PopoverTrigger>
                <PopoverContent align="start" className="portal-picker" aria-label="Ответственный" onKeyDown={handleOptionKeys}>
                    {open && <EmployeeSearch value={value} onPick={employee => {
                        setName(employee.fullName);
                        onChange(String(employee.userId));
                        setOpen(false);
                    }} />}
                </PopoverContent>
            </Popover>
            {value && <Button type="button" variant="ghost" size="icon" aria-label="Снять назначение ответственного" onClick={() => {
                onChange("");
                trigger.current?.focus();
            }}><XIcon aria-hidden="true" /></Button>}
        </div>
        {error && <span id="responsible-error" role="alert" className="text-sm text-destructive">{error}</span>}
    </div>;
}
