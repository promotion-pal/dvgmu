import type { FC, ReactNode } from "react";
import { FormProvider } from "react-hook-form";
import { ru } from "react-day-picker/locale";
import { CalendarCheckIcon, ClockIcon } from "lucide-react";
import { RoomPicker } from "./room-picker";
import { cn } from "@/shared/lib/utils";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Calendar } from "@/shared/ui/calendar";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/shared/ui/empty";
import type { useHallBookingPage } from "./schedule_hall.booking.fn";
import type { HallEvent } from "./schedule_hall.schema";
import { HallBookingFields } from "./schedule_hall.ui";
import { isClosed, formatInterval, formatLongDate, isoToLocalDate } from "./schedule_hall.utils";
import type { HallDayLoad, HallInterval } from "./schedule_hall.utils";

type HallBookingPage = ReturnType<typeof useHallBookingPage>;

/** How a day of the picker is coloured by its load, and what the legend calls it. */
const LOAD_STYLE: Record<HallDayLoad, { cell: string; dot: string; label: string }> = {
    free: { cell: "bg-success/10 text-success", dot: "bg-success", label: "свободно в часы работы" },
    partial: { cell: "bg-warning/10 text-warning underline underline-offset-4", dot: "rounded-none bg-warning", label: "занято частично" },
    full: { cell: "bg-destructive/10 text-destructive line-through", dot: "h-0.5 bg-destructive", label: "занято весь день" },
};

const Section: FC<{ title: string; description?: string; children: ReactNode; className?: string }> = ({
    title,
    description,
    children,
    className,
}) => (
    <Card className={cn("border-divider p-3 wrap-anywhere @min-[45rem]/page:p-5", className)}>
        <CardHeader className="px-0 pt-0">
            <CardTitle>{title}</CardTitle>
            {description && <CardDescription>{description}</CardDescription>}
        </CardHeader>
        <CardContent className="flex flex-col gap-4 px-0">{children}</CardContent>
    </Card>
);

const LoadLegend: FC = () => (
    <ul className="flex flex-col gap-1.5 text-xs text-muted-foreground">
        {Object.values(LOAD_STYLE).map(({ dot, label }) => (
            <li key={label} className="flex items-center gap-2">
                <span className={cn("size-2 rounded-full", dot)} aria-hidden />
                {label}
            </li>
        ))}
    </ul>
);

/** Step 1: which hall and which day — the picker shows each day's load. */
const HallBookingDayPicker: FC<{ page: HallBookingPage }> = ({ page }) => (
    <Section title="1. Зал и дата" description="Цвет дня показывает, насколько зал уже занят.">
        <RoomPicker options={page.hallOptions} />

        <Calendar
            mode="single"
            locale={ru}
            className="mx-auto w-full max-w-[23rem] rounded-xl border p-1 [--cell-size:2.75rem] [&_button[data-day]]:min-w-0!"
            classNames={{
                month_caption: "flex min-h-11 items-center justify-center px-11 text-center",
                disabled: "text-muted-foreground [&_button]:opacity-100",
                weekday: "flex-1 text-sm text-muted-foreground",
            }}
            selected={page.date ? isoToLocalDate(page.date) : undefined}
            onSelect={page.selectDate}
            month={page.month}
            onMonthChange={page.setMonth}
            startMonth={isoToLocalDate(page.today)}
            disabled={[{ before: isoToLocalDate(page.today) }, ...(page.hall ? [] : [() => true])]}
            modifiers={page.hall?.calendarHidden ? {} : page.loadByDay}
            modifiersClassNames={{
                free: LOAD_STYLE.free.cell,
                partial: LOAD_STYLE.partial.cell,
                full: LOAD_STYLE.full.cell,
            }}
        />

        {page.hall?.calendarHidden ? <p>Войдите, чтобы увидеть занятость помещения.</p> : page.hall ? <LoadLegend /> : <p className="text-sm text-muted-foreground">Сначала выберите зал.</p>}
    </Section>
);

interface HallDayAvailabilityProps {
    bookings: HallEvent[];
    free: HallInterval[];
    pickInterval: (interval: HallInterval) => void;
}

