import { HallSettingsPanel } from "@/widgets/schedule/schedule_hall/hall-settings";
import { UserRole } from "@fesmu/contract/fesmu/enum/v1/user.enum_pb";
import { LinkRoom } from "@/widgets/schedule/schedule_hall/room-picker";
import { Code, ConnectError } from "@connectrpc/connect";
import { useSearchParams } from "react-router-dom";
import { useCallback, useEffect, useState } from "react";
import { CalendarPlusIcon, CheckIcon, XIcon } from "lucide-react";
import { FormProvider, useWatch } from "react-hook-form";
import { CommonWrapper } from "@/shared/components/wrapper";
import { CommonControlState } from "@/shared/components/state/control-state";
import { Button } from "@/shared/ui/button";
import { Badge } from "@/shared/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/shared/ui/card";
import { useUserProvider } from "@/features/provider/user.provider";
import { PermissionAction, PermissionSection, permsFor } from "@/shared/config/permissions";
import { HallBookingFields, HallBookingModal, HallScheduleCalendar, HallScheduleToolbar, useScheduleHall } from "@/widgets/schedule/schedule_hall";
import { hallApi } from "@/widgets/schedule/schedule_hall/schedule_hall.api";
import { useHallAlternatives } from "@/widgets/schedule/schedule_hall/schedule_hall.booking.fn";
import { HallAlternatives, HallDayAvailability } from "@/widgets/schedule/schedule_hall/schedule_hall.booking.ui";
import type { HallEvent } from "@/widgets/schedule/schedule_hall/schedule_hall.schema";
import { bookingsOn, freeIntervals, todayIso } from "@/widgets/schedule/schedule_hall/schedule_hall.utils";

const fullName = (first = "", last = "") => [last, first].filter(Boolean).join(" ");

