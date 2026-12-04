import { CalendarSubscription } from "@/shared/components/schedule/calendar-subscription";
import { useRef, useState, type ReactNode } from "react";
import { useLocation, Link, useNavigate } from "react-router-dom";
import { Code, ConnectError } from "@connectrpc/connect";
import { toast } from "sonner";
import { CalendarDaysIcon, ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, SlidersHorizontalIcon, XIcon } from "lucide-react";
import { Popover as PopoverPrimitive } from "radix-ui";
import { UserRole } from "@fesmu/contract/fesmu/enum/v1/user.enum_pb";
import type { Event, PublicEvent } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import { ChangeType, EventStatus } from "@fesmu/contract/schedula/enum/schedule.enum_pb";
import { useUserProvider } from "@/features/provider/user.provider";
import { CommonFilterMultiSelect, CommonFilterSelect } from "@/shared/components/filter";
import { CommonShareLink } from "@/shared/components/share";
import { CommonControlState, CommonServiceError } from "@/shared/components/state";
import { ROUTE } from "@/shared/config/path";
import { useIsMobile } from "@/shared/hooks/use-mobile";
import { cn } from "@/shared/lib/utils";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/shared/ui/collapsible";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/shared/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover";
import { SchedulaDateField } from "./schedula-date-field.ui";
import { SchedulaEventDetails } from "./schedula-event-details.ui";
import { SchedulaEventFeedback } from "./schedula-event-feedback.ui";
import { eventAcademicHours } from "./schedula-lecture.utils";
import { SchedulaMove } from "./schedula-move.ui";
import { SchedulaRemoteBadge } from "./schedula-remote.ui";
import { SchedulaChanges } from "./schedula-changes.ui";
import { SchedulaChangeQueue } from "./schedula-change-queue.ui";
import { SchedulaTransferDialog } from "./schedula-transfer-request.ui";
import { SchedulaEditor } from "./schedula-editor.ui";
import { schedulaClient } from "./schedula.api";
import { useSchedula, useSchedulaDesktop } from "./schedula.fn";
import { addDays, calendarAudienceFilter, calendarEventsByStart, calendarViewParams, changeTypes, dateLabel, eventDepartment, eventFields, eventInstructors, eventRoomsLabel, eventStatuses, eventSubjectBorder, eventTime, eventTypes, isSunday, mobileCalendarRange, publicScheduleParams, roomLabel, scheduleDate, scheduleDayInRange, scheduleWeek, skipSunday, timeLabel, today, workloadSearch, type CalendarAudience } from "./schedula.utils";

type EditorState = { kind: "event"; event: Event } | { kind: "change" | "move" | "request" | "departmentRequest"; event: Event };
type CalendarEvent = Event | PublicEvent;
type AudienceLink = (group?: string, course?: number, subgroup?: string) => string;
type VenueLink = (event: Event, room?: Event["room"]) => string;
const audienceOrder = new Intl.Collator("ru", { numeric: true });
const lessonCountRules = new Intl.PluralRules("ru");
const calendarCardStyle = "block min-w-0 space-y-0.5 rounded-lg border bg-card px-2 py-1.5 text-xs leading-snug wrap-anywhere hover:bg-primary/10 focus-visible:outline-2 focus-visible:outline-ring";

function lessonCountLabel(count: number) {
    const form = lessonCountRules.select(count);
    return `${count} ${form === "one" ? "пара" : form === "few" ? "пары" : "пар"}`;
}

