import type { PropsWithChildren } from "react";
import { cn } from "@/shared/lib/utils";

export function TaskToggleRow({ children, className }: PropsWithChildren<{ className?: string }>) {
  return (
    <label className={cn(
      "portal-action-row flex min-h-11 min-w-0 cursor-pointer items-center gap-2 rounded-xl px-2 py-1.5 text-sm wrap-anywhere has-disabled:cursor-not-allowed",
      "[&>input[type=checkbox]]:size-5 [&>input[type=checkbox]]:shrink-0 [&>input[type=checkbox]]:accent-primary",
      className,
    )}>
      {children}
    </label>
  );
}