export default function ScheduleHallPage() {
    const admin = useUserProvider(s => s.hasRole(UserRole.ADMIN));
    const hasPermission = useUserProvider((s) => s.hasPermission);
    const profile = useUserProvider((s) => s.profile);
    const canManageHalls = hasPermission(...permsFor(PermissionSection.HALLS, PermissionAction.POST));
    const isReviewer = canManageHalls;
    const canReview = canManageHalls;
    const [myRequests, setMyRequests] = useState<HallEvent[]>([]);
    const fetchMine = useCallback(async () => {
        if (isReviewer) return;
        try { setMyRequests(await hallApi.fetchMine()); } catch (error) { console.error("Не удалось загрузить мои заявки:", error); }
    }, [isReviewer]);
    const [params] = useSearchParams();
    const requestedHall = params.get("hall");
    const initialHall = requestedHall && /^\d+$/.test(requestedHall) ? requestedHall : undefined;
    const scheduleHall = useScheduleHall({ initialHall, viewer: isReviewer ? "staff" : "public", onBooked: fetchMine });
    const [hallId, date] = useWatch({ control: scheduleHall.bookingForm.form.control, name: ["hallId", "date"] });
    const { conflict, alternatives } = useHallAlternatives(scheduleHall.bookingForm, scheduleHall.hallOptions);
    const dayBookings = bookingsOn(scheduleHall.occupied, hallId, date);

    useEffect(() => {
        void scheduleHall.fetch();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isReviewer]);

    useEffect(() => {
        if (isReviewer) return;
        void hallApi.fetchMine().then(setMyRequests).catch((error) => console.error("Не удалось загрузить мои заявки:", error));
    }, [isReviewer]);

    useEffect(() => {
        if (!profile) return;
        scheduleHall.bookingForm.form.setValue("organizer", fullName(profile.firstName, profile.lastName), { shouldValidate: true });
        scheduleHall.bookingForm.form.setValue("contact", profile.email, { shouldValidate: true });
    }, [profile, scheduleHall.bookingForm.form]);

    const decide = async (event: HallEvent, status: "approved" | "rejected") => {
        const reason = status === "rejected" ? window.prompt("Укажите причину отказа")?.trim() : "";
        if (status === "rejected" && !reason) return;
        try {
            await hallApi.updateStatus(event.id, status, reason);
            await scheduleHall.fetch();
        } catch (error) {
            const code = ConnectError.from(error).code;
            await scheduleHall.fetch();
            window.alert(code === Code.FailedPrecondition ? "По заявке уже принято решение. Список обновлён."
                : code === Code.AlreadyExists ? "Время уже занято. Выберите другой интервал."
                : "Не удалось изменить статус заявки");
        }
    };

    const [resolving, setResolving] = useState(false);
    const conflicts = scheduleHall.events.flatMap(booking =>
        (booking.conflicts ?? []).map(conflict => ({ booking, conflict })));
    const resolve = async (booking: HallEvent, conflict: string, cancel: boolean) => {
        if (resolving) return;
        const reason = cancel ? window.prompt("Почему нужно отменить бронь? Заявитель увидит причину в личном кабинете.")?.trim() : "";
        if (cancel && !reason) return;
        if (!cancel && !window.confirm("Сохранить бронь? Для занятия потребуется другое время или помещение.")) return;
        setResolving(true);
        try {
            await hallApi.resolveConflict(booking.id, conflict, cancel, reason ?? "");
        } catch (error) {
            window.alert(ConnectError.from(error).rawMessage || "Не удалось сохранить решение");
        } finally {
            await scheduleHall.fetch();
            setResolving(false);
        }
    };

    const hallLabel = (id: string) => scheduleHall.hallOptions.find(option => option.value === id)?.label ?? "Зал";
    const bookingId = params.get("booking");
    const selected = isReviewer && bookingId ? scheduleHall.events.find(event => event.id === bookingId) : undefined;
    useEffect(() => {
        if (selected) document.getElementById("booking-" + selected.id)?.scrollIntoView({ block: "center" });
    }, [selected]);
    const pending = scheduleHall.events.filter((event) => event.status === "pending");

    return (
        <CommonWrapper
            title="Лекционные залы"
            description={isReviewer ? "Расписание залов и заявки на проверку" : "Подайте заявку на использование лекционного зала"}
            action={isReviewer ? (
                <Button type="button" onClick={scheduleHall.openBooking}>
                    <CalendarPlusIcon className="size-4" />
                    Подать заявку
                </Button>
            ) : undefined}
        >
            {admin && <HallSettingsPanel halls={scheduleHall.halls} reload={scheduleHall.fetch} />}
            {isReviewer && hasPermission(...permsFor(PermissionSection.INFRASTRUCTURE, PermissionAction.FETCH)) &&
                <LinkRoom reload={scheduleHall.fetch} />}
            {isReviewer ? (
                <CommonControlState isLoading={scheduleHall.loading} isError={scheduleHall.error} isEmpty={scheduleHall.empty}>
                    <div className="flex flex-col gap-6">
                        <section className="flex flex-col gap-4">
                            {bookingId && !selected && <p>Заявка недоступна.</p>}
                            {selected && selected.status !== "pending" && !selected.conflicts?.length && (
                                <Card id={"booking-" + selected.id}><CardContent className="space-y-1 pt-4">
                                    <h2 className="font-semibold">{hallLabel(selected.hallId)} · {selected.date} · {selected.timeStart}–{selected.timeEnd}</h2>
                                    <p>{selected.title} · {statusLabel(selected.status)}</p>
                                    {selected.cancellationReason && <p>{selected.cancellationReason}</p>}
                                </CardContent></Card>
                            )}
                            {conflicts.length > 0 && <>
                                <h2 className="text-lg font-semibold">Конфликты с расписанием ({conflicts.length})</h2>
                                <p className="text-sm text-muted-foreground">Занятие не опубликовано. Если отмените бронь, составителю расписания нужно будет повторить публикацию.</p>
                                {conflicts.map(({ booking, conflict }) => (
                                    <Card id={booking.conflicts?.[0]?.id === conflict.id ? "booking-" + booking.id : undefined} key={conflict.id} className="border-divider p-1 wrap-anywhere">
                                        <CardContent className="space-y-3 py-3">
                                            <h3 className="text-base font-semibold">{hallLabel(booking.hallId)} · <time className="tabular-nums">{booking.date}</time></h3>
                                            <dl className="grid gap-2 rounded-xl bg-muted p-3">
                                                <div className="flex flex-wrap gap-x-3">
                                                    <dt className="min-w-20 text-muted-foreground">Бронь</dt>
                                                    <dd><span className="font-mono font-medium">{booking.timeStart}–{booking.timeEnd}</span> · {booking.title}</dd>
                                                </div>
                                                <div className="flex flex-wrap gap-x-3">
                                                    <dt className="min-w-20 text-muted-foreground">Занятие</dt>
                                                    <dd className="font-mono font-medium text-warning">{conflict.start}–{conflict.end}</dd>
                                                </div>
                                            </dl>
                                            <p className="text-muted-foreground empty:hidden">{[booking.organizer, booking.contact].filter(Boolean).join(" · ")}</p>
                                            <div className="flex flex-wrap gap-2">
                                                <Button disabled={resolving} onClick={() => resolve(booking, conflict.id, false)}>Сохранить бронь</Button>
                                                {booking.canCancel
                                                    ? <Button variant="destructive" disabled={resolving} onClick={() => resolve(booking, conflict.id, true)}>Отменить бронь с причиной</Button>
                                                    : <span className="text-sm">Отмена недоступна по правилам помещения</span>}
                                            </div>
                                        </CardContent>
                                    </Card>
                                ))}
                            </>}
                            <h2 className="text-lg font-semibold">Общее расписание</h2>
                            <HallScheduleToolbar monthTitle={scheduleHall.monthTitle} isCurrentMonth={scheduleHall.isCurrentMonth} onPrev={scheduleHall.goPrevMonth} onNext={scheduleHall.goNextMonth} onToday={scheduleHall.goToday} hallOptions={scheduleHall.hallOptions} hallId={scheduleHall.filters.hallId} onChangeHall={scheduleHall.changeHall} />
                            <HallScheduleCalendar weeks={scheduleHall.weeks} onRemove={canReview ? scheduleHall.removeBooking : undefined} />
                        </section>
                        <section className="flex flex-col gap-3">
                            <h2 className="text-lg font-semibold">Заявки на проверку ({pending.length})</h2>
                            {!canReview && <p className="text-sm text-muted-foreground">Заявки доступны для просмотра. Для одобрения и отклонения нужен доступ «Правка и модерация» в разделе «Администрирование → Доступы».</p>}
                            {pending.length === 0 ? <p className="text-sm text-muted-foreground">Новых заявок нет.</p> : pending.map((request) => (
                                <RequestCard key={request.id} request={request} hallName={hallLabel(request.hallId)} onDecision={decide} canReview={canReview} />
                            ))}
                        </section>
                    </div>
                </CommonControlState>
            ) : (
                <CommonControlState isLoading={scheduleHall.loading} isError={scheduleHall.error} isEmpty={scheduleHall.empty}>
                    <Card>
                        <CardHeader><CardTitle>Заявка на бронирование</CardTitle></CardHeader>
                        <CardContent className="space-y-6 wrap-anywhere">
                            <FormProvider {...scheduleHall.bookingForm.form}>
                                <form onSubmit={scheduleHall.bookingForm.handleSubmit} className="flex flex-col gap-4">
                                    <HallBookingFields hallOptions={scheduleHall.hallOptions} readOnlyApplicant />
                                    {hallId && date >= todayIso() && (
                                        <HallDayAvailability bookings={dayBookings} free={freeIntervals(scheduleHall.halls.find(h => h.id === hallId), date)} pickInterval={scheduleHall.bookingForm.pickInterval} />
                                    )}
                                    {conflict && <HallAlternatives alternatives={alternatives} onSelect={value => scheduleHall.bookingForm.form.setValue("hallId", value, { shouldValidate: true })} />}
                                    <Button type="submit" className="w-fit" disabled={conflict || scheduleHall.bookingForm.form.formState.isSubmitting}>Отправить на проверку</Button>
                                </form>
                            </FormProvider>
                            <MyRequests myRequests={myRequests} hallLabel={hallLabel} reload={() => Promise.all([fetchMine(), scheduleHall.fetch()])} />
                        </CardContent>
                    </Card>
                </CommonControlState>
            )}
            <HallBookingModal modal={scheduleHall.bookingModal} bookingForm={scheduleHall.bookingForm} hallOptions={scheduleHall.hallOptions} readOnlyApplicant={!isReviewer} />
        </CommonWrapper>
    );
}