export function Schedula({ publicView = false }: { publicView?: boolean }) {
    const roles = useUserProvider((s) => s.user?.roles);
    const userId = useUserProvider((s) => s.user?.uuid);
    const teacher = roles?.includes(UserRole.TEACHER) ?? false;
    const student = roles?.includes(UserRole.STUDENT) ?? false;
    const admin = roles?.includes(UserRole.ADMIN) ?? false;
    const { search, hash, state: locationState } = useLocation();
    const navigate = useNavigate();
    const mobile = useIsMobile();
    const desktop = useSchedulaDesktop();
    const calendarDay = today();
    const [filtersOpen, setFiltersOpen] = useState(false);
    const [lastAudiences, setLastAudiences] = useState<CalendarAudience[]>([]);
    const [lastRoomIds, setLastRoomIds] = useState<string[]>([]);
    const personalTabs = !publicView && (student || teacher);
    const { filter, setFilter, dateFrom, dateTo, groupView, movesView, personal: requestedPersonal, managesSchedule, state, catalog, catalogError, reload, groups, roomOptions, selectedAudiences, audienceError, loadingAudiences } =
        useSchedula(publicView, personalTabs && !admin, personalTabs, filtersOpen, mobile ? calendarDay : undefined);
    const [editor, setEditor] = useState<EditorState>();
    const [departmentRequests, setDepartmentRequests] = useState(false);
    const [removing, setRemoving] = useState(false);
    const cardTrigger = useRef<HTMLAnchorElement>(null);
    const internal = state?.kind === "private" ? state.result : undefined;
    const external = state?.kind === "public" ? state.result : undefined;
    const requestsView = !publicView && filter.tab === "requests";
    const reader = !publicView && !admin && (student || teacher) && !managesSchedule;
    const personal = !groupView && (reader || requestedPersonal);
    const studentPersonal = personal && student && !teacher;
    const calendarEvents = internal?.events ?? external?.events ?? [];
    const events = movesView ? internal?.upcomingMoves ?? [] :
        studentPersonal ? calendarEvents.filter(({ status }) => status !== EventStatus.CANCELLED) : calendarEvents;
    const list = filter.layout === "list";
    const mobileDayView = mobile && !movesView && !list;
    const transfers = (movesView ? undefined : internal?.transfers) ?? [];
    const visibleTransfers = mobileDayView ? [] : transfers;
    const from = dateFrom ?? internal?.dateFrom ?? external?.dateFrom;
    const to = dateTo ?? dateFrom ?? internal?.dateTo ?? external?.dateTo;
    const firstDay = from && skipSunday(from);
    const lastDay = to && skipSunday(to, -1);
    const week = internal?.academicWeek ?? external?.academicWeek ?? 0;
    const lists = catalog?.catalog;
    const currentTerm = lists?.terms.find((term) => term.dateFrom === from && term.dateTo === to);
    const sites = lists?.sites ?? external?.sites;
    const siteNames = new Map(sites?.map(({ id, name }) => [id, name]));
    const rooms = lists?.rooms.map(({ id, name, site }) => ({ id, name, siteId: site?.id ?? "" })) ?? external?.rooms;
    const selectOptions = (rows: { id: string; name: string }[] = [], selected?: string) => {
        const options = rows.map(({ id, name }) => ({ value: id, label: name }));
        if (selected && !options.some((item) => item.value === selected)) options.push({ value: selected, label: selected });
        return options;
    };
    const selectedByGroup = new Map<string, Set<string>>();
    for (const { group, subgroup } of selectedAudiences) {
        const selected = selectedByGroup.get(group) ?? new Set<string>();
        if (subgroup) selected.add(subgroup);
        selectedByGroup.set(group, selected);
    }
    const selectedGroups = [...selectedByGroup.keys()].sort(audienceOrder.compare);
    const groupOptions = [...new Set([...(groups?.keys() ?? []), ...selectedGroups])].sort(audienceOrder.compare)
        .map((value) => ({ value, label: value }));
    const subgroupOptions = selectedGroups.flatMap((group) =>
        [...new Set([...(groups?.get(group) ?? []), ...(selectedByGroup.get(group) ?? [])])].sort(audienceOrder.compare)
            .map((subgroup) => ({ group, subgroup, value: JSON.stringify([group, subgroup]), label: `${group} · ${subgroup}` })));
    const selectedSubgroups = subgroupOptions.filter(({ group, subgroup }) => selectedByGroup.get(group)?.has(subgroup))
        .map(({ value }) => value);
    const selectedRoomIds = filter.roomIds ?? (filter.roomId ? [filter.roomId] : []);
    const groupRoomOptions = new Map(roomOptions?.map((room) => [room.id, roomLabel(room)]));
    for (const id of selectedRoomIds) {
        if (!groupRoomOptions.has(id)) groupRoomOptions.set(id, id);
    }
    const subscriptionGroup = publicView ? filter.group : selectedGroups.length === 1 ? selectedGroups[0] : undefined;
    const changeAudiences = (audiences: CalendarAudience[]) => setFilter((f) => ({
        ...f, ...calendarAudienceFilter(audiences), course: groupView && audiences.length ? undefined : f.course,
    }));
    const audienceFilters = <>
        <CommonFilterMultiSelect label="Группы" values={selectedGroups} options={groupOptions} disabled={!groupOptions.length}
            emptyLabel={groupView ? "Выбрать группы" : undefined} allLabel={groupView ? "Снять выбор" : "Все группы"}
            onChange={(values) => changeAudiences(values.flatMap((group) => {
                const retained = selectedAudiences.filter((audience) => audience.group === group);
                return retained.length ? retained : [{ group }];
            }))} />
        <CommonFilterMultiSelect label="Подгруппы" values={selectedSubgroups} options={subgroupOptions} disabled={!subgroupOptions.length}
            allLabel="Все подгруппы" onChange={(values) => changeAudiences(selectedGroups.flatMap((group) => {
                const selected = subgroupOptions.filter((option) => option.group === group && values.includes(option.value));
                return selected.length ? selected.map(({ group, subgroup }) => ({ group, subgroup })) : [{ group }];
            }))} />
    </>;

    const workloadTerm = lists?.terms.find((term) => from && term.dateFrom <= from && from <= term.dateTo) ?? lists?.terms.at(-1);

    const close = () => setEditor(undefined);
    const saved = () => { close(); reload(); };
    const oneDay = Boolean(from && to && from === to);
    const weekRange = Boolean(from && to && to > from && to <= addDays(from, 6));
    const showGrid = !mobile && !movesView && weekRange && !list;
    const initialDay = filter.dateFrom ?? filter.dateTo ?? skipSunday(calendarDay);
    const activeDay = from && to ? scheduleDayInRange(filter.day && from <= filter.day && filter.day <= to ? filter.day : initialDay, from, to) : from;
    const chooseFilters = groupView && !selectedGroups.length && !filter.course && !selectedRoomIds.length;
    const changeView = (view: "mine" | "transfers" | "groups" | "all") => {
        if (groupView) {
            setLastAudiences(selectedAudiences);
            setLastRoomIds(selectedRoomIds);
        }
        const current = movesView ? "transfers" : groupView ? "groups" : personal ? "mine" : "all";
        const params = calendarViewParams(search, current, view, lastAudiences, lastRoomIds);
        params.delete("tab");
        navigate({ search: params.toString() }, { replace: true });
    };
    const changeRequestsView = (open: boolean) => {
        const params = new URLSearchParams(search);
        if (open) params.set("tab", "requests");
        else params.delete("tab");
        navigate({ search: params.toString() }, { replace: true });
    };
    const selectRange = (dateFrom: string, dateTo = dateFrom) => setFilter((f) => ({ ...f, dateFrom, dateTo, day: undefined }));
    const changeLayout = (nextList: boolean) => setFilter((f) => {
        if (nextList) return { ...f, layout: "list" };
        const layout = mobile ? undefined : "grid";
        if (f.layout === "list") return { ...f, layout, dateFrom: undefined, dateTo: undefined, day: undefined };
        return { ...f, layout };
    });
    const move = (step: number) => {
        if (!from || !to) return;
        const next = addDays(from, step);
        const first = scheduleDate(oneDay ? skipSunday(next, step < 0 ? -1 : 1) : next);
        const last = oneDay ? first : scheduleDate(addDays(to, step));
        if (first && last) selectRange(first, last);
    };
    const jumpToWeek = (date: string) => {
        const range = scheduleWeek(date);
        if (scheduleDate(range.from) && scheduleDate(range.to)) selectRange(range.from, range.to);
    };

    const publicLink = (event?: CalendarEvent) => {
        if (movesView || !from || !to || reader || state?.kind !== "private" || !state.publicEventIds?.size) return undefined;
        if (event && !state.publicEventIds.has(event.id)) return undefined;
        if (!event && selectedGroups.length > 1) return undefined;
        const url = new URL(ROUTE.PUBLIC.SCHEDULA, window.location.origin);
        const params = publicScheduleParams(search, from, to);
        if (mobile && activeDay) params.set("day", activeDay);
        if (subscriptionGroup) params.set("group", subscriptionGroup);
        if (personal && student && event?.$typeName === "contract.schedula.entity.Event" && event.details?.audiences.length === 1) {
            params.set("group", event.details.audiences[0].group);
        }
        url.search = params.toString();
        if (event) url.hash = new URLSearchParams({ event: event.id }).toString();
        return url.toString();
    };
    const shareUrl = publicLink();
    const back = new URLSearchParams(search).get("back");
    const backParams = new URLSearchParams(back ?? search);
    backParams.delete("back");
    const scopeBack = backParams.toString();
    const scopeLink = (filters: Record<string, string | undefined>) => {
        const params = new URLSearchParams(search);
        for (const [key, value] of Object.entries(filters)) {
            if (value) params.set(key, value);
            else params.delete(key);
        }
        if (from && to) {
            params.set("from", from);
            params.set("to", to);
        }
        if (!publicView) params.set("view", reader ? "mine" : "all");
        params.set("back", scopeBack);
        return "?" + params.toString();
    };
    const audienceLink: AudienceLink = (group, course, subgroup) => scopeLink({
        group, course: course ? String(course) : undefined, subgroup: publicView ? undefined : subgroup, audiences: undefined,
    });
    const venueLink: VenueLink = (event, room = event.room) => {
        const params = new URLSearchParams(scopeLink({
            site: room?.site?.id, room: room?.id,
            group: undefined, subgroup: undefined, audiences: undefined, course: undefined, teacher: undefined, subject: undefined, type: undefined,
        }));
        if (event.details?.date) {
            params.delete("day");
            params.set("from", event.details.date);
            params.set("to", event.details.date);
        }
        return "?" + params.toString();
    };
    const selectedId = new URLSearchParams(hash.slice(1)).get("event");
    const selected = selectedId ? (events.find(({ id }) => id === selectedId) ?? transfers.find(({ id }) => id === selectedId)) : undefined;
    const eventLink = (event: CalendarEvent) => ({
        search,
        hash: new URLSearchParams({ event: event.id }).toString(),
    });
    const closeCard = () => {
        if (locationState?.scheduleCardOpened) navigate(-1);
        else void navigate({ search }, { replace: true, state: locationState, preventScrollReset: true });
    };
    const unplace = async (event: Event) => {
        setRemoving(true);
        try {
            await schedulaClient.workloadUnplace({ eventId: event.id, revision: event.revision });
            if (window.location.hash === hash) closeCard();
            reload();
            toast.success("Занятие снято. Часы возвращены в остаток нагрузки.");
        } catch (cause) {
            const error = ConnectError.from(cause);
            toast.error(error.rawMessage);
            if (error.code === Code.FailedPrecondition || error.code === Code.NotFound) reload();
        } finally {
            setRemoving(false);
        }
    };
    const editEvent = (item: Event): EditorState | undefined => {
        if (movesView || reader || groupView) return;
        if ((internal?.canEdit || internal?.canPublish) && item.status === EventStatus.DRAFT) return { kind: "event", event: item };
        if ((internal?.canReviewChanges || (internal?.canRequestChange && eventInstructors(item).some(t => t.id === userId))) && item.status !== EventStatus.DRAFT) {
            return { kind: "change", event: item };
        }
    };

    const renderEvent = (event: CalendarEvent) => <EventCard key={event.id} event={event} hideAudience={!groupView && personalTabs && student && !teacher}
        to={eventLink(event)} onOpen={(trigger) => { cardTrigger.current = trigger; }} />;
    const workloads = new Map<string, { name: string; hours: number; unknown: number }>();
    for (const item of internal?.events ?? []) {
        const minutes = item.details?.durationMinutes ?? 0;
        if (item.status !== EventStatus.PUBLISHED || minutes <= 0) continue;
        const hours = eventAcademicHours(internal?.workloadHours[item.id], minutes, catalog?.academicDurations);
        for (const instructor of eventInstructors(item)) {
            const total = workloads.get(instructor.id) ?? { name: instructor.name || instructor.id, hours: 0, unknown: 0 };
            total.hours += hours;
            if (!hours) total.unknown++;
            workloads.set(instructor.id, total);
        }
    }
    const days = new Map<string, CalendarEvent[]>();
    for (const item of events) {
        const { date } = eventFields(item);
        const bucket = days.get(date) ?? [];
        bucket.push(item);
        days.set(date, bucket);
    }
    const visibleDays = [...days].filter(([day]) => !mobile || movesView || !activeDay ||
        (mobileDayView ? day === activeDay : !day || day >= activeDay)).sort(([a], [b]) => a.localeCompare(b));
    const selectedFields = selected && eventFields(selected);
    const selectedEdit = selected?.$typeName === "contract.schedula.entity.Event" ? editEvent(selected) : undefined;
    const requestEvent = teacher && internal?.canRequestChange && selected?.$typeName === "contract.schedula.entity.Event" &&
        eventInstructors(selected).some(t => t.id === userId) && (selected.status === EventStatus.PUBLISHED || selected.status === EventStatus.TRANSFER) ? selected : undefined;
    const departmentEvent = selected?.$typeName === "contract.schedula.entity.Event" && internal?.assignmentDepartments.includes(selected.departmentId) &&
        [EventStatus.DRAFT, EventStatus.PUBLISHED, EventStatus.TRANSFER].includes(selected.status) ? selected : undefined;
    const publishedEvent = !movesView && !groupView && internal?.canPublish && selected?.$typeName === "contract.schedula.entity.Event" &&
        (selected.status === EventStatus.PUBLISHED || selected.status === EventStatus.TRANSFER) ? selected : undefined;
    const placedDraft = selected?.$typeName === "contract.schedula.entity.Event" && selected.status === EventStatus.DRAFT &&
        internal?.canEdit && internal.workloadDraftIds.includes(selected.id) ? selected : undefined;
    const selectedShare = selected && selected.status !== EventStatus.DRAFT && selected.status !== EventStatus.TRANSFER && publicLink(selected);
    const emptySchedule = <p className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground">
        {movesView ? (studentPersonal ? "Перенесённых и отменённых занятий нет." : "Перенесённых занятий нет.") : mobileDayView && activeDay ? `${dateLabel(activeDay)} · Занятий нет.` : "По выбранным условиям занятий нет."}
    </p>;
    const viewTabs = (personalTabs || internal?.canOpenChangeQueue || requestsView) && <div className="flex flex-wrap gap-2"
        role="group" aria-label="Представление расписания">
        {personalTabs ? <>
            <Button size="sm" variant={!requestsView && personal && !movesView ? "secondary" : "ghost"}
                aria-pressed={!requestsView && personal && !movesView} onClick={() => {
                    if (!personal || movesView) changeView("mine");
                    else if (requestsView) changeRequestsView(false);
                }}>Моё расписание</Button>
            <Button size="sm" variant={!requestsView && groupView ? "secondary" : "ghost"} aria-pressed={!requestsView && groupView}
                onClick={() => { if (!groupView) changeView("groups"); else if (requestsView) changeRequestsView(false); }}>Расписание</Button>
            <Button size="sm" variant={!requestsView && movesView ? "secondary" : "ghost"} aria-pressed={!requestsView && movesView}
                onClick={() => { if (!movesView) changeView("transfers"); else if (requestsView) changeRequestsView(false); }}>Переносы</Button>
            {!reader && <Button size="sm" variant={requestsView || personal || groupView ? "ghost" : "secondary"}
                aria-pressed={!requestsView && !personal && !groupView}
                onClick={() => { if (personal || groupView) changeView("all"); else if (requestsView) changeRequestsView(false); }}>Общая сетка</Button>}
        </> : <Button size="sm" variant={requestsView ? "ghost" : "secondary"} aria-pressed={!requestsView}
            onClick={() => { if (requestsView) changeRequestsView(false); }}>Расписание</Button>}
        {(internal?.canOpenChangeQueue || requestsView) && <Button size="sm" variant={requestsView ? "secondary" : "ghost"}
            aria-pressed={requestsView} onClick={() => { if (!requestsView) changeRequestsView(true); }}>Заявки на перенос</Button>}
    </div>;
    if (requestsView) return <div className="min-w-0 space-y-5">
        <h1 className="text-2xl font-semibold tracking-tight">Заявки на перенос</h1>
        {viewTabs}
        <CommonControlState isLoading={!state} isError={state?.kind === "error"}
            error={<CommonServiceError service="расписания" hint={state?.kind === "error" ? state.error.rawMessage : undefined} onRetry={reload} />}
            isEmpty={!!state && !internal?.canOpenChangeQueue}
            empty={<p className="text-sm text-muted-foreground">Заявки на перенос недоступны для вашей учётной записи.</p>}>
            {internal?.canReviewChanges && <div role="group" aria-label="Источник заявок" className="mb-4 flex flex-wrap gap-2">
                <Button size="sm" variant={departmentRequests ? "ghost" : "secondary"} aria-pressed={!departmentRequests}
                    onClick={() => setDepartmentRequests(false)}>Индивидуальные заявки</Button>
                <Button size="sm" variant={departmentRequests ? "secondary" : "ghost"} aria-pressed={departmentRequests}
                    onClick={() => setDepartmentRequests(true)}>Заявки кафедр</Button>
            </div>}
            {internal?.canOpenChangeQueue && (internal.canReviewChanges && departmentRequests ?
                <SchedulaChangeQueue key="departments" departmentId={0} onCalendarChange={reload} /> :
                <SchedulaChangeQueue key="individual" canSubmit={teacher && internal.canRequestChange}
                    initialDate={filter.day ?? initialDay} onCalendarChange={reload} />)}
        </CommonControlState>
    </div>;

    return (
        <Collapsible open={filtersOpen} onOpenChange={setFiltersOpen} className="min-w-0 space-y-5">
            {!movesView && back !== null && <Button asChild size="sm" variant="ghost">
                <Link replace to={{ search: scopeBack }}><ChevronLeftIcon />К исходной выборке</Link>
            </Button>}
            <header className="flex flex-wrap items-start justify-between gap-3">
                <div>
                    <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
                        <CalendarDaysIcon className="size-5 shrink-0 text-primary" />
                        {publicView ? "Публичное расписание" : personal ? "Моё расписание" : "Расписание"}
                    </h1>
                </div>
                {!movesView && <div className="flex flex-wrap gap-2">
                    {!reader && subscriptionGroup && (publicView || shareUrl) && <CalendarSubscription group={subscriptionGroup} title={`Группа ${subscriptionGroup}`} />}
                    {!publicView && shareUrl && <CommonShareLink url={shareUrl} label="Публичная ссылка" />}
                    {!groupView && (internal?.canEdit || !!internal?.assignmentDepartments.length) && <Button size="sm" asChild><Link to={{ pathname: ROUTE.SCHEDULA_PLANNER, search: workloadSearch(search, workloadTerm?.id) }}>Открыть шахматку</Link></Button>}
                </div>}
            </header>

            {viewTabs}

            {groupView && <div className="flex flex-wrap items-end gap-3">
                {audienceFilters}
                <CommonFilterMultiSelect label="Аудитории" values={selectedRoomIds} disabled={!groupRoomOptions.size}
                    options={[...groupRoomOptions].sort(([, a], [, b]) => audienceOrder.compare(a, b)).map(([value, label]) => ({ value, label }))}
                    emptyLabel="Выбрать аудитории" allLabel="Снять выбор"
                    onChange={(roomIds) => setFilter((f) => ({ ...f, roomId: undefined, roomIds }))} />
            </div>}

            {mobile && !movesView && from && to && <MobileCalendarNav from={from} to={to} day={activeDay}
                today={calendarDay} days={days} loaded={!!(internal || external) && !chooseFilters} list={list}
                onDay={(day) => {
                    if (day < from || day > to) selectRange(day);
                    else setFilter((f) => ({ ...f, dateFrom: from, dateTo: to, day }));
                }}
                onList={changeLayout}
                onToday={() => selectRange(calendarDay)} canLeaveRange={oneDay || weekRange} />}
            {!mobile && !movesView && <div className="flex flex-wrap items-center gap-2">
                {(oneDay || weekRange) && <Button size="icon-sm" variant="ghost" aria-label="Предыдущий период"
                    onClick={() => move(oneDay ? -1 : -7)}><ChevronLeftIcon /></Button>}
                {firstDay && lastDay && firstDay <= lastDay && <strong className="text-sm">
                    {firstDay === lastDay ? dateLabel(firstDay) : `${dateLabel(firstDay)} – ${dateLabel(lastDay)}`}
                </strong>}
                {(oneDay || weekRange) && <Button size="icon-sm" variant="ghost" aria-label="Следующий период"
                    onClick={() => move(oneDay ? 1 : 7)}><ChevronRightIcon /></Button>}
                <Button size="sm" variant="ghost" disabled={isSunday(calendarDay)} onClick={() => selectRange(calendarDay)}>Сегодня</Button>
                <div className="flex flex-wrap gap-1" role="group" aria-label="Масштаб расписания">
                    <Button size="sm" variant={oneDay ? "secondary" : "ghost"} aria-pressed={oneDay}
                        onClick={() => selectRange(skipSunday(from ?? calendarDay))}>День</Button>
                    <Button size="sm" variant={weekRange ? "secondary" : "ghost"} aria-pressed={weekRange}
                        onClick={() => jumpToWeek(from ?? calendarDay)}>Неделя</Button>
                </div>
                {week > 0 && (oneDay || weekRange) && <Badge variant="outline">{week}-я учебная неделя · {week % 2 === 0 ? "чётная" : "нечётная"}</Badge>}
                {(weekRange || list) && <div className="flex flex-wrap gap-1" role="group" aria-label="Вид расписания">
                    <Button size="sm" variant={showGrid ? "secondary" : "ghost"} aria-pressed={showGrid}
                        onClick={() => changeLayout(false)}>Сетка</Button>
                    <Button size="sm" variant={list ? "secondary" : "ghost"} aria-pressed={list}
                        onClick={() => changeLayout(true)}>Список</Button>
                </div>}
                <CollapsibleTrigger asChild>
                    <Button type="button" variant="outline" size="sm"><SlidersHorizontalIcon />Фильтры</Button>
                </CollapsibleTrigger>
            </div>}

            {!movesView && <CollapsibleContent className="flex flex-wrap items-end gap-3 rounded-xl border bg-muted/30 p-3">
                {list && <fieldset className="min-w-0">
                    <legend className="mb-1 text-xs font-medium text-muted-foreground">Период</legend>
                    <div className="flex flex-wrap items-center gap-1.5">
                        <SchedulaDateField label="Период: с" hideLabel clearable excludeSunday value={from} onChange={(next) => {
                            if (next) selectRange(next, to && to >= next ? to : next);
                            else setFilter((f) => ({ ...f, dateFrom: undefined, dateTo: undefined, day: undefined }));
                        }} />
                        <span aria-hidden="true" className="text-muted-foreground">–</span>
                        <SchedulaDateField label="Период: по" hideLabel clearable excludeSunday value={to} min={from}
                            onChange={(next) => { if (from || next) selectRange(from || next, next || from); }} />
                    </div>
                </fieldset>}
                {list && !!lists?.terms.length && <CommonFilterSelect searchable label="Семестр" value={currentTerm?.id} allLabel="Выбрать семестр"
                    options={selectOptions(lists.terms)} onChange={(id) => {
                        const term = lists.terms.find((item) => item.id === id);
                        if (term) selectRange(term.dateFrom, term.dateTo);
                        else setFilter((f) => ({ ...f, dateFrom: undefined, dateTo: undefined, day: undefined }));
                    }} />}
                {(!reader || groupView) && <CommonFilterSelect searchable label="Курс" value={filter.course?.toString()} allLabel="Все"
                        onChange={(course) => setFilter((f) => ({ ...f, ...(groupView ? calendarAudienceFilter([]) : {}), course: course ? Number(course) : undefined }))}
                        options={Array.from({ length: 6 }, (_, i) => ({ value: String(i + 1), label: `${i + 1}-й курс` }))} />}
                {!reader && !groupView && <>
                    {publicView ? <CommonFilterSelect searchable label="Группа" value={filter.group} options={groupOptions} allLabel="Все группы"
                        onChange={(group) => setFilter((f) => ({ ...f, group, subgroup: undefined, audiences: undefined }))} /> : audienceFilters}
                    {!publicView && <CommonFilterSelect searchable label="Преподаватель" allLabel="Все" value={filter.instructorId}
                        options={selectOptions(catalog?.instructors, filter.instructorId)}
                        onChange={(instructorId) => setFilter((f) => ({ ...f, instructorId }))} />}
                    <CommonFilterSelect searchable label="Дисциплина" allLabel="Все" value={filter.subjectId}
                        options={selectOptions(lists?.subjects ?? external?.subjects, filter.subjectId)}
                        onChange={(subjectId) => setFilter((f) => ({ ...f, subjectId }))} />
                    <CommonFilterSelect searchable label="Корпус или база" allLabel="Все" value={filter.siteId}
                        options={selectOptions(sites, filter.siteId)}
                        onChange={(siteId) => setFilter((f) => ({ ...f, siteId }))} />
                    <CommonFilterSelect searchable label="Площадка" allLabel="Все" value={filter.roomId}
                        options={selectOptions(rooms?.map(({ id, name, siteId }) => ({
                            id, name: [...new Set([name, siteNames.get(siteId)])].filter(Boolean).join(" · "),
                        })), filter.roomId)}
                        onChange={(roomId) => setFilter((f) => ({ ...f, roomId }))} />
                </>}
                <CommonFilterSelect searchable label="Тип события" allLabel="Все" value={filter.type?.toString()}
                    options={Object.entries(eventTypes).slice(1).map(([value, label]) => ({ value, label }))}
                    onChange={(kind) => setFilter((f) => ({ ...f, type: kind ? Number(kind) : undefined }))} />
                <Button variant="ghost" className="self-end" onClick={() => setFilter({ view: filter.view, layout: filter.layout,
                    ...(!list && { dateFrom: filter.dateFrom, dateTo: filter.dateTo, day: filter.day }),
                    ...calendarAudienceFilter(groupView ? selectedGroups.map((group) => ({ group })) : []),
                })}>Сбросить</Button>
                {loadingAudiences && <p role="status" className="basis-full text-sm text-muted-foreground">Загружаем группы…</p>}
                {audienceError && <p role="alert" className="basis-full text-sm text-destructive">Не удалось загрузить группы. <Button variant="link" size="sm" onClick={reload}>Повторить</Button></p>}
            </CollapsibleContent>}

            {catalogError && !publicView && <p role="alert" className="text-sm text-destructive">{catalogError.rawMessage}</p>}
            <CommonControlState isLoading={!state} isError={state?.kind === "error"}
                isEmpty={chooseFilters || (!showGrid && !visibleDays.length && !visibleTransfers.length)}
                empty={chooseFilters ? <p className="text-sm text-muted-foreground">{groupOptions.length || groupRoomOptions.size
                    ? "Выберите группы, курс или аудитории для просмотра расписания." : "За выбранный период расписания нет."}</p> : emptySchedule}
                error={<CommonServiceError service="schedula" hint={state?.kind === "error" ? state.error.rawMessage : undefined} onRetry={reload} />}>
                {showGrid && from && to ? <WeekGrid from={from} to={to} today={calendarDay} days={days} desktop={desktop} eventOpen={Boolean(selectedId)}
                    onDay={selectRange} renderEvent={renderEvent} /> :
                    visibleDays.length > 0 && <div className="max-w-4xl space-y-4">
                        {visibleDays.map(([day, items]) => <section key={day} className="min-w-0 space-y-2">
                            <h2 className="text-sm font-semibold">{dateLabel(day, movesView)}</h2>
                            {day ? [...calendarEventsByStart(items)].map(([start, events]) =>
                                <CalendarEventGroup key={start ?? "untimed"} date={day} start={start} count={events.length} desktop={desktop} eventOpen={Boolean(selectedId)}>
                                    {events.map(renderEvent)}
                                </CalendarEventGroup>) : items.map(renderEvent)}
                        </section>)}
                    </div>}
                {!visibleDays.length && <div className={cn(showGrid && "mt-3")}>{emptySchedule}</div>}
                {!mobileDayView && !movesView && internal?.canViewReports && workloads.size > 0 && weekRange && <details className="mt-4 rounded-lg border p-3">
                    <summary className="cursor-pointer text-sm font-medium">Нагрузка преподавателей за выбранный период</summary>
                    <ul className="mt-2 space-y-1 text-sm text-muted-foreground">
                        {[...workloads].map(([id, { name, hours, unknown }]) => <li key={id}>{name} · {hours} ак. ч.
                            {unknown > 0 && ` · Занятий без нормы: ${unknown}`}</li>)}
                    </ul>
                </details>}
                {visibleTransfers.length > 0 && <section className="mt-6 space-y-2">
                    <h2 className="font-semibold">Перенос</h2>
                    <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">{visibleTransfers.map(renderEvent)}</div>
                </section>}
            </CommonControlState>

            <Dialog open={Boolean(selectedId)} onOpenChange={(open) => { if (!open) closeCard(); }}>
                <DialogContent onCloseAutoFocus={(event) => {
                    const trigger = cardTrigger.current;
                    cardTrigger.current = null;
                    if (trigger?.isConnected) {
                        event.preventDefault();
                        trigger.focus({ preventScroll: true });
                    }
                }}>
                    <DialogHeader>
                        <DialogTitle>{selected?.subject?.name ?? (state ? "Занятие недоступно" : "Загрузка занятия")}</DialogTitle>
                        <DialogDescription>
                            {selectedFields ? dateLabel(selectedFields.date, movesView) : state ? "Проверьте ссылку или откройте занятие из расписания." :
                                movesView ? "Загружаем занятие." : "Загружаем выбранный период."}
                        </DialogDescription>
                    </DialogHeader>
                    {selected && <SchedulaEventDetails key={selected.id + ":" + ("revision" in selected ? selected.revision : "")}
                        event={selected} audienceLink={groupView || movesView ? undefined : audienceLink} venueLink={groupView || movesView ? undefined : venueLink}
                        withWorkload={!movesView && !groupView && !!(internal?.canEdit || internal?.canPublish)} canCancel={!!publishedEvent}
                        canGoRemote={!movesView && !groupView && (selected.status === EventStatus.DRAFT && "departmentId" in selected && !selected.departmentId && !!internal?.canEdit ||
                            selected.status === EventStatus.PUBLISHED && !!internal?.canPublish)}
                        academicDurations={catalog?.academicDurations} onRefresh={reload}>
                        {publishedEvent && catalog && <Button size="sm" onClick={() => { closeCard(); setEditor({ kind: "move", event: publishedEvent }); }}>Перенести</Button>}
                        {departmentEvent && <Button size="sm" variant="outline" onClick={() => { closeCard(); setEditor({ kind: "departmentRequest", event: departmentEvent }); }}>Запросить перенос от кафедры</Button>}
                        {requestEvent && <Button size="sm" variant="outline" onClick={() => { closeCard(); setEditor({ kind: "request", event: requestEvent }); }}>Запросить перенос</Button>}
                        {selectedEdit && <Button size="sm" disabled={removing} onClick={() => { closeCard(); setEditor(selectedEdit); }}>
                            {selectedEdit.kind === "event" ? "Открыть черновик" : "Изменения"}
                        </Button>}
                        {placedDraft && <Button size="sm" variant="outline" disabled={removing}
                                onClick={() => void unplace(placedDraft)}>
                                {removing ? "Снимаем…" : "Снять с размещения"}
                            </Button>}
                        {!publicView && selectedShare && <CommonShareLink url={selectedShare} label="Публичная ссылка" />}
                    </SchedulaEventDetails>}
                    {!publicView && personal && student && !movesView
                        && selected?.$typeName === "contract.schedula.entity.Event" && selected.status === EventStatus.PUBLISHED
                        && <SchedulaEventFeedback key={`${selected.id}:${selected.revision}`} event={selected} onRefresh={reload} />}
                </DialogContent>
            </Dialog>

            {internal && catalog && editor?.kind === "event" && (internal.canEdit || internal.canPublish) && <SchedulaEditor catalog={catalog}
                event={editor.event} canEdit={internal.canEdit && (!editor.event.departmentId || editor.event.details?.startMinute === undefined)} canPublish={internal.canPublish}
                fromWorkload={internal.workloadDraftIds.includes(editor.event.id)}
                suggestedDate={from} suggestedRoomId={filter.roomId} onClose={close} onSaved={saved} />}
            {internal?.canPublish && catalog && editor?.kind === "move" && <SchedulaMove event={editor.event} catalog={catalog}
                onClose={close} onSaved={saved} />}
            {(editor?.kind === "request" || editor?.kind === "departmentRequest") && <SchedulaTransferDialog event={editor.event}
                departmentId={editor.kind === "departmentRequest" ? editor.event.departmentId : undefined} onRefresh={reload} onClose={close} onSubmitted={saved} />}
            {catalog && editor?.kind === "change" && <SchedulaChanges event={editor.event} catalog={catalog}
                canSubmit={!!internal?.canReviewChanges || (!!internal?.canRequestChange && eventInstructors(editor.event).some(t => t.id === userId))}
                onClose={close} onSaved={reload} />}
        </Collapsible>
    );
}

