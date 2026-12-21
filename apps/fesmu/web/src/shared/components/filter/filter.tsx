import type { FC, PropsWithChildren } from "react";
import { SearchIcon, SlidersHorizontal } from "lucide-react";
import { cn } from "@/shared/lib/utils";

interface CommonFilterProps extends PropsWithChildren {
    count?: number;
    className?: string;
}

export const CommonFilter: FC<CommonFilterProps> = ({ count, children, className }) => {
    return (
        <section className={cn("w-full min-w-0 max-w-full flex flex-wrap items-center gap-4 p-4 bg-muted rounded-2xl", className)}>
            <div className="flex items-center gap-2.5 text-muted-foreground text-sm font-medium flex-wrap">
                <SlidersHorizontal className="size-4 text-primary" />
                <span>Фильтры</span>

                {typeof count === "number" && (
                    <span className="flex items-center justify-center px-2 py-1 text-xs font-medium text-primary-foreground bg-primary rounded-full">
                        {count}
                    </span>
                )}
            </div>

            <div className="min-w-0 max-w-full flex-[1_1_28rem]">
                <div className="flex min-w-0 items-end gap-3 flex-wrap *:min-w-0 *:max-w-full">
                    {children}
                </div>
            </div>
        </section>
    );
};

interface CommonSearchInputProps {
    value: string;
    onChange: (value: string) => void;
    placeholder?: string;
    className?: string;
}

export const CommonSearchInput: FC<CommonSearchInputProps> = ({
    value,
    onChange,
    placeholder = "Поиск...",
    className,
}) => {
    return (
        <div className={cn("relative min-w-0 max-w-full", className)}>
            <SearchIcon className="absolute left-2.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
            <input
                type="search"
                aria-label={placeholder}
                value={value}
                onChange={(e) => onChange(e.target.value)}
                placeholder={placeholder}
                className="min-h-11 w-72 max-w-full rounded-full border border-input bg-background py-2 ps-9 pe-3 text-base placeholder:text-muted-foreground"
            />
        </div>
    );
};
