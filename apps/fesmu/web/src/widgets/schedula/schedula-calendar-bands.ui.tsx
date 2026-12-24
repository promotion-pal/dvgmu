import { useRef, type ReactNode } from "react";
import { ChevronRightIcon } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/shared/ui/dialog";
import { cn } from "@/shared/lib/utils";
import { bandRange, calendarBands, lessonCountLabel, type StartGroup } from "./schedula-calendar-bands.utils";
import { educationStarts } from "./schedula-education-grid.utils";
import { calendarEventsByStart, dateLabel, timeLabel } from "./schedula.utils";
import type { CalendarEvent } from "./schedula-calendar-grid.ui";

type RenderEvent = (event: CalendarEvent, inGroup?: boolean) => ReactNode;

function Band({ date, index, groups, renderEvent, list }: {
    date: string; index: number; groups: StartGroup[]; renderEvent: RenderEvent; list?: boolean;
}) {
    const listRef = useRef<HTMLDivElement>(null);
    const count = groups.reduce((sum, group) => sum + group.events.length, 0);
    const title = bandRange(index, groups[0].start);
    const label = lessonCountLabel(count);
    if (list && count === 1) return <div>
        <h3 className="font-medium">{title}</h3>
        {renderEvent(groups[0].events[0], true)}
    </div>;
    return <Dialog>
        <DialogTrigger className="grid w-full min-w-0 cursor-pointer gap-2 rounded-xl border bg-card p-2 text-left text-sm wrap-anywhere hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring">
            {!list && <span className="sr-only">{dateLabel(date)} · {title}</span>}
            <span className="flex flex-wrap items-center justify-between gap-1 font-semibold text-brand">
                {list && <span>{title}</span>}
                <span className="flex items-center gap-1">{label}<ChevronRightIcon className="size-4" /></span>
            </span>
            <span className={cn("gap-1 tabular-nums", list ? "flex flex-wrap" : "grid")}>
                {groups.map(({ start, events }) => <span key={start} className="flex items-center justify-between gap-2 rounded-md bg-muted px-2 py-1">
                    <span className="font-mono">{timeLabel(start)}</span>
                    <span className="text-muted-foreground"><span aria-hidden>{events.length}</span><span className="sr-only">{lessonCountLabel(events.length)}</span></span>
                </span>)}
            </span>
            {count === 1 && <span>{groups[0].events[0].subject?.name}</span>}
        </DialogTrigger>
        <DialogContent data-schedula aria-describedby={undefined} className="flex max-h-[90dvh] flex-col gap-3 sm:max-w-2xl">
            <DialogHeader>
                <DialogTitle>{dateLabel(date)} · {label}</DialogTitle>
                <p className="text-muted-foreground">{title}</p>
            </DialogHeader>
            {groups.length > 1 && <div className="flex max-h-[20dvh] shrink-0 flex-wrap gap-1 overflow-y-auto p-1" role="group" aria-label="Перейти ко времени начала">
                {groups.map(({ start }, position) => <Button key={start} variant="outline" size="sm" className="font-mono" onClick={() => {
                    const section = listRef.current?.children[position];
                    if (!(section instanceof HTMLElement)) return;
                    section.focus({ preventScroll: true });
                    section.scrollIntoView({ block: "start" });
                }}>{timeLabel(start)}</Button>)}
            </div>}
            <div ref={listRef} className="min-h-0 overflow-y-auto overscroll-contain p-1">
                {groups.map(({ start, events }) => <div key={start} tabIndex={-1} className="schedule-timeline">
                    {events.map(event => renderEvent(event, true))}
                </div>)}
            </div>
        </DialogContent>
    </Dialog>;
}

export function CalendarDayBands({ date, items, renderEvent }: { date: string; items: CalendarEvent[]; renderEvent: RenderEvent }) {
    const groups = calendarEventsByStart(items);
    return <div className="mt-3 space-y-3">
        {calendarBands(groups).map((band, index) => band.length > 0 &&
            <Band key={index} list date={date} index={index} groups={band} renderEvent={renderEvent} />)}
        {groups.get(undefined)?.map(event => renderEvent(event, true))}
    </div>;
}

export function CalendarBandRows({ columns, renderEvent }: {
    columns: { date: string; bands?: StartGroup[][] }[]; renderEvent: RenderEvent;
}) {
    const earliest = Math.min(...columns.map(column => column.bands?.[0][0]?.start ?? educationStarts[0]));
    return educationStarts.map((start, index) => <tr key={start} className="border-b last:border-0">
        <th scope="row" className="sticky left-0 bg-card px-2 py-3 align-top">
            <span className="mt-1 block font-mono text-xs font-normal text-muted-foreground">{bandRange(index, earliest)}</span>
        </th>
        {columns.map(({ date, bands }) => <td key={date} className="border-l p-1 align-top">
            {!!bands?.[index].length && <Band date={date} index={index} groups={bands[index]} renderEvent={renderEvent} />}
        </td>)}
    </tr>);
}
