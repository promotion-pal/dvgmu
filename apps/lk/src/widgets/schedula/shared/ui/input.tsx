import { SuggestionInput } from "@/widgets/schedula/shared/ui/suggestion-input"
import { DateTimeInput } from "./date-time-input"
import * as React from "react"

import { cn } from "@/widgets/schedula/shared/lib/utils"

function Input({ className, type, suggestions, ...props }: React.ComponentProps<"input"> & { suggestions?: readonly string[] }) {
  const Control = type === "date" || type === "time" || type === "datetime-local" ? DateTimeInput : suggestions ? SuggestionInput : "input"
  return (
    <Control
      {...(suggestions && { suggestions })}
      type={type}
      data-slot="input"
      className={cn(
        "min-h-11 w-full min-w-0 rounded-md border border-input bg-transparent px-2.5 py-1 text-base transition-[color,box-shadow] outline-none file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:bg-muted dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40",
        className
      )}
      {...props}
    />
  )
}

export { Input }
