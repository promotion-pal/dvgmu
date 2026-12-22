import { useId, useState, type FC, type PropsWithChildren, type ReactNode } from "react";
import { ChevronDown, SearchIcon, SlidersHorizontal } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import { Button } from "@/shared/ui/button";

interface CommonFilterProps extends PropsWithChildren {
    count?: number;
    className?: string;
    /** Search remains available when the other controls are collapsed. */
    search?: ReactNode;
    defaultExpanded?: boolean;
    collapsedSummary?: string;
    onReset?: () => void;
}

export const CommonFilter: FC<CommonFilterProps> = ({
    count, search, children, className, defaultExpanded = true, collapsedSummary, onReset,
}) => {
    const [expanded, setExpanded] = useState(defaultExpanded);
    const panelId = useId();
    // Complex toolbars with their own search and reset stay visible as one unit.
    const collapsible = Boolean(search && children);

    return (
        <section aria-label="Поиск и фильтры" className={cn("portal-filters flex w-full min-w-0 flex-wrap items-end gap-3 rounded-2xl bg-muted p-4", className)}>
            {collapsible && (
                <Button type="button" variant="outline" aria-expanded={expanded} aria-controls={panelId}
                    onClick={() => setExpanded(!expanded)}>
                    <SlidersHorizontal className="text-brand" />
                    Фильтры
                    <ChevronDown className={cn("text-brand", expanded && "rotate-180")} />
                </Button>
            )}
            {search && <div className="min-w-0 flex-[1_1_21rem] max-w-[30rem] [&>label]:w-full">{search}</div>}
            {children && (
                <div id={panelId} hidden={collapsible && !expanded} className="min-w-0 max-w-full">
                    <div className="flex min-w-0 flex-wrap items-end gap-3 *:min-w-0 *:max-w-full">
                        {children}
                    </div>
                </div>
            )}
            {!expanded && collapsedSummary && <span className="min-w-0 max-w-full self-center text-sm wrap-anywhere text-muted-foreground">{collapsedSummary}</span>}
            {onReset && (
                <Button type="button" variant="ghost" className="text-brand hover:bg-background" onClick={onReset}>
                    Сбросить
                </Button>
            )}
            {typeof count === "number" && (
                <span role="status" className="ms-auto flex min-h-11 flex-wrap items-center gap-x-1.5 text-sm text-muted-foreground">
                    Найдено <strong className="font-semibold text-foreground tabular-nums">{count}</strong>
                </span>
            )}
        </section>
    );
};

interface CommonSearchInputProps {
    value: string;
    onChange: (value: string) => void;
    placeholder?: string;
    "aria-label"?: string;
    className?: string;
}

export const CommonSearchInput: FC<CommonSearchInputProps> = ({
    value,
    onChange,
    placeholder = "Поиск...",
    "aria-label": label = placeholder,
    className,
}) => (
    <label className={cn("flex w-[23rem] min-w-0 max-w-full flex-col gap-1", className)}>
        <span className="text-xs font-medium text-muted-foreground">Поиск</span>
        <span className="relative">
            <SearchIcon aria-hidden="true" className="pointer-events-none absolute start-4 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <input
                type="search"
                aria-label={label}
                value={value}
                onChange={(e) => onChange(e.target.value)}
                placeholder={placeholder}
                className="min-h-11 w-full rounded-control border border-input bg-background py-2 ps-10 pe-4 text-base placeholder:text-muted-foreground"
            />
        </span>
    </label>
);
