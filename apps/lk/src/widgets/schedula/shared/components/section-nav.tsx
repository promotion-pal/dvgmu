import type { PropsWithChildren } from "react";
import { cn } from "@/widgets/schedula/shared/lib/utils";
import { Button } from "@/widgets/schedula/shared/ui/button";

export function SectionNav({ label, className, children }: PropsWithChildren<{ label: string; className?: string }>) {
    return (
        <nav className={cn("flex flex-wrap gap-2 border-b pb-2", className)} aria-label={label}>
            {children}
        </nav>
    );
}

export function SectionButton({ active, onClick, children }: PropsWithChildren<{ active: boolean; onClick: () => void }>) {
    return (
        <Button type="button" aria-pressed={active} variant={active ? "default" : "ghost"} onClick={onClick}>
            {children}
        </Button>
    );
}
