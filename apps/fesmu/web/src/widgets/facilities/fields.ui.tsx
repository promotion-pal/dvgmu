import type { ReactNode } from "react";

export function Field({ title, children }: { title: string; children: ReactNode }) {
    return <label className="grid min-w-0 gap-1 text-sm font-medium in-[.portal-filters]:text-muted-foreground">{title}{children}</label>;
}

export const selectClass = "min-h-11 min-w-0 max-w-full rounded-md border border-input bg-background px-2 text-base";
