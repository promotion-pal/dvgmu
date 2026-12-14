import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, SlidersHorizontalIcon, XIcon } from "lucide-react";
import { Popover as PopoverPrimitive } from "radix-ui";
import type { Event, PublicEvent } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import { ChangeType, EventStatus } from "@fesmu/contract/schedula/enum/schedule.enum_pb";
import { cn } from "@/shared/lib/utils";
import { Button } from "@/shared/ui/button";
import { CollapsibleTrigger } from "@/shared/ui/collapsible";
import { Dialog, DialogClose, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/shared/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover";
import { addDays, calendarEventTiming, calendarEventsByStart, changeTypes, dateLabel, eventFields, eventStatuses, eventSubjectBorder, eventTime, eventTypes, isDepartmentMakeup, isSunday, mobileCalendarRange, scheduleDate, scheduleDayInRange, timeLabel } from "./schedula.utils";

export type CalendarEvent = Event | PublicEvent;
const lessonCountRules = new Intl.PluralRules("ru");
const calendarCardStyle = "flex h-36 w-full min-w-0 cursor-pointer flex-col gap-0.5 overflow-hidden rounded-lg border border-s-3 bg-card px-2 py-1.5 text-left text-xs leading-4 wrap-anywhere transition-colors hover:bg-primary/10 focus-visible:bg-primary/10 focus-visible:outline-2 focus-visible:outline-ring @sm/list:h-24 @sm/list:flex-row @sm/list:gap-4 @sm/list:px-3 @sm/list:py-2";
const calendarTimeStyle = "shrink-0 font-mono font-semibold @sm/list:w-24 @sm/list:text-sm";

function lessonCountLabel(count: number) {
    const form = lessonCountRules.select(count);
    return `${count} ${form === "one" ? "пара" : form === "few" ? "пары" : "пар"}`;
}

const mobileWeekday = new Intl.DateTimeFormat("ru-RU", { weekday: "short", timeZone: "UTC" });
const mobileWeekLabel = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export function MobileCalendarNav({ from, to, day, today, days, loaded, list, onDay, onList, onToday, canLeaveRange, paging }: {
    from: string; to: string; day?: string; today: string; days: Map<string, CalendarEvent[]>; loaded: boolean; list: boolean;
    onDay: (day: string) => void; onList: (list: boolean) => void; onToday: () => void; canLeaveRange: boolean;
    paging?: { previous?: string; next?: string };
}) {
    const { dateFrom: monday, dateTo: saturday } = mobileCalendarRange(day || from);
    const adjacentDay = (offset: number) => {
        const target = scheduleDate(addDays(day || from, offset));
        if (!target) return;
        const bounded = scheduleDayInRange(target, from, to);
        if (bounded && (bounded < monday || bounded > saturday)) return bounded;
        return canLeaveRange ? target : undefined;
    };
    const previous = paging ? paging.previous : adjacentDay(-7);
    const next = paging ? paging.next : adjacentDay(7);
    return <div className="min-w-0 space-y-2">
        <div className="flex flex-wrap items-center gap-2">
            <div role="group" aria-label="Вид расписания" className="flex rounded-lg bg-muted p-0.5">
                <Button size="sm" variant={list ? "ghost" : "outline"} aria-pressed={!list} onClick={() => onList(false)}>День</Button>
                <Button size="sm" variant={list ? "outline" : "ghost"} aria-pressed={list} onClick={() => onList(true)}>Список</Button>
            </div>
            <Button size="sm" variant="ghost" disabled={isSunday(today)} onClick={onToday}>Сегодня</Button>
            <CollapsibleTrigger asChild><Button size="sm" variant="outline"><SlidersHorizontalIcon />Фильтры</Button></CollapsibleTrigger>
        </div>
        {!list && <div role="group" aria-label="Выбор дня" className="grid grid-cols-6 gap-1">
            {Array.from({ length: 6 }, (_, index) => {
                const date = scheduleDate(addDays(monday, index));
                if (!date) return null;
                const inRange = from <= date && date <= to;
                const count = loaded && inRange ? (days.get(date)?.filter((event) => event.status !== EventStatus.CANCELLED).length ?? 0) : undefined;
                return <Button key={date} disabled={!inRange} variant={date === day ? "default" : "outline"}
                    aria-pressed={date === day} aria-current={date === today ? "date" : undefined}
                    aria-label={[dateLabel(date), count !== undefined && lessonCountLabel(count)].filter(Boolean).join(", ")}
                    className="h-auto min-w-0 flex-col gap-0 px-0 py-1.5 leading-tight tabular-nums" onClick={() => onDay(date)}>
                    <span className="text-xs capitalize">{mobileWeekday.format(new Date(date))}</span>
                    <span className="text-lg font-semibold">{Number(date.slice(8))}</span>
                    <span className="text-xs font-normal opacity-75">{count ?? "—"}</span>
                </Button>;
            })}
        </div>}
        <div className="flex items-center justify-between gap-2">
            <Button size="icon-sm" variant="ghost" aria-label="Предыдущая неделя" disabled={!previous}
                onClick={() => previous && onDay(previous)}><ChevronLeftIcon /></Button>
            <span className="text-sm text-muted-foreground">{mobileWeekLabel.formatRange(new Date(monday), new Date(saturday))}</span>
            <Button size="icon-sm" variant="ghost" aria-label="Следующая неделя" disabled={!next}
                onClick={() => next && onDay(next)}><ChevronRightIcon /></Button>
        </div>
    </div>;
}

function calendarColumn(date: string, items: CalendarEvent[]) {
    const groups = calendarEventsByStart(items);
    const blocks = [];
    let lanes: number[] = [];
    for (const [start, events] of [...groups].sort(([a], [b]) => (a ?? Infinity) - (b ?? Infinity))) {
        if (start === undefined) continue;
        const duration = events.reduce((max, event) => Math.max(max, calendarEventTiming(event)?.durationMinutes ?? 0), 0);
        const end = start + (duration || 60);
        if (lanes.every(finish => finish <= start)) lanes = [];
        const free = lanes.findIndex(finish => finish <= start);
        const lane = free < 0 ? lanes.length : free;
        lanes[lane] = end;
        blocks.push({ start, end, events, lane, lanes });
    }
    const width = blocks.reduce((width, block) => Math.max(width, block.lanes.length * 160), 160);
    return { date, blocks, width, untimed: groups.get(undefined) };
}

const calendarHeight = (minutes: number) => `${minutes / 10}rem`;

export function WeekGrid({ from, to, today, days, desktop, eventOpen, onDay, renderEvent }: {
    from: string; to: string; today: string; days: Map<string, CalendarEvent[]>; desktop: boolean; eventOpen: boolean;
    onDay: (date: string) => void; renderEvent: (event: CalendarEvent) => ReactNode;
}) {
    const columns = [];
    let dayStart = 8 * 60 + 30;
    let dayEnd = dayStart + 60;
    for (let date = from; date <= to; date = addDays(date, 1)) {
        if (isSunday(date)) continue;
        const column = calendarColumn(date, days.get(date) ?? []);
        for (const { start, end } of column.blocks) {
            dayStart = Math.min(dayStart, Math.floor(start / 30) * 30);
            dayEnd = Math.max(dayEnd, end);
        }
        columns.push(column);
    }
    const hours = Array.from({ length: Math.ceil((dayEnd - dayStart) / 60) }, (_, index) => dayStart + index * 60);
    const hourHeight = calendarHeight(60);
    const unscheduled = days.get("") ?? [];

    return <>
        <div className="scroll-hidden rounded-xl border focus-visible:outline-2 focus-visible:outline-ring" role="region" aria-label="Недельная сетка" tabIndex={0}>
            <table className="w-full table-fixed text-left text-sm" style={{ minWidth: columns.reduce((sum, column) => sum + column.width, 96) }}>
                <colgroup>
                    <col className="w-24" />
                    {columns.map(({ date, width }) => <col key={date} style={{ width }} />)}
                </colgroup>
                <thead>
                    <tr className="border-b bg-muted/70">
                        <th scope="col" className="sticky left-0 bg-muted px-3 py-2 font-medium">Время</th>
                        {columns.map(({ date }) => <th scope="col" key={date} className={cn("border-l px-1 py-1", date === today && "bg-primary/10")}>
                            <Button size="sm" variant="ghost" onClick={() => onDay(date)}>{dateLabel(date)}</Button>
                        </th>)}
                    </tr>
                </thead>
                <tbody>
                    <tr>
                        <th scope="row" className="sticky left-0 z-10 bg-card p-0 align-top text-xs">
                            {hours.map(hour => <div key={hour} className="border-b px-3 pt-1 last:border-0" style={{ height: hourHeight }}>
                                {timeLabel(hour)}
                            </div>)}
                        </th>
                        {columns.map(({ date, blocks }) => <td key={date} className="border-l p-0 align-top">
                            <div className="relative">
                                {hours.map(hour => <div key={hour} className="border-b last:border-0" style={{ height: hourHeight }} />)}
                                {blocks.map(({ start, end, events, lane, lanes }) =>
                                    <div key={start} className="absolute px-0.5 [&>*]:h-full" style={{
                                        top: calendarHeight(start - dayStart), height: calendarHeight(end - start),
                                        left: `${lane * 100 / lanes.length}%`, width: `${100 / lanes.length}%`,
                                    }}>
                                        <CalendarEventGroup date={date} start={start} events={events} desktop={desktop} eventOpen={eventOpen}>
                                            {events.map(renderEvent)}
                                        </CalendarEventGroup>
                                    </div>)}
                            </div>
                        </td>)}
                    </tr>
                    {columns.some(column => column.untimed) && <tr className="border-t">
                        <th scope="row" className="sticky left-0 z-10 bg-card px-3 py-2 align-top text-xs">Без времени</th>
                        {columns.map(({ date, untimed }) => <td key={date} className="border-l p-1 align-top">
                            <div className="space-y-1">{untimed?.map(renderEvent)}</div>
                        </td>)}
                    </tr>}
                </tbody>
            </table>
        </div>
        {unscheduled.length > 0 && <section className="mt-4 max-w-4xl space-y-2">
            <h2 className="text-sm font-semibold">Дата не назначена</h2>
            {unscheduled.map(renderEvent)}
        </section>}
    </>;
}

export function CalendarEventGroup({ date, start, events, desktop, eventOpen, children }: {
    date: string; start?: number; events: CalendarEvent[]; desktop: boolean; eventOpen: boolean; children: ReactNode;
}) {
    const count = events.length;
    if (start === undefined || count < 2) return children;
    const subjects = [...new Set(events.map((event) => event.subject?.name).filter(Boolean))].join(" · ");
    const time = timeLabel(start);
    const title = `${dateLabel(date)} · ${time}`;
    const triggerClass = cn(calendarCardStyle, "hover:border-primary/50 data-open:bg-primary/10");
    const trigger = <>
        <span className={calendarTimeStyle}>{time}</span>
        <span className="flex w-full min-w-0 items-start justify-between gap-1">
            <span className="min-w-0">
                <span className="block font-semibold @sm/list:text-sm">На это время — {lessonCountLabel(count)}</span>
                {subjects && <span className="mt-1 line-clamp-3 text-muted-foreground">{subjects}</span>}
            </span>
            <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        </span>
    </>;
    const listClass = "grid min-h-0 content-start gap-1 overflow-y-auto overscroll-contain p-0.5";
    const closeButton = <Button type="button" variant="ghost" size={desktop ? "icon-sm" : "icon-lg"} aria-label="Закрыть список пар">
        <XIcon aria-hidden />
    </Button>;

    if (!desktop) return <Dialog>
        <DialogTrigger className={triggerClass}>{trigger}</DialogTrigger>
        <DialogContent data-schedula aria-describedby={undefined} showCloseButton={false}
            className="inset-0 flex h-dvh max-h-none max-w-none translate-x-0 translate-y-0 flex-col gap-3 overflow-hidden rounded-none ring-0 sm:max-w-none [html:has(&)]:[scrollbar-gutter:auto]">
            <DialogHeader className="flex-row items-center justify-between">
                <DialogTitle>{title}</DialogTitle>
                <DialogClose asChild>{closeButton}</DialogClose>
            </DialogHeader>
            <div className={cn(listClass, "flex-1")}>{children}</div>
        </DialogContent>
    </Dialog>;

    const columnCount = Math.min(3, Math.ceil(count / 4));
    return <Popover>
        <PopoverTrigger className={triggerClass}>{trigger}</PopoverTrigger>
        <PopoverContent align="start" collisionPadding={8} aria-label={title}
            className={cn("max-h-[min(32rem,var(--radix-popover-content-available-height))] max-w-(--radix-popover-content-available-width) gap-1 p-2",
                columnCount === 3 ? "w-[48rem]" : columnCount === 2 ? "w-[34rem]" : "w-80")}
            onInteractOutside={(event) => { if (eventOpen) event.preventDefault(); }}>
            <div className="flex shrink-0 items-center justify-between gap-2 pl-2">
                <p className="font-medium">{title}</p>
                <PopoverPrimitive.Close asChild>{closeButton}</PopoverPrimitive.Close>
            </div>
            <div className={cn(listClass, columnCount === 3 ? "grid-cols-3" : columnCount === 2 ? "grid-cols-2" : "grid-cols-1")}>{children}</div>
        </PopoverContent>
    </Popover>;
}

export function EventCard({ event, to, onOpen, hideAudience }: {
    event: CalendarEvent;
    to: { search: string; hash: string };
    onOpen?: (trigger: HTMLAnchorElement) => void;
    hideAudience?: boolean;
}) {
    const { date, start, duration, kind, groups, courses, location, remote, instructor: person } = eventFields(event, true);
    const item = event.$typeName === "contract.schedula.entity.Event" ? event : undefined;
    const subjectBorder = eventSubjectBorder(event);
    const status = eventStatuses[event.status];
    const audience = hideAudience ? "" : [
        ...courses.map((course) => `${course}-й курс`),
        ...groups.map(({ group, subgroup }) => subgroup ? `${group} (${subgroup})` : group),
    ].join(" · ");
    const makeup = item && isDepartmentMakeup(item);
    const title = makeup ? hideAudience && person : event.subject?.name;
    const instructor = !(makeup && hideAudience) && person;
    const venue = remote ? "Дистанционно" : location;
    const subtitle = [instructor, venue].filter(Boolean).join(" · ");
    const room = item?.room;
    const shortVenue = room && !remote && !item.roomAllocations?.length ?
        [room.roomNumber ? `ауд. ${room.roomNumber}` : room.name, room.site?.name].filter(Boolean).join(" · ") : venue;
    const warning = makeup && item.assignmentWarnings.join(" · ");
    const change = event.change !== ChangeType.REMOTE && event.status !== EventStatus.CANCELLED && changeTypes[event.change];
    const transfer = event.status === EventStatus.TRANSFER && date && dateLabel(date);
    const note = [transfer, change].filter(Boolean).join(" · ");
    return <Link to={to} state={{ scheduleCardOpened: true }} preventScrollReset
        onClick={(click) => onOpen?.(click.currentTarget)}
        className={cn(calendarCardStyle, subjectBorder || "hover:border-primary/50", remote && "bg-primary/5")}>
        <span className={calendarTimeStyle}>{eventTime(start, duration)}</span>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <h3 className="line-clamp-2 font-semibold @sm/list:line-clamp-1 @sm/list:text-sm">{title || eventTypes[kind]}</h3>
            <div className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
                {status && <span className={cn("shrink-0 font-medium", event.status === EventStatus.CANCELLED && "text-destructive")}>{status}</span>}
                {title && <span className="truncate">{eventTypes[kind]}</span>}
            </div>
            <div className={cn("flex min-w-0 flex-col gap-0.5 text-muted-foreground empty:hidden", (note || warning) && "@sm/list:flex-row @sm/list:gap-2")}>
                {audience && <p className="truncate">{audience}</p>}
                {subtitle && <p title={subtitle} className={cn("truncate", remote && "text-primary")}>
                    <span className="hidden @sm/list:inline">{subtitle}</span>
                    <span className="@sm/list:hidden">
                        {instructor && !note && !warning && shortVenue && <span className="block truncate">{instructor}</span>}
                        {shortVenue || instructor}
                    </span>
                </p>}
            </div>
            {(warning || note) && <p className={cn("truncate", warning ? "text-destructive" : "text-primary")}>{warning || note}</p>}
        </div>
    </Link>;
}
