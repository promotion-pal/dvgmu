import { useImperativeHandle, useRef, useState, type ComponentProps } from "react"
import { CalendarIcon, ClockIcon } from "lucide-react"
import { Calendar } from "./calendar"
import { Button } from "./button"
import { Popover, PopoverContent, PopoverTrigger } from "./popover"
import "./date-time-input.css"

const pad = (n: number) => String(n).padStart(2, "0")
const localDay = (day: Date) => [day.getFullYear(), pad(day.getMonth() + 1), pad(day.getDate())].join("-")
const parseDay = (iso: string) => (iso ? new Date(iso + "T00:00:00") : undefined)
const clamp = (value: string, min: string, max: string) =>
  min && value < min ? min : max && value > max ? max : value

function TimeColumn({
  label,
  value,
  min,
  max,
  choose,
}: {
  label: string
  value: number
  min: number
  max: number
  choose: (value: number) => void
}) {
  return (
    <div className="flex-1 text-center">
      <div className="mb-1 text-xs font-medium text-muted-foreground">{label}</div>
      <div
        role="listbox"
        aria-label={label}
        className="grid max-h-40 gap-1 overflow-y-auto overscroll-contain rounded-lg bg-muted p-1 tabular-nums"
      >
        {Array.from({ length: max - min + 1 }, (_, index) => {
          const n = index + min
          const selected = n === value
          return (
            <button
              type="button"
              role="option"
              aria-selected={selected}
              key={n}
              className="min-h-9 rounded-lg hover:bg-action-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring aria-selected:bg-primary aria-selected:text-primary-foreground"
              tabIndex={selected ? 0 : -1}
              ref={
                selected
                  ? (el) => {
                      el?.scrollIntoView({ block: "nearest" })
                    }
                  : undefined
              }
              onClick={() => choose(n)}
              onKeyDown={(event) => {
                const next = new Map([
                  ["ArrowUp", n - 1],
                  ["ArrowDown", n + 1],
                  ["Home", min],
                  ["End", max],
                ]).get(event.key)
                if (next === undefined) return
                event.preventDefault()
                if (next < min || next > max) return
                choose(next)
                event.currentTarget.parentElement?.querySelectorAll("button")[next - min]?.focus()
              }}
            >
              {pad(n)}
            </button>
          )
        })}
      </div>
    </div>
  )
}

