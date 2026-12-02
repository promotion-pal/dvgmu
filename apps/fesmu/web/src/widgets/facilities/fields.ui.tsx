import type { ReactNode } from "react";

export function Field({ title, children }: { title: string; children: ReactNode }) {
    return <label className="grid gap-1 text-sm font-medium">{title}{children}</label>;
}

export const selectClass = "h-9 rounded-md border border-input bg-background px-2 text-sm";
