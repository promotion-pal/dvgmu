import type { FC } from "react";
import { ChevronLeftIcon, ChevronRightIcon, XIcon } from "lucide-react";
import { FormProvider, useFormContext, useWatch } from "react-hook-form";
import { RoomPicker } from "./room-picker";
import { PromFieldInput } from "@/features/lib/form";
import { cn } from "@/shared/lib/utils";
import { Button } from "@/shared/ui/button";
import { LESSON_TONE_STYLES } from "@/shared/components/schedule";
import { CommonFilterSelect } from "@/shared/components/filter";
import { CommonModal } from "@/shared/components/modal";
import type { useHallBookingForm, useScheduleHall } from "./schedule_hall.fn";
import type { HallBookingSchema } from "./schedule_hall.schema";
import { formatHallDay, freeIntervals, formatInterval, isClosed } from "./schedule_hall.utils";
import type { HallCalendarEvent } from "./schedule_hall.utils";

type ScheduleHall = ReturnType<typeof useScheduleHall>;

/** Month navigation and the hall filter — everything above the grid. */
interface HallScheduleToolbarProps {
    monthTitle: string;
    isCurrentMonth: boolean;
    onPrev: () => void;
    onNext: () => void;
    onToday: () => void;
    hallOptions: ScheduleHall["hallOptions"];
    hallId?: string;
    onChangeHall: (hallId: string | undefined) => void;
}

const HallScheduleToolbar: FC<HallScheduleToolbarProps> = ({
    monthTitle,
    isCurrentMonth,
    onPrev,
    onNext,
    onToday,
    hallOptions,
    hallId,
    onChangeHall,
}) => (
    <div className="portal-filters flex flex-wrap items-center gap-3 rounded-2xl bg-muted p-4">
        <Button type="button" variant="outline" onClick={onToday} disabled={isCurrentMonth}>
            Сегодня
        </Button>
        <div className="flex items-center gap-1">
            <Button type="button" variant="ghost" size="icon" className="text-brand hover:bg-background" onClick={onPrev} aria-label="Предыдущий месяц">
                <ChevronLeftIcon className="size-4" />
            </Button>
            <Button type="button" variant="ghost" size="icon" className="text-brand hover:bg-background" onClick={onNext} aria-label="Следующий месяц">
                <ChevronRightIcon className="size-4" />
            </Button>
        </div>
        <h3 aria-live="polite" className="text-lg font-semibold capitalize">{monthTitle}</h3>

        <CommonFilterSelect
            searchable wrap label="Аудитория"
            value={hallId}
            onChange={onChangeHall}
            options={hallOptions}
            allLabel="Все аудитории"
            className="min-w-[min(100%,14rem)] max-w-full flex-1 @min-[45rem]/page:ms-auto @min-[45rem]/page:max-w-[30rem]"
        />
        {hallOptions.filter(option => option.value === hallId).map(({ hall }) => (
            <p key={hall.id} className="w-full text-sm text-muted-foreground">
                {hall.availability?.hours ? `Часы бронирования · ${formatInterval(hall.availability.hours)}` : "Часы бронирования недоступны"}
            </p>
        ))}
    </div>
);

const HallEventDot: FC<{ tone: HallCalendarEvent["tone"] }> = ({ tone }) => (
    <span className={cn("size-1.5 shrink-0 rounded-full", LESSON_TONE_STYLES[tone].accent)} aria-hidden />
);

/** Cancels a booking; the calendar is read-only when it isn't passed. */
type OnRemoveBooking = (id: string) => void;

interface HallScheduleCalendarProps {
    weeks: ScheduleHall["weeks"];
    onRemove?: OnRemoveBooking;
}

/** Compact monthly agenda: show only days with bookings, with the full details
 * and controls visible on each booking card. */
const HallScheduleCalendar: FC<HallScheduleCalendarProps> = ({ weeks, onRemove }) => {
    const days = weeks.flatMap((week) => week.days).filter((day) => day.inCurrentMonth && day.events.length > 0);

    if (days.length === 0) {
        return <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">В этом месяце бронирований нет.</p>;
    }

    return (
        <div className="flex flex-col gap-3">
            {days.map((day) => (
                <section key={day.iso} className="@container overflow-hidden rounded-2xl border border-divider wrap-anywhere">
                    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-divider bg-muted px-4 py-3">
                        <h3 className="font-semibold capitalize">{formatHallDay(day.iso)}</h3>
                        <span className="text-xs text-muted-foreground">Событий за день — {day.events.length}</span>
                    </header>
                    <ul className="divide-y">
                        {day.events.map((event) => (
                            <li key={event.id} className={cn("flex flex-wrap items-start gap-3 p-4 @min-[22rem]:items-center", onRemove && event.canCancel && "portal-action-row")}>
                                <div className="flex w-full flex-wrap gap-x-2 rounded-lg bg-muted px-3 py-2 font-mono text-brand tabular-nums @min-[22rem]:w-24 @min-[22rem]:flex-col">
                                    <time className="font-semibold">{event.timeStart}</time>
                                    <span className="text-xs text-muted-foreground">до {event.timeEnd}</span>
                                </div>
                                <HallEventDot tone={event.tone} />
                                <div className="min-w-0 flex-1">
                                    <p className="font-medium">{event.title}</p>
                                    <p className="text-sm text-muted-foreground">{event.hallName}</p>
                                    {event.status === "pending" && event.organizer && (
                                        <p className="text-xs text-muted-foreground">На проверке</p>
                                    )}
                                    {(event.organizer || event.contact) && (
                                        <p className="mt-1 text-sm text-muted-foreground">
                                            {[event.organizer, event.contact].filter(Boolean).join(" · ")}
                                        </p>
                                    )}
                                </div>
                                {onRemove && event.canCancel && (
                                    <button
                                        type="button"
                                        onClick={() => onRemove(event.id)}
                                        className="grid size-11 shrink-0 place-items-center rounded-full text-destructive hover:bg-destructive/10"
                                        aria-label={`Отменить бронирование: ${event.title}`}
                                    >
                                        <XIcon className="size-4" />
                                    </button>
                                )}
                            </li>
                        ))}
                    </ul>
                </section>
            ))}
        </div>
    );
};