export const HallDayAvailability: FC<HallDayAvailabilityProps> = ({ bookings, free, pickInterval }) => (
    <>
        <div className="flex flex-col gap-2">
            <h4 className="text-sm font-medium">Занято</h4>
            {bookings.length === 0 ? (
                <p className="text-sm text-muted-foreground">В календаре нет занятых интервалов.</p>
            ) : (
                <ul className="flex flex-col gap-1.5">
                    {bookings.map((booking) => (
                        <li key={booking.id} className="flex flex-wrap items-center gap-2 text-sm">
                            <Badge variant="destructive" className="font-mono tabular-nums">
                                {formatInterval({ start: booking.timeStart, end: booking.timeEnd })}
                            </Badge>
                            <span className="min-w-0 wrap-anywhere">{booking.title}</span>
                        </li>
                    ))}
                </ul>
            )}
        </div>

        <div className="flex flex-col gap-2">
            <h4 className="text-sm font-medium">Выберите интервал</h4>
            <p className="text-sm text-muted-foreground">При отправке система повторно проверит выбранное время.</p>
            {free.length === 0 ? (
                <p className="text-sm text-muted-foreground">Свободного времени нет — выберите другой день.</p>
            ) : (
                <div className="flex flex-wrap gap-2">
                    {free.map((interval) => (
                        <Button
                            key={interval.start}
                            type="button"
                            variant="outline"
                            className="font-mono tabular-nums"
                            onClick={() => pickInterval(interval)}
                        >
                            <ClockIcon className="size-3.5" />
                            {formatInterval(interval)}
                        </Button>
                    ))}
                </div>
            )}
            <p className="text-xs text-muted-foreground">
                Время можно сузить вручную: главное, чтобы оно не пересекалось с занятым.
            </p>
        </div>
    </>
);

/** Step 2: what is already on that day, the free windows, and the booking itself. */
const HallBookingDayPanel: FC<{ page: HallBookingPage }> = ({ page }) => {
    const { form, handleSubmit, pickInterval } = page.bookingForm;

    if (!page.hall) {
        return (
            <Empty className="border">
                <EmptyHeader>
                    <EmptyMedia variant="icon">
                        <CalendarCheckIcon />
                    </EmptyMedia>
                    <EmptyTitle>Выберите зал</EmptyTitle>
                    <EmptyDescription>
                        После этого появятся занятость по дням и свободное время для записи.
                    </EmptyDescription>
                </EmptyHeader>
            </Empty>
        );
    }

    return (
        <Section
            title={`2. ${page.hallTitle}, ${formatLongDate(page.date)}`}
            description={page.hall.calendarHidden ? undefined : isClosed(page.hall, page.date)
                ? "В этот день помещение закрыто."
                : page.hall.availability?.hours
                    ? `Часы бронирования ${formatInterval(page.hall.availability.hours)}`
                    : "Бронирование недоступно"}
        >
            {!page.hall.calendarHidden && <HallDayAvailability bookings={page.dayBookings} free={page.dayFree} pickInterval={pickInterval} />}

            <form onSubmit={handleSubmit} className="flex flex-col gap-4 border-t border-divider pt-4">
                <HallBookingFields hallOptions={page.hallOptions} withDate={false} withHall={false} />

                {page.conflict && <HallAlternatives alternatives={page.alternatives} onSelect={value => form.setValue("hallId", value, { shouldValidate: true })} />}
                <Button type="submit" className="ml-auto w-fit" disabled={form.formState.isSubmitting || page.conflict || (!page.hall.calendarHidden && page.dayFree.length === 0)}>
                    {form.formState.isSubmitting ? "Бронирование…" : "Забронировать"}
                </Button>
            </form>
        </Section>
    );
};

/** The public booking page body: hall + day on the left, the day and the form on the right. */
const HallBookingPanel: FC<{ page: HallBookingPage }> = ({ page }) => (
    <FormProvider {...page.bookingForm.form}>
        <div className="grid grid-cols-1 items-start gap-4 @min-[45rem]/page:grid-cols-[minmax(0,23rem)_minmax(0,1fr)]">
            <HallBookingDayPicker page={page} />
            <HallBookingDayPanel page={page} />
        </div>
    </FormProvider>
);

export { HallBookingPanel };

export function HallAlternatives({ alternatives, onSelect }: { alternatives: HallBookingPage["alternatives"]; onSelect: (value: string) => void }) {
    return <div role="status" className="flex flex-col gap-2 text-sm">
                    <p>Интервал недоступен. Выберите другое время или дату.</p>
                    {alternatives.length > 0 && <>
                        <p>На это время по календарю подходят другие помещения. Проверьте вместимость и условия перед отправкой.</p>
                        <div className="flex flex-wrap gap-2">
                            {alternatives.map(({ label, value }) => (
                                <Button key={value} type="button" variant="outline" className="h-auto max-w-full justify-start text-start whitespace-normal" onClick={() => onSelect(value)}>
                                    {label}
                                </Button>
                            ))}
                        </div>
                    </>}
                </div>;
}
