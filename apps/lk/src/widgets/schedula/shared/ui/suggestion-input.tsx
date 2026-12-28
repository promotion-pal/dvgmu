import { useId, useImperativeHandle, useRef, useState, type ComponentProps } from "react"
import { ChevronDown } from "lucide-react"
import { cn } from "@/widgets/schedula/shared/lib/utils"
import { Popover, PopoverAnchor, PopoverContent } from "./popover"
import { setInputValue } from "./set-input-value"

// Suggestions are optional. Keep the actual input as the registered form field.
export function SuggestionInput({
  suggestions = [], ref, className, onChange, onClick, onKeyDown, ...props
}: ComponentProps<"input"> & { suggestions?: readonly string[] }) {
  const field = useRef<HTMLInputElement>(null)
  useImperativeHandle(ref, () => field.current!, [])
  const listId = useId()
  const [query, setQuery] = useState<string | null>(null)
  const [active, setActive] = useState(-1)
  const values = [...new Set(suggestions.filter(Boolean))]
  const enabled = values.length > 0 && !props.disabled && !props.readOnly
  const search = query?.toLowerCase()
  const options = search === undefined ? [] : values.filter((item) => item.toLowerCase().includes(search))
  const open = enabled && options.length > 0
  const show = (text: string | null) => {
    setQuery(text)
    setActive(-1)
  }
  const choose = (text: string) => {
    if (!field.current || !enabled) return
    setInputValue(field.current, text)
    show(null)
  }

  return (
    <Popover open={open} onOpenChange={(next) => { if (!next) show(null) }}>
      <PopoverAnchor asChild>
        <span className="relative block w-full min-w-0">
          <input
            {...props}
            ref={field}
            className={cn(className, enabled && "pr-9")}
            autoComplete="off"
            role={enabled ? "combobox" : undefined}
            aria-autocomplete={enabled ? "list" : undefined}
            aria-expanded={enabled ? open : undefined}
            aria-controls={open ? listId : undefined}
            aria-activedescendant={open && options[active] ? `${listId}-${active}` : undefined}
            onClick={(event) => {
              onClick?.(event)
              if (enabled && !event.defaultPrevented) show("")
            }}
            onChange={(event) => {
              onChange?.(event)
              if (enabled) show(event.currentTarget.value)
            }}
            onKeyDown={(event) => {
              onKeyDown?.(event)
              if (!enabled || event.defaultPrevented || event.nativeEvent.isComposing) return
              if (event.key === "Enter" && open && options[active]) {
                event.preventDefault()
                choose(options[active])
              } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault()
                if (!open) {
                  show("")
                  setActive(event.key === "ArrowDown" ? 0 : values.length - 1)
                  return
                }
                const next = event.key === "ArrowDown" ? (active + 1) % options.length
                  : active <= 0 ? options.length - 1 : active - 1
                setActive(next)
              }
            }}
          />
          {enabled && <ChevronDown aria-hidden className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted-foreground" />}
        </span>
      </PopoverAnchor>
      <PopoverContent
        role="listbox"
        id={listId}
        aria-label="Подсказки"
        align="start"
        className="max-h-[min(24rem,var(--radix-popover-content-available-height))] w-(--radix-popover-trigger-width) gap-0 overflow-y-auto overscroll-contain rounded-[var(--radius)] p-1"
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onInteractOutside={(event) => { if (event.target === field.current) event.preventDefault() }}
      >
        {options.map((text, i) => (
          <div
            role="option"
            key={text}
            id={`${listId}-${i}`}
            aria-selected={i === active}
            ref={i === active ? (el) => { el?.scrollIntoView({ block: "nearest" }) } : undefined}
            className="flex min-h-11 shrink-0 cursor-pointer items-center rounded-md px-2 py-1.5 wrap-anywhere hover:bg-accent hover:text-accent-foreground aria-selected:bg-accent aria-selected:text-accent-foreground"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => choose(text)}
          >
            {text}
          </div>
        ))}
      </PopoverContent>
    </Popover>
  )
}