const mobileWeekday = new Intl.DateTimeFormat("ru-RU", { weekday: "short", timeZone: "UTC" });
const mobileWeekLabel = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function MobileCalendarNav({ from, to, day, today, days, loaded, list, onDay, onList, onToday, canLeaveRange }: {
    from: string; to: string; day?: string; today: string; days: Map<string, CalendarEvent[]>; loaded: boolean; list: boolean;
    onDay: (day: string) => void; onList: (list: boolean) => void; onToday: () => void; canLeaveRange: boolean;
}) {
    const { dateFrom: monday, dateTo: saturday } = mobileCalendarRange(day || from);
    const adjacentDay = (offset: number) => {
        const target = scheduleDate(addDays(day || from, offset));
        if (!target) return;
        const bounded = scheduleDayInRange(target, from, to);
        if (bounded && (bounded < monday || bounded > saturday)) return bounded;
        return canLeaveRange ? target : undefined;
    };
    const previous = adjacentDay(-7);
    const next = adjacentDay(7);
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

function WeekGrid({ from, to, today, days, desktop, eventOpen, onDay, renderEvent }: {
    from: string; to: string; today: string; days: Map<string, CalendarEvent[]>; desktop: boolean; eventOpen: boolean;
    onDay: (date: string) => void; renderEvent: (event: CalendarEvent) => ReactNode;
}) {
    const dayStart = 8 * 60 + 30;
    type Slot = number | "early" | "untimed";
    type EventGroup = { start: number | undefined; events: CalendarEvent[] };
    const columns: { date: string; slots: Map<Slot, EventGroup[]> }[] = [];
    const startTimes = new Set<Slot>([dayStart]);
    for (let date = from; date <= to; date = addDays(date, 1)) {
        if (isSunday(date)) continue;
        const slots = new Map<Slot, EventGroup[]>();
        for (const [start, events] of calendarEventsByStart(days.get(date) ?? [])) {
            const slot = start === undefined ? "untimed" : start < dayStart ? "early" : start;
            startTimes.add(slot);
            const groups = slots.get(slot) ?? [];
            groups.push({ start, events });
            slots.set(slot, groups);
        }
        columns.push({ date, slots });
    }
    const rows: Slot[] = [...startTimes].filter((slot) => typeof slot === "number").sort((a, b) => a - b);
    if (startTimes.has("early")) rows.push("early");
    if (startTimes.has("untimed")) rows.push("untimed");
    const unscheduled = days.get("") ?? [];

    return <>
        <div className="overflow-x-auto rounded-xl border" role="region" aria-label="Недельная сетка" tabIndex={0}>
            <table className="w-full table-fixed text-left text-sm" style={{ minWidth: 96 + columns.length * 160 }}>
                <colgroup>
                    <col className="w-24" />
                    <col span={columns.length} />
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
                    {rows.map((start) => <tr key={start} className="border-b last:border-b-0">
                        <th scope="row" className="sticky left-0 z-10 bg-card px-3 py-2 align-top text-xs">
                            {start === "early" ? `До ${timeLabel(dayStart)}` : start === "untimed" ? "Без времени" : timeLabel(start)}
                        </th>
                        {columns.map(({ date, slots }) => <td key={date} className="border-l p-1 align-top">
                            <div className="space-y-1">{slots.get(start)?.map(({ start, events }) =>
                                <CalendarEventGroup key={start ?? "untimed"} date={date} start={start} count={events.length} desktop={desktop} eventOpen={eventOpen}>
                                    {events.map(renderEvent)}
                                </CalendarEventGroup>)}</div>
                        </td>)}
                    </tr>)}
                </tbody>
            </table>
        </div>
        {unscheduled.length > 0 && <section className="mt-4 max-w-4xl space-y-2">
            <h2 className="text-sm font-semibold">Дата не назначена</h2>
            {unscheduled.map(renderEvent)}
        </section>}
    </>;
}

function CalendarEventGroup({ date, start, count, desktop, eventOpen, children }: {
    date: string; start?: number; count: number; desktop: boolean; eventOpen: boolean; children: ReactNode;
}) {
    if (start === undefined || count < 2) return children;
    const time = timeLabel(start);
    const title = `${dateLabel(date)} · ${time}`;
    const triggerClass = cn(calendarCardStyle, "w-full cursor-pointer text-left hover:border-primary/50 data-open:bg-primary/10");
    const trigger = <>
        <span className="flex items-center justify-between gap-1 font-mono font-semibold">
            {time}<ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        </span>
        <span className="block font-semibold">На это время — {lessonCountLabel(count)}</span>
    </>;
    const listClass = "grid min-h-0 content-start gap-1 overflow-y-auto overscroll-contain p-0.5";
    const closeButton = <Button type="button" variant="ghost" size={desktop ? "icon-sm" : "icon-lg"} aria-label="Закрыть список пар">
        <XIcon aria-hidden />
    </Button>;

    if (!desktop) return <Dialog>
        <DialogTrigger className={triggerClass}>{trigger}</DialogTrigger>
        <DialogContent aria-describedby={undefined} showCloseButton={false}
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

function EventCard({ event, to, onOpen, hideAudience }: {
    event: CalendarEvent;
    to: { search: string; hash: string };
    onOpen?: (trigger: HTMLAnchorElement) => void;
    hideAudience?: boolean;
}) {
    const { date, start, duration, kind, groups, location, remote } = eventFields(event);
    const item = event.$typeName === "contract.schedula.entity.Event" ? event : undefined;
    const subjectBorder = eventSubjectBorder(event);
    const status = eventStatuses[event.status];
    const courses = [...new Set(groups.flatMap(({ course }) => course ? [course] : []))];
    const audience = hideAudience ? "" : [
        ...courses.map((course) => `${course}-й курс`),
        ...groups.map(({ group, subgroup }) => subgroup ? `${group} (${subgroup})` : group),
    ].join(" · ");
    const place = remote ? "" : item ? eventRoomsLabel(item) : location;
    const person = item && (item.instructorName || eventDepartment(item));
    return <Link to={to} state={{ scheduleCardOpened: true }} preventScrollReset
        onClick={(click) => onOpen?.(click.currentTarget)}
        className={cn(calendarCardStyle, subjectBorder ? ["border-s-3", subjectBorder] : "hover:border-primary/50", remote && "bg-primary/5")}>
        <div className="flex flex-wrap items-baseline gap-x-1.5 text-muted-foreground">
            <span className="font-mono font-semibold text-foreground">{eventTime(start, duration)}</span>
            {event.subject?.name && <span>{eventTypes[kind]}</span>}
            {status && <span className={cn("font-medium", event.status === EventStatus.CANCELLED && "text-destructive")}>{status}</span>}
            {remote && <SchedulaRemoteBadge />}
        </div>
        <h3 className="line-clamp-2 font-semibold">{event.subject?.name || eventTypes[kind]}</h3>
        {audience && <p className="line-clamp-2 text-muted-foreground">{audience}</p>}
        {(person || place) && <p className="line-clamp-2 text-muted-foreground">{[person, place].filter(Boolean).join(" · ")}</p>}
        {event.status === EventStatus.TRANSFER && date && <p className="text-muted-foreground">{dateLabel(date)}</p>}
        {event.change !== ChangeType.UNSPECIFIED && event.change !== ChangeType.REMOTE && event.status !== EventStatus.CANCELLED && <p className="text-primary">{changeTypes[event.change]}</p>}
    </Link>;
}