// Read the live form value each time the picker opens, including resets and
// values set by react-hook-form (e.g. picking a free room interval).
function Picker({ input, commit }: { input: HTMLInputElement; commit: (value: string) => void }) {
  const hasDay = input.type !== "time"
  const hasTime = input.type !== "date"
  const seconds = Number(input.step) > 0 && Number(input.step) < 60
  const now = new Date()
  const today = localDay(now)
  const min = hasDay ? input.min.slice(0, 10) : ""
  const max = hasDay ? input.max.slice(0, 10) : ""
  const [day, setDay] = useState(hasDay ? input.value.slice(0, 10) : "")
  const start = clamp(day || today, min, max)
  const timeBound = (bound: string) => (hasDay ? (bound.startsWith(start + "T") ? bound.slice(11) : "") : bound)
  const lower = timeBound(input.min) || "00:00"
  const upper = timeBound(input.max) || "23:59"
  const [draft, setDraft] = useState(
    (hasDay ? input.value.split("T")[1] : input.value) || now.toTimeString().slice(0, 8),
  )
  const time = clamp(draft.slice(0, 5), lower.slice(0, 5), upper.slice(0, 5))
  const [hours, minutes] = time.split(":").map(Number)
  const minSec = lower.startsWith(time) ? Number(lower.slice(6, 8)) : 0
  const maxSec = upper.startsWith(time) ? Number(upper.slice(6, 8)) : 59
  const sec = clamp(draft.slice(6, 8) || "00", pad(minSec), pad(maxSec))
  const value = time + (seconds ? ":" + sec : "")
  const date = parseDay(hasTime ? start : day)
  const first = parseDay(min)
  const last = parseDay(max)
  return (
    <>
      {hasDay && (
        <Calendar
          mode="single"
          required
          autoFocus
          selected={date}
          defaultMonth={parseDay(start)}
          startMonth={first}
          endMonth={last}
          disabled={(d) => Boolean((first && d < first) || (last && d > last))}
          onSelect={(d) => (hasTime ? setDay(localDay(d)) : commit(localDay(d)))}
        />
      )}
      {hasTime && (
        <div className="flex gap-2 p-3">
          <TimeColumn
            label="Часы"
            value={hours}
            min={Number(lower.slice(0, 2))}
            max={Number(upper.slice(0, 2))}
            choose={(h) => setDraft(pad(h) + ":" + pad(minutes) + ":" + sec)}
          />
          <TimeColumn
            label="Минуты"
            value={minutes}
            min={lower.startsWith(pad(hours)) ? Number(lower.slice(3, 5)) : 0}
            max={upper.startsWith(pad(hours)) ? Number(upper.slice(3, 5)) : 59}
            choose={(m) => setDraft(pad(hours) + ":" + pad(m) + ":" + sec)}
          />
          {seconds && (
            <TimeColumn
              label="Секунды"
              value={Number(sec)}
              min={minSec}
              max={maxSec}
              choose={(s) => setDraft(time + ":" + pad(s))}
            />
          )}
        </div>
      )}
      <div className="flex items-center justify-between gap-2 border-t p-2">
        <Button type="button" size="sm" variant="ghost" onClick={() => commit("")}>
          Очистить
        </Button>
        {hasTime ? (
          <Button type="button" size="sm" onClick={() => commit(hasDay ? start + "T" + value : value)}>
            Готово
          </Button>
        ) : (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={today !== clamp(today, min, max)}
            onClick={() => commit(today)}
          >
            Сегодня
          </Button>
        )}
      </div>
    </>
  )
}

export function DateTimeInput({ ref, onKeyDown, onClick, ...props }: ComponentProps<"input">) {
  const field = useRef<HTMLInputElement>(null)
  useImperativeHandle(ref, () => field.current!, [])
  const [active, setActive] = useState<HTMLInputElement | null>(null)
  const locked = props.disabled || props.readOnly
  const label =
    props.type === "time" ? "Выбрать время" : props.type === "date" ? "Выбрать дату" : "Выбрать дату и время"
  const open = (next: boolean) => setActive(next && !locked ? field.current : null)
  function commit(value: string) {
    if (!active || locked) return
    // Use the native setter so React observes the same input event as typing.
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(active, value)
    active.dispatchEvent(new Event("input", { bubbles: true }))
    open(false)
  }
  return (
    <span className="portal-date-input">
      <input
        {...props}
        ref={field}
        onKeyDown={(event) => {
          onKeyDown?.(event)
          if (
            !locked &&
            !event.defaultPrevented &&
            (event.key === " " || (event.altKey && event.key === "ArrowDown"))
          ) {
            event.preventDefault()
            open(true)
          }
        }}
        onClick={(event) => {
          onClick?.(event)
          if (!locked && !event.defaultPrevented && window.matchMedia("(pointer: coarse)").matches) {
            event.preventDefault()
            open(true)
          }
        }}
      />
      <Popover open={!!active && !locked} onOpenChange={open}>
        <PopoverTrigger asChild>
          <button
            type="button"
            data-slot="date-trigger"
            disabled={locked}
            aria-label={label}
            className="grid size-9 place-items-center rounded-full text-muted-foreground hover:bg-action-hover hover:text-brand focus-visible:outline-2 focus-visible:outline-ring"
          >
            {props.type === "time" ? <ClockIcon size={16} /> : <CalendarIcon size={16} />}
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          aria-label={label}
          className="max-h-(--radix-popover-content-available-height) w-fit min-w-56 max-w-[calc(100vw-1rem)] gap-0 overflow-auto p-0"
        >
          {active && <Picker input={active} commit={commit} />}
        </PopoverContent>
      </Popover>
    </span>
  )
}
