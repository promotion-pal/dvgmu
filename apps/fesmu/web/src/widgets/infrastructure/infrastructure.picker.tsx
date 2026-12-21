import type { Infrastructure } from "@fesmu/contract/fesmu/entity/v1/infrastructure.entity_pb";
import { cn } from "@/shared/lib/utils";
import { handleOptionKeys } from "@/shared/components/filter/option-keys";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover";
import { CheckIcon, ChevronDownIcon, SearchIcon } from "lucide-react";
import type { FC } from "react";
import { useMemo, useRef, useState } from "react";
import { floorLabel, groupByFloor, matchesSearch, sortInfrastructure } from "./infrastructure.filter";

interface InfrastructurePickerProps {
    list: Infrastructure[];
    value?: bigint;
    onChange: (value: bigint | undefined) => void;
    allLabel?: string;
    className?: string;
}

/** Room filter for long room lists: a search box over the rooms grouped by
 * floor, in place of a plain dropdown of a couple of hundred lines. */
const InfrastructurePicker: FC<InfrastructurePickerProps> = ({
    list,
    value,
    onChange,
    allLabel = "Все помещения",
    className,
}) => {
    const [open, setOpen] = useState(false);
    const [search, setSearch] = useState("");

    const searchRef = useRef<HTMLInputElement>(null);
    const sorted = useMemo(() => sortInfrastructure(list), [list]);
    const groups = useMemo(() => {
        const query = search.trim().toLowerCase();
        return groupByFloor(sorted.filter((item) => matchesSearch(item, query)));
    }, [sorted, search]);

    const selected = value !== undefined ? list.find((item) => item.id === value) : undefined;

    const selectedLabel = selected ? `${selected.title}${selected.floor ? ` · ${selected.floor} эт.` : ""}` : allLabel;

    const choose = (next: bigint | undefined) => {
        onChange(next);
        setOpen(false);
        setSearch("");
    };

    return (
        <Popover open={open} onOpenChange={(next) => {
            setOpen(next);
            if (next) setSearch("");
        }}>
            <PopoverTrigger asChild>
                <Button
                    type="button"
                    variant="outline"
                    aria-label={`Помещение: ${selectedLabel}`}
                    className={cn(
                        "min-w-[min(100%,15rem)] justify-between text-base font-normal",
                        className,
                    )}
                >
                    <span className={cn("min-w-0 text-left wrap-anywhere", !selected && "text-muted-foreground")}>
                        {selectedLabel}
                    </span>
                    <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground" />
                </Button>
            </PopoverTrigger>

            <PopoverContent onKeyDown={handleOptionKeys} aria-label="Выбор помещения" align="start"
                className="w-[max(18rem,var(--radix-popover-trigger-width))] max-w-[calc(100vw-2rem)] gap-2 p-2"
                onOpenAutoFocus={(event) => { event.preventDefault(); searchRef.current?.focus(); }}>
                <div className="relative shrink-0">
                    <SearchIcon className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                        ref={searchRef} type="search" aria-label="Поиск помещения"
                        value={search}
                        onChange={(event) => setSearch(event.target.value)}
                        placeholder="Номер или название"
                        className="pl-8"
                    />
                </div>

                <div className="max-h-80 overflow-y-auto p-1">
                    {!search.trim() && <PickerOption label={allLabel} active={value === undefined} onClick={() => choose(undefined)} />}

                    {groups.map((group) => (
                        <div key={group.floor}>
                            <p className="bg-popover px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground">
                                {floorLabel(group.floor)}
                            </p>
                            {group.items.map((item) => (
                                <PickerOption
                                    key={item.id.toString()}
                                    label={item.title}
                                    active={item.id === value}
                                    onClick={() => choose(item.id)}
                                />
                            ))}
                        </div>
                    ))}

                    {groups.length === 0 && (
                        <p role="status" className="px-2 py-3 text-center text-xs text-muted-foreground">Ничего не найдено</p>
                    )}
                </div>
            </PopoverContent>
        </Popover>
    );
};

interface PickerOptionProps {
    label: string;
    active: boolean;
    onClick: () => void;
}
const PickerOption: FC<PickerOptionProps> = ({ label, active, onClick }) => (
    <Button
        type="button" variant="ghost" data-option aria-pressed={active}
        onClick={onClick}
        className={cn(
            "w-full justify-between rounded-md px-2 py-1.5 text-left font-normal",
            active && "bg-muted font-medium text-brand",
        )}
    >
        <span className="min-w-0 text-left wrap-anywhere">{label}</span>
        {active && <CheckIcon className="size-4 shrink-0" />}
    </Button>
);

export { InfrastructurePicker };