const statusLabel = (status: HallEvent["status"]) => ({ pending: "На проверке", approved: "Одобрена", rejected: "Отклонена", cancelled: "Отменена" })[status];

function RequestCard({ request, hallName, onDecision, canReview }: { request: HallEvent; hallName: string; onDecision: (request: HallEvent, status: "approved" | "rejected") => void; canReview: boolean }) {
    return <Card id={"booking-" + request.id} className="border-divider"><CardContent className="flex flex-col gap-3 wrap-anywhere @min-[45rem]/page:flex-row @min-[45rem]/page:items-center @min-[45rem]/page:justify-between">
        <div className="min-w-0 space-y-1 text-sm">
            <h3 className="text-base font-semibold">{request.title}</h3>
            <p className="font-medium tabular-nums">{request.date} · <span className="font-mono">{request.timeStart}–{request.timeEnd}</span></p>
            <p>{hallName}</p>
            {!!request.equipment?.length && <p>Оснащение · {request.equipment.join(", ")}</p>}
            <p className="text-muted-foreground">Заявитель: {request.organizer || "не указан"}{request.contact ? ` · ${request.contact}` : ""}</p>
            <Badge variant="secondary">На проверке</Badge>
            {request.reviewDue && <p>Рассмотреть до {request.reviewDue}</p>}
        </div>
        {canReview && <div className="flex flex-wrap gap-2">
            <Button onClick={() => onDecision(request, "approved")}><CheckIcon className="size-4" />Одобрить</Button>
            <Button variant="destructive" onClick={() => onDecision(request, "rejected")}><XIcon className="size-4" />Отклонить</Button>
        </div>}
    </CardContent></Card>;
}