type HallBookingFormState = ReturnType<typeof useHallBookingForm>;

interface HallBookingFieldsProps {
    hallOptions: ScheduleHall["hallOptions"];
    /** The public page picks the date on its calendar, so it hides this field. */
    withDate?: boolean;
    /** Hides the hall select when the page already has its own. */
    withHall?: boolean;
    modal?: boolean;
    readOnlyApplicant?: boolean;
}

/** The fields of a booking — one set for the admin modal and the public page.
 * Must be rendered inside the form's FormProvider. */
const HallBookingFields: FC<HallBookingFieldsProps> = ({ hallOptions, withDate = true, withHall = true, modal, readOnlyApplicant = false }) => {
    const { control, register } = useFormContext<HallBookingSchema>();
    const selected = useWatch({ control, name: "hallId" });
    const room = hallOptions.find(item => item.value === selected)?.hall;
    const FieldInput = PromFieldInput<HallBookingSchema>;


    return (
        <>
            {withHall && <RoomPicker options={hallOptions} modal={modal} />}
            {!!room?.equipment?.length && <fieldset className="flex min-w-0 flex-wrap gap-3" key={selected}>
                <legend className="mb-1 font-medium">Необходимое оснащение</legend>
                {room.equipment.map(name => <label key={name} className="portal-action-row flex min-h-11 cursor-pointer items-center gap-2 rounded-xl px-2 py-1"><input type="checkbox" value={name} {...register("equipment")} /> {name}</label>)}
            </fieldset>}

            <div className="@container">
                <div className={withDate ? "grid grid-cols-2 gap-4 @min-[32rem]:grid-cols-3" : "grid grid-cols-2 gap-4"}>
                    {withDate && <div className="col-span-full @min-[32rem]:col-span-1"><FieldInput name="date" label="Дата" type="date" /></div>}
                    <FieldInput name="timeStart" label="Начало" type="time" />
                    <FieldInput name="timeEnd" label="Окончание" type="time" />
                </div>
            </div>

            <FieldInput name="title" label="Мероприятие" placeholder="Например: Учёный совет" maxLength={255} />

            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-4">
                <FieldInput name="organizer" label="Кто бронирует" placeholder="ФИО, подразделение" maxLength={255} readOnly={readOnlyApplicant} />
                <FieldInput name="contact" label="Телефон или e-mail" placeholder="+7 900 000-00-00" maxLength={255} readOnly={readOnlyApplicant} />
            </div>

        </>
    );
};

interface HallBookingModalProps {
    modal: ScheduleHall["bookingModal"];
    bookingForm: HallBookingFormState;
    hallOptions: ScheduleHall["hallOptions"];
    readOnlyApplicant?: boolean;
}

/** Staff booking from the admin calendar: the same fields as the public page. */
const HallBookingModal: FC<HallBookingModalProps> = ({ modal, bookingForm, hallOptions, readOnlyApplicant = false }) => {
    const { form, handleSubmit, pickInterval } = bookingForm;
    const [id, date, start, end] = useWatch({ control: form.control, name: ["hallId", "date", "timeStart", "timeEnd"] });
    const room = hallOptions.find(item => item.value === id)?.hall;
    const showSlots = room && date && !room.calendarHidden;
    const free = freeIntervals(room, date);
    const blocked = !!showSlots && (!free.length || (!!start && !!end && start < end && !free.some(slot => slot.start <= start && end <= slot.end)));

    return (
        <CommonModal
            open={modal.open}
            onOpenChange={modal.onOpenChange}
            title={readOnlyApplicant ? "Заявка на лекционный зал" : "Бронирование зала"}
            description="Выберите помещение и дату, чтобы увидеть доступное время."
        >
            <FormProvider {...form}>
                <form onSubmit={handleSubmit} className="flex flex-col gap-4">
                    <HallBookingFields modal hallOptions={hallOptions} readOnlyApplicant={readOnlyApplicant} />

                    {showSlots && <div className="flex flex-wrap gap-2 text-sm">
                        {free.map(slot => <Button key={slot.start} type="button" variant="outline" className="font-mono" onClick={() => pickInterval(slot)}>{formatInterval(slot)}</Button>)}
                        {blocked && <p role="status">{isClosed(room, date) ? "Помещение закрыто." : "Выбранное время недоступно."}</p>}
                    </div>}
                    <Button type="submit" className="ml-auto w-fit" disabled={form.formState.isSubmitting || blocked}>
                        {readOnlyApplicant ? "Отправить заявку" : "Отправить заявку"}
                    </Button>
                </form>
            </FormProvider>
        </CommonModal>
    );
};

export { HallScheduleToolbar, HallScheduleCalendar, HallBookingModal, HallBookingFields };
export type { HallBookingFormState };