// Fetch only the authenticated applicant's records, even if they also moderate other rooms.
export function MyHallBookingsPage() {
    const [params] = useSearchParams();
    const [requests, setRequests] = useState<HallEvent[]>([]);
    const [halls, setHalls] = useState(new Map<string, string>());
    const [state, setState] = useState<"loading" | "ready" | "error">("loading");
    const [revision, refresh] = useState(0);
    useEffect(() => {
        const controller = new AbortController();
        const { signal } = controller;
        Promise.all([hallApi.fetchMine(signal), hallApi.fetchHalls(signal)]).then(([mine, rooms]) => {
            if (signal.aborted) return;
            setRequests(mine);
            setHalls(new Map(rooms.map(room => [room.id, room.name])));
            setState("ready");
        }).catch(() => {
            if (!signal.aborted) setState("error");
        });
        return () => controller.abort();
    }, [revision]);
    const selected = requests.filter(request => request.id === params.get("booking"));
    return <CommonWrapper title="Бронирование помещения">
        <CommonControlState isLoading={state === "loading"} isError={state === "error"} isEmpty={false}>
            {selected.length ? <MyRequests myRequests={selected} hallLabel={id => halls.get(id) ?? "Зал"} reload={() => refresh(value => value + 1)} /> : <p>Заявка недоступна.</p>}
        </CommonControlState>
    </CommonWrapper>;
}

function MyRequests({ myRequests, hallLabel, reload }: { myRequests: HallEvent[]; hallLabel: (id: string) => string; reload: () => void | Promise<unknown> }) {
    return (
    <section className="space-y-3">
        <h2 className="text-lg font-semibold">Мои заявки</h2>
        {myRequests.length === 0 ? <p className="text-sm text-muted-foreground">Отправленных заявок пока нет.</p> : myRequests.map((request) => (
            <Card key={request.id}><CardContent className="space-y-1 pt-4 text-sm">
                <p className="font-medium">{request.date} · <span className="font-mono">{request.timeStart}–{request.timeEnd}</span> · {hallLabel(request.hallId)}</p>
                <p>{request.title}</p>
                {!!request.equipment?.length && <p>Оснащение · {request.equipment.join(", ")}</p>}
                <Badge variant={request.status === "approved" ? "default" : request.status === "rejected" ? "destructive" : "secondary"}>{statusLabel(request.status)}</Badge>
                {request.canCancel && <Button variant="outline" type="button" onClick={async () => {
                    const reason = window.prompt("Отменить заявку? Причина " + (request.reasonRequired ? "(обязательно)" : "(необязательно)"), "");
                    if (reason === null) return;
                    try {
                        await hallApi.cancelMine(request.id, reason.trim());
                        await reload();
                    } catch (error) { window.alert(ConnectError.from(error).rawMessage); }
                }}>Отменить</Button>}
                {request.cancelledAt && <p>Дата отмены · {request.cancelledAt}</p>}
                {request.cancellationReason && <p>Причина отмены · {request.cancellationReason}</p>}
                {request.reviewComment && <p className="text-muted-foreground">Комментарий: {request.reviewComment}</p>}
            </CardContent></Card>
        ))}
    </section>
    );
}
