import { CalendarSubscription } from "@/shared/components/schedule/calendar-subscription";
import { useRef, useState } from "react";
import { createPath, Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { Code, ConnectError } from "@connectrpc/connect";
import { toast } from "sonner";
import { CalendarDaysIcon, CalendarPlusIcon, ChevronLeftIcon, ChevronRightIcon, Link2Icon, SlidersHorizontalIcon } from "lucide-react";
import { UserRole } from "@fesmu/contract/fesmu/enum/v1/user.enum_pb";
import type { Event } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import { EventStatus } from "@fesmu/contract/schedula/enum/schedule.enum_pb";
import { useCan } from "@/features/access";
import { useUserProvider } from "@/features/provider/user.provider";
import { CommonFilterMultiSelect, CommonFilterSelect } from "@/shared/components/filter";
import { CommonShareLink } from "@/shared/components/share";
import { CommonControlState, CommonServiceError } from "@/shared/components/state";
import { ROUTE } from "@/shared/config/path";
import { PermissionAction, PermissionSection } from "@/shared/config/permissions";
import { cn } from "@/shared/lib/utils";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/shared/ui/collapsible";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { SchedulaDateField } from "./schedula-date-field.ui";
import { SchedulaEventDetails } from "./schedula-event-details.ui";
import { SchedulaEventFeedback } from "./schedula-event-feedback.ui";
import { eventAcademicHours } from "./schedula-lecture.utils";
import { SchedulaMove } from "./schedula-move.ui";
import { SchedulaChanges } from "./schedula-changes.ui";
import { SchedulaChangeQueue } from "./schedula-change-queue.ui";
import { SchedulaSlots } from "./schedula-slots.ui";
import { SchedulaTransferDialog } from "./schedula-transfer-request.ui";
import { SchedulaEditor } from "./schedula-editor.ui";
import { SchedulaDesktopNotice } from "./schedula-desktop-notice.ui";
import { schedulaClient } from "./schedula.api";
import { useCalendarEvent, usePlanningDesktop, useSchedula, useSchedulaDesktop, useSchedulaMobile } from "./schedula.fn";
import { addDays, calendarAudienceFilter, calendarEventsByStart, calendarRoomFilter, calendarScopeParams, calendarViewParams, canGoRemote, dateLabel, eventFields, eventInstructors, eventTypes, isDepartmentMakeup, isSunday, publicRoomLabel, publicScheduleParams, roomLabel, scheduleDate, scheduleDayInRange, scheduleWeek, schedulaReloadUrl, skipSunday, today, workloadSearch, type CalendarAudience, type CalendarView } from "./schedula.utils";
import { CalendarEventGroup, EventCard, MobileCalendarNav, WeekGrid, type CalendarEvent } from "./schedula-calendar-grid.ui";

type EditorState = { kind: "event"; event: Event } | { kind: "change" | "move" | "request" | "departmentRequest"; event: Event };
type AudienceLink = (group?: string, course?: number, subgroup?: string) => string;
type VenueLink = (event: Event, room?: Event["room"]) => string;
const filterGrid = "grid grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] items-end gap-3";
const audienceOrder = new Intl.Collator("ru", { numeric: true });

const initialReload = (() => {
    if (typeof window === "undefined") return;
    const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    const { href, pathname, search, hash } = window.location;
    const target = schedulaReloadUrl(href, navigation?.type);
    if (!target) return;
    return { from: createPath({ pathname, search, hash }), key: window.history.state?.key ?? "default", to: new URL(target) };
})();

export function Schedula({ publicView = false }: { publicView?: boolean }) {
    const location = useLocation();
    if (initialReload?.key === location.key && initialReload.from === createPath(location)) {
        return <Navigate replace to={createPath(initialReload.to)} state={location.state} />;
    }
    return <SchedulaCalendar publicView={publicView} />;
}

function SchedulaCalendar({ publicView }: { publicView: boolean }) {
    const roles = useUserProvider((s) => s.user?.roles);
    const userId = useUserProvider((s) => s.user?.uuid);
    const teacher = roles?.includes(UserRole.TEACHER) ?? false;
    const student = roles?.includes(UserRole.STUDENT) ?? false;
    const admin = roles?.includes(UserRole.ADMIN) ?? false;
    const canEdit = useCan(PermissionSection.SCHEDULE_DRAFTS);
    const canPublish = useCan(PermissionSection.SCHEDULE_PUBLICATION);
    const canViewReports = useCan(PermissionSection.SCHEDULE_REPORTS, PermissionAction.FETCH);
    const { search, hash, state: locationState, key: locationKey } = useLocation();
    const navigate = useNavigate();
    const mobile = useSchedulaMobile();
    const desktop = useSchedulaDesktop();
    const planningDesktop = usePlanningDesktop();
    const calendarDay = today();
    const [filtersOpen, setFiltersOpen] = useState(false);
    const [lastAudiences, setLastAudiences] = useState<CalendarAudience[]>([]);
    const [lastRoomIds, setLastRoomIds] = useState<string[]>([]);
    const personalRole = publicView ? undefined : student ? "student" : teacher ? "teacher" : undefined;
    const personalTabs = !!personalRole;
    const groupOnly = !publicView && !personalTabs && !canEdit && !canPublish && !canViewReports;
    const { filter, setFilter, dateFrom, dateTo, range, page, version, groupView, upcoming, personal: requestedPersonal, managesSchedule, controls, state, catalog, catalogError, reload, groups, roomOptions, publicOptions, selectedAudiences, audienceError, loadingAudiences } =
        useSchedula(publicView, personalTabs && !admin, personalRole, groupOnly, filtersOpen, calendarDay, mobile, userId);
    const [editor, setEditor] = useState<EditorState>();
    const [departmentRequests, setDepartmentRequests] = useState(false);
    const [removing, setRemoving] = useState(false);
    const cardTrigger = useRef<HTMLAnchorElement>(null);
    const internal = state?.kind === "private" ? state.result : undefined;
    const external = state?.kind === "public" ? state.result : undefined;
    const requestsView = !publicView && filter.tab === "requests";
    const slotsView = !publicView && filter.tab === "slots";
    const workspaceView = requestsView || slotsView;
    const reader = !publicView && !admin && (student || teacher) && !managesSchedule;
    const personal = !groupView && (reader || requestedPersonal);
    const studentPersonal = personal && student && !teacher;
    const calendarEvents = internal?.events ?? external?.events ?? [];
    const makeupsView = upcoming === "makeups";
    const events = makeupsView ? internal?.upcomingMakeups ?? [] : upcoming === "transfers" ? internal?.upcomingMoves ?? [] :
        studentPersonal ? calendarEvents.filter(({ status }) => status !== EventStatus.CANCELLED) : calendarEvents;
    const list = filter.layout === "list";
    const mobileDayView = mobile && !upcoming && !list;
    const transfers = (upcoming ? undefined : internal?.transfers) ?? [];
    const visibleTransfers = mobileDayView ? [] : transfers;
    const from = dateFrom ?? internal?.dateFrom ?? external?.dateFrom;
    const to = dateTo ?? dateFrom ?? internal?.dateTo ?? external?.dateTo;
    const firstDay = from && skipSunday(from);
    const lastDay = to && skipSunday(to, -1);
    const week = internal?.academicWeek ?? external?.academicWeek ?? 0;
    const lists = catalog?.catalog;
    const rangeFrom = range.dateFrom ?? from;
    const rangeTo = range.dateTo ?? to;
    const currentTerm = lists?.terms.find((term) => term.dateFrom === rangeFrom && term.dateTo === rangeTo);
    const sites = lists?.sites ?? publicOptions?.sites;
    const siteNames = new Map(sites?.map(({ id, name }) => [id, name]));
    const rooms = lists?.rooms.map((room) => ({ id: room.id, name: roomLabel(room) })) ??
        publicOptions?.rooms.map((room) => ({ id: room.id, name: publicRoomLabel(room, siteNames.get(room.siteId)) }));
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
    const selectedRoomIds = groupOnly ? [] : filter.roomIds ?? (filter.roomId ? [filter.roomId] : []);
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
    const courseFilter = <CommonFilterSelect searchable label="Курс" value={filter.course?.toString()} allLabel="Все"
        onChange={(course) => setFilter((f) => ({ ...f, ...(groupView ? calendarAudienceFilter([]) : {}), course: course ? Number(course) : undefined }))}
        options={Array.from({ length: 6 }, (_, i) => ({ value: String(i + 1), label: `${i + 1}-й курс` }))} />;

    const workloadTerm = lists?.terms.find((term) => from && term.dateFrom <= from && from <= term.dateTo) ?? lists?.terms.at(-1);

    const close = () => setEditor(undefined);
    const saved = () => { close(); reload(); };
    const oneDay = Boolean(from && to && from === to);
    const weekRange = Boolean(from && to && to > from && to <= addDays(from, 6));
    const showGrid = !mobile && !upcoming && weekRange && !list;
    const selectedWeekIncludesToday = from && to && from <= calendarDay && calendarDay <= to;
    const initialDay = page?.paged
        ? (selectedWeekIncludesToday ? skipSunday(calendarDay) : page.dateFrom)
        : (filter.dateFrom ?? filter.dateTo ?? skipSunday(calendarDay));
    const activeDay = from && to ? scheduleDayInRange(filter.day && from <= filter.day && filter.day <= to ? filter.day : initialDay, from, to) : from;
    const chooseFilters = groupView && !selectedGroups.length && !filter.course && !selectedRoomIds.length;
    const changeView = (view: CalendarView) => {
        if (groupView) {
            setLastAudiences(selectedAudiences);
            setLastRoomIds(selectedRoomIds);
        }
        const current = upcoming ?? (groupView ? "groups" : personal ? "mine" : "all");
        const params = calendarViewParams(search, current, view, lastAudiences, lastRoomIds);
        params.delete("tab");
        navigate({ search: params.toString() }, { replace: true });
    };
    const changeTab = (tab?: "requests" | "slots") => {
        const params = new URLSearchParams(search);
        if (tab) params.set("tab", tab);
        else params.delete("tab");
        navigate({ search: params.toString() }, { replace: true });
    };
    const selectRange = (dateFrom: string, dateTo = dateFrom) => setFilter((f) => ({ ...f, dateFrom, dateTo, day: undefined, week: undefined }));
    const selectPage = (week?: string) => {
        if (week) setFilter((f) => ({ ...f, week, day: undefined }));
    };
    const changeLayout = (nextList: boolean) => setFilter((f) => {
        if (nextList) return { ...f, layout: "list" };
        const layout = mobile ? undefined : "grid";
        if (f.layout === "list") return { ...f, layout, dateFrom: undefined, dateTo: undefined, day: undefined, week: undefined };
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
        if (upcoming || !from || !to || reader || state?.kind !== "private" || !state.publicEventIds?.size) return undefined;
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
    const backParams = new URLSearchParams(back ?? "");
    backParams.delete("back");
    const scopeView = publicView ? undefined : reader ? "groups" : "all";
    const audienceLink: AudienceLink = (group, course, subgroup) => "?" + calendarScopeParams(search, scopeView, {
        group, course: course ? String(course) : undefined, subgroup: publicView ? undefined : subgroup,
    }, from, to).toString();
    const venueLink: VenueLink = (event, room = event.room) => {
        const date = event.details?.date;
        return "?" + calendarScopeParams(search, scopeView, {
            site: room?.site?.id, room: room?.id, ...(date ? { day: undefined } : {}),
        }, date || from, date || to).toString();
    };
    const selectedId = new URLSearchParams(hash.slice(1)).get("event");
    const listedEvent = selectedId ? (events.find(({ id }) => id === selectedId) ?? transfers.find(({ id }) => id === selectedId)) : undefined;
    const loadDetails = !!(internal?.compactCalendar && listedEvent);
    const detail = useCalendarEvent(loadDetails ? selectedId ?? undefined : undefined, locationKey, version, userId);
    const selected = loadDetails ? detail.current?.event : listedEvent;
    const loadingDetails = !state || loadDetails && !detail.current;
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
        if (upcoming || reader || groupView) return;
        if (item.cycleId || isDepartmentMakeup(item)) {
            return internal?.canReviewChanges && item.status !== EventStatus.DRAFT ? { kind: "change", event: item } : undefined;
        }
        if ((internal?.canEdit || internal?.canPublish) && item.status === EventStatus.DRAFT) return { kind: "event", event: item };
        if ((internal?.canReviewChanges || (internal?.canRequestChange && eventInstructors(item).some(t => t.id === userId))) && item.status !== EventStatus.DRAFT) {
            return { kind: "change", event: item };
        }
    };

    const renderEvent = (event: CalendarEvent) => <EventCard key={event.id} event={event} hideAudience={makeupsView || !groupView && personalTabs && student && !teacher}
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
    const visibleDays = [...days].filter(([day]) => !mobile || upcoming || page?.paged && list || !activeDay ||
        (mobileDayView ? day === activeDay : !day || day >= activeDay)).sort(([a], [b]) => a.localeCompare(b));
    const selectedFields = selected && eventFields(selected);
    const makeup = selected?.$typeName === "contract.schedula.entity.Event" && isDepartmentMakeup(selected);
    const selectedEdit = selected?.$typeName === "contract.schedula.entity.Event" ? editEvent(selected) : undefined;
    const requestEvent = !makeupsView && teacher && internal?.canRequestChange && selected?.$typeName === "contract.schedula.entity.Event" &&
        eventInstructors(selected).some(t => t.id === userId) && (selected.status === EventStatus.PUBLISHED || selected.status === EventStatus.TRANSFER) ? selected : undefined;
    const departmentEvent = !makeup && selected?.$typeName === "contract.schedula.entity.Event" &&
        (!selected.cycleId || selected.status !== EventStatus.DRAFT) &&
        (selected.cycleId ? internal?.cycleDepartments : internal?.assignmentDepartments)?.includes(selected.departmentId) &&
        [EventStatus.DRAFT, EventStatus.PUBLISHED, EventStatus.TRANSFER].includes(selected.status) ? selected : undefined;
    const publishedEvent = !upcoming && !groupView && internal?.canPublish && selected?.$typeName === "contract.schedula.entity.Event" && !selected.cycleId &&
        (selected.status === EventStatus.PUBLISHED || selected.status === EventStatus.TRANSFER) ? selected : undefined;
    const placedDraft = selected?.$typeName === "contract.schedula.entity.Event" && selected.status === EventStatus.DRAFT && !selected.cycleId &&
        internal?.canEdit && internal.workloadDraftIds.includes(selected.id) ? selected : undefined;
    const selectedShare = selected && selected.status !== EventStatus.DRAFT && selected.status !== EventStatus.TRANSFER && publicLink(selected);
    const emptySchedule = <p className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground">
        {makeupsView ? "Предстоящих отработок нет." : upcoming ? (studentPersonal ? "Перенесённых и отменённых занятий нет." : "Перенесённых занятий нет.") : mobileDayView && activeDay ? `${dateLabel(activeDay)} · Занятий нет.` : "По выбранным условиям занятий нет."}
    </p>;
    const viewTabs = (personalTabs || controls?.canOpenChangeQueue || controls?.canSearchSlots || workspaceView) && <div className="flex flex-wrap gap-2"
        role="group" aria-label="Представление расписания">
        {personalTabs ? <>
            <Button size="sm" variant={!workspaceView && personal && !upcoming ? "secondary" : "ghost"}
                aria-pressed={!workspaceView && personal && !upcoming} onClick={() => {
                    if (!personal || upcoming) changeView("mine");
                    else if (workspaceView) changeTab();
                }}>Моё расписание</Button>
            <Button size="sm" variant={!workspaceView && groupView ? "secondary" : "ghost"} aria-pressed={!workspaceView && groupView}
                onClick={() => { if (!groupView) changeView("groups"); else if (workspaceView) changeTab(); }}>Расписание</Button>
            <Button size="sm" variant={!workspaceView && upcoming === "transfers" ? "secondary" : "ghost"} aria-pressed={!workspaceView && upcoming === "transfers"}
                onClick={() => { if (upcoming !== "transfers") changeView("transfers"); else if (workspaceView) changeTab(); }}>Переносы</Button>
            {student && <Button size="sm" variant={!workspaceView && makeupsView ? "secondary" : "ghost"} aria-pressed={!workspaceView && makeupsView}
                onClick={() => { if (!makeupsView) changeView("makeups"); else if (workspaceView) changeTab(); }}>Отработки</Button>}
            {!reader && <Button size="sm" variant={workspaceView || personal || groupView ? "ghost" : "secondary"}
                aria-pressed={!workspaceView && !personal && !groupView}
                onClick={() => { if (personal || groupView) changeView("all"); else if (workspaceView) changeTab(); }}>Общая сетка</Button>}
        </> : <Button size="sm" variant={workspaceView ? "ghost" : "secondary"} aria-pressed={!workspaceView}
            onClick={() => { if (workspaceView) changeTab(); }}>Расписание</Button>}
        {(controls?.canOpenChangeQueue || requestsView) && <Button size="sm" variant={requestsView ? "secondary" : "ghost"}
            aria-pressed={requestsView} onClick={() => { if (!requestsView) changeTab("requests"); }}>Заявки</Button>}
        {(controls?.canSearchSlots || slotsView) && <Button size="sm" variant={slotsView ? "secondary" : "ghost"}
            aria-pressed={slotsView} onClick={() => { if (!slotsView) changeTab("slots"); }}>Подбор слота</Button>}
    </div>;
    if (workspaceView && !planningDesktop) return <div data-schedula className="min-w-0 space-y-5">
        {viewTabs}
        <SchedulaDesktopNotice />
    </div>;
    if (slotsView) return <div data-schedula className="min-w-0 space-y-5">
        <h1 className="text-2xl font-semibold tracking-tight">Подбор свободного слота</h1>
        {viewTabs}
        <CommonControlState isLoading={!state || !!internal?.canSearchSlots && !catalog && !catalogError}
            isError={state?.kind === "error" || !!internal?.canSearchSlots && !catalog && !!catalogError}
            error={<CommonServiceError service="расписания" hint={state?.kind === "error" ? state.error.rawMessage : catalogError?.rawMessage} onRetry={reload} />}
            isEmpty={!!state && !internal?.canSearchSlots}
            empty={<p className="text-sm text-muted-foreground">Подбор слотов недоступен для вашей учётной записи.</p>}>
            {internal?.canSearchSlots && catalog && <SchedulaSlots catalog={catalog} initialDate={filter.day ?? initialDay}
                initialRoomId={filter.roomId} onSubmitted={() => { setDepartmentRequests(false); changeTab("requests"); }} />}
        </CommonControlState>
    </div>;
    if (requestsView) return <div data-schedula className="min-w-0 space-y-5">
        <h1 className="text-2xl font-semibold tracking-tight">Заявки на изменения и слоты</h1>
        {viewTabs}
        <CommonControlState isLoading={!state} isError={state?.kind === "error"}
            error={<CommonServiceError service="расписания" hint={state?.kind === "error" ? state.error.rawMessage : undefined} onRetry={reload} />}
            isEmpty={!!state && !internal?.canOpenChangeQueue}
            empty={<p className="text-sm text-muted-foreground">Заявки недоступны для вашей учётной записи.</p>}>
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
        <Collapsible data-schedula open={filtersOpen} onOpenChange={setFiltersOpen} className="min-w-0 space-y-5">
            {!upcoming && back !== null && <Button asChild size="sm" variant="ghost">
                <Link replace to={{ search: backParams.toString() }}><ChevronLeftIcon />К исходной выборке</Link>
            </Button>}
            <header className="flex flex-wrap items-start justify-between gap-3">
                <div>
                    <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
                        <CalendarDaysIcon className="size-5 shrink-0 text-primary" />
                        {publicView ? "Публичное расписание" : personal ? "Моё расписание" : "Расписание"}
                    </h1>
                </div>
                {!upcoming && <div className="flex flex-wrap gap-2">
                    {!reader && subscriptionGroup && (publicView || shareUrl ?
                        <CalendarSubscription group={subscriptionGroup} title={`Группа ${subscriptionGroup}`} /> :
                        <Button variant="outline" size="sm" disabled><CalendarPlusIcon />Подписаться на календарь</Button>)}
                    {!publicView && !reader && selectedGroups.length <= 1 && (shareUrl ?
                        <CommonShareLink url={shareUrl} label="Публичная ссылка" /> :
                        <Button variant="outline" size="sm" disabled><Link2Icon />Публичная ссылка</Button>)}
                    {!groupView && controls?.canOpenPlanner && <Button size="sm" asChild><Link to={{ pathname: ROUTE.SCHEDULA_PLANNER, search: workloadSearch(search, workloadTerm?.id) }}>Открыть шахматку</Link></Button>}
                </div>}
            </header>

            {viewTabs}

            {groupView && <div className={filterGrid}>
                {audienceFilters}
                {groupOnly ? courseFilter : <CommonFilterMultiSelect label="Аудитории" values={selectedRoomIds} disabled={!groupRoomOptions.size}
                    options={[...groupRoomOptions].sort(([, a], [, b]) => audienceOrder.compare(a, b)).map(([value, label]) => ({ value, label }))}
                    emptyLabel="Выбрать аудитории" allLabel="Снять выбор"
                    onChange={(roomIds) => setFilter((f) => ({ ...f, ...calendarRoomFilter(roomIds) }))} />}
            </div>}

            {mobile && !upcoming && from && to && <MobileCalendarNav from={from} to={to} day={activeDay}
                today={calendarDay} days={days} loaded={!!(internal || external) && !chooseFilters} list={list}
                onDay={(day) => {
                    if (page?.paged) {
                        if (day < from || day > to) selectPage(day);
                        else setFilter((f) => ({ ...f, day, week: page.start }));
                    } else if (day < from || day > to) {
                        if (list) move(day < from ? -7 : 7);
                        else selectRange(day);
                    } else setFilter((f) => ({ ...f, dateFrom: from, dateTo: to, day }));
                }}
                onList={changeLayout} paging={page?.paged ? page : undefined}
                onToday={() => selectRange(calendarDay)} canLeaveRange={oneDay || weekRange} />}
            {!mobile && !upcoming && <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1">
                    <Button size="icon-sm" variant="ghost" aria-label="Предыдущий период"
                        disabled={page?.paged ? !page.previous : !oneDay && !weekRange}
                        onClick={() => page?.paged ? selectPage(page.previous) : move(oneDay ? -1 : -7)}><ChevronLeftIcon /></Button>
                    <strong className="w-64 text-center text-sm tabular-nums">
                        {firstDay && lastDay && firstDay <= lastDay && (firstDay === lastDay ? dateLabel(firstDay) : `${dateLabel(firstDay)} – ${dateLabel(lastDay)}`)}
                    </strong>
                    <Button size="icon-sm" variant="ghost" aria-label="Следующий период"
                        disabled={page?.paged ? !page.next : !oneDay && !weekRange}
                        onClick={() => page?.paged ? selectPage(page.next) : move(oneDay ? 1 : 7)}><ChevronRightIcon /></Button>
                </div>
                <Button size="sm" variant="ghost" disabled={isSunday(calendarDay)} onClick={() => selectRange(calendarDay)}>Сегодня</Button>
                <div className="flex flex-wrap gap-1" role="group" aria-label="Масштаб расписания">
                    <Button size="sm" variant={oneDay ? "secondary" : "ghost"} aria-pressed={oneDay}
                        onClick={() => selectRange(skipSunday(from ?? calendarDay))}>День</Button>
                    <Button size="sm" variant={weekRange ? "secondary" : "ghost"} aria-pressed={weekRange}
                        onClick={() => jumpToWeek(from ?? calendarDay)}>Неделя</Button>
                </div>
                <div className="flex flex-wrap gap-1" role="group" aria-label="Вид расписания">
                    <Button size="sm" variant={showGrid ? "secondary" : "ghost"} aria-pressed={showGrid}
                        onClick={() => !list && !weekRange ? jumpToWeek(from ?? calendarDay) : changeLayout(false)}>Сетка</Button>
                    <Button size="sm" variant={!showGrid ? "secondary" : "ghost"} aria-pressed={!showGrid}
                        onClick={() => changeLayout(true)}>Список</Button>
                </div>
                <CollapsibleTrigger asChild>
                    <Button type="button" variant="outline" size="sm"><SlidersHorizontalIcon />Фильтры</Button>
                </CollapsibleTrigger>
                <div className="flex h-8 w-56 items-center">
                    {week > 0 && (oneDay || weekRange) && <Badge variant="outline">{week}-я учебная неделя · {week % 2 === 0 ? "чётная" : "нечётная"}</Badge>}
                </div>
            </div>}

            {!upcoming && <CollapsibleContent className={cn(filterGrid, "rounded-xl border bg-muted/30 p-3")}>
                {list && <>
                    <SchedulaDateField label="Период: с" compact clearable excludeSunday value={rangeFrom} onChange={(next) => {
                        if (next) selectRange(next, rangeTo && rangeTo >= next ? rangeTo : next);
                        else setFilter((f) => ({ ...f, dateFrom: undefined, dateTo: undefined, day: undefined, week: undefined }));
                    }} />
                    <SchedulaDateField label="Период: по" compact clearable excludeSunday value={rangeTo} min={rangeFrom}
                        onChange={(next) => { if (rangeFrom || next) selectRange(rangeFrom || next, next || rangeFrom); }} />
                </>}
                {list && !!lists?.terms.length && <CommonFilterSelect searchable label="Семестр" value={currentTerm?.id} allLabel="Выбрать семестр"
                    options={selectOptions(lists.terms)} onChange={(id) => {
                        const term = lists.terms.find((item) => item.id === id);
                        if (term) selectRange(term.dateFrom, term.dateTo);
                        else setFilter((f) => ({ ...f, dateFrom: undefined, dateTo: undefined, day: undefined, week: undefined }));
                    }} />}
                {!groupOnly && (!reader || groupView) && courseFilter}
                {!reader && !groupView && <>
                    {publicView ? <CommonFilterSelect searchable label="Группа" value={filter.group} options={groupOptions} allLabel="Все группы"
                        onChange={(group) => setFilter((f) => ({ ...f, group, subgroup: undefined, audiences: undefined }))} /> : audienceFilters}
                    {!publicView && <CommonFilterSelect searchable label="Преподаватель" allLabel="Все" value={filter.instructorId}
                        options={selectOptions(catalog?.instructors, filter.instructorId)}
                        onChange={(instructorId) => setFilter((f) => ({ ...f, instructorId }))} />}
                    <CommonFilterSelect searchable label="Дисциплина" allLabel="Все" value={filter.subjectId}
                        options={selectOptions(lists?.subjects ?? publicOptions?.subjects, filter.subjectId)}
                        onChange={(subjectId) => setFilter((f) => ({ ...f, subjectId }))} />
                    <CommonFilterSelect searchable label="Корпус или база" allLabel="Все" value={filter.siteId}
                        options={selectOptions(sites, filter.siteId)}
                        onChange={(siteId) => setFilter((f) => ({ ...f, siteId }))} />
                    <CommonFilterSelect searchable label="Площадка" allLabel="Все" value={filter.roomId}
                        options={selectOptions(rooms, filter.roomId)}
                        onChange={(roomId) => setFilter((f) => ({ ...f, roomId }))} />
                </>}
                <CommonFilterSelect searchable label="Тип события" allLabel="Все" value={filter.type?.toString()}
                    options={Object.entries(eventTypes).slice(1).map(([value, label]) => ({ value, label }))}
                    onChange={(kind) => setFilter((f) => ({ ...f, type: kind ? Number(kind) : undefined }))} />
                <Button variant="ghost" className="self-end" onClick={() => setFilter({ view: filter.view, layout: filter.layout,
                    ...(!list && { dateFrom: filter.dateFrom, dateTo: filter.dateTo, day: filter.day }),
                    ...calendarAudienceFilter(groupView ? selectedGroups.map((group) => ({ group })) : []),
                })}>Сбросить</Button>
                {loadingAudiences && <p role="status" className="sr-only">Загружаем группы…</p>}
                {audienceError && <p role="alert" className="col-span-full text-sm text-destructive">Не удалось загрузить группы. <Button variant="link" size="sm" onClick={reload}>Повторить</Button></p>}
            </CollapsibleContent>}

            {catalogError && !publicView && <p role="alert" className="text-sm text-destructive">{catalogError.rawMessage}</p>}
            <CommonControlState isLoading={!state} isError={state?.kind === "error"}
                isEmpty={chooseFilters || (!showGrid && !visibleDays.length && !visibleTransfers.length)}
                empty={chooseFilters ? <p className="text-sm text-muted-foreground">{groupOnly ? "Выберите группы или курс для просмотра расписания."
                    : groupOptions.length || groupRoomOptions.size ? "Выберите группы, курс или аудитории для просмотра расписания."
                        : "За выбранный период расписания нет."}</p> : emptySchedule}
                error={<CommonServiceError service="schedula" hint={state?.kind === "error" ? state.error.rawMessage : undefined} onRetry={reload} />}>
                {showGrid && from && to ? <WeekGrid from={from} to={to} today={calendarDay} days={days} desktop={desktop} eventOpen={Boolean(selectedId)}
                    onDay={selectRange} renderEvent={renderEvent} /> :
                    visibleDays.length > 0 && <div className="@container/list max-w-4xl space-y-4">
                        {visibleDays.map(([day, items]) => <section key={day} className="min-w-0 space-y-2">
                            <h2 className="text-sm font-semibold">{dateLabel(day, !!upcoming)}</h2>
                            {day && !makeupsView ? [...calendarEventsByStart(items)].map(([start, events]) =>
                                <CalendarEventGroup key={start ?? "untimed"} date={day} start={start} events={events} desktop={desktop} eventOpen={Boolean(selectedId)}>
                                    {events.map(renderEvent)}
                                </CalendarEventGroup>) : items.map(renderEvent)}
                        </section>)}
                    </div>}
                {!visibleDays.length && <div className={cn(showGrid && "mt-3")}>{emptySchedule}</div>}
                {!mobileDayView && !upcoming && internal?.canViewReports && workloads.size > 0 && weekRange && <details className="mt-4 rounded-lg border p-3">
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
                <DialogContent data-schedula onCloseAutoFocus={(event) => {
                    const trigger = cardTrigger.current;
                    cardTrigger.current = null;
                    if (trigger?.isConnected) {
                        event.preventDefault();
                        trigger.focus({ preventScroll: true });
                    }
                }}>
                    <DialogHeader>
                        <DialogTitle className="pr-8 wrap-anywhere">{selected?.subject?.name || listedEvent?.subject?.name || (loadingDetails ? "Загрузка занятия" : "Занятие недоступно")}</DialogTitle>
                        <DialogDescription>
                            {selectedFields ? dateLabel(selectedFields.date, !!upcoming) : loadingDetails ? "Загружаем занятие." :
                                detail.current?.error ? "Не удалось загрузить занятие." : "Проверьте ссылку или откройте занятие из расписания."}
                        </DialogDescription>
                    </DialogHeader>
                    {detail.current?.error && <CommonServiceError service="schedula" hint={detail.current.error.rawMessage} onRetry={detail.retry} />}
                    {selected && <SchedulaEventDetails key={selected.id + ":" + ("revision" in selected ? selected.revision : "")}
                        event={selected} audienceLink={groupView || upcoming ? undefined : audienceLink} venueLink={groupView || upcoming ? undefined : venueLink}
                        withWorkload={planningDesktop && !makeup && !upcoming && !groupView && !!(internal?.canEdit || internal?.canPublish)} canCancel={planningDesktop && !!publishedEvent}
                        canGoRemote={planningDesktop && !upcoming && !groupView && selected.$typeName === "contract.schedula.entity.Event" &&
                            canGoRemote(selected, !!internal?.canPublish, !!internal?.canEdit)}
                        academicDurations={catalog?.academicDurations} onRefresh={reload}>
                        {planningDesktop && <>
                            {!makeup && publishedEvent && catalog && <Button size="sm" onClick={() => { closeCard(); setEditor({ kind: "move", event: publishedEvent }); }}>Перенести</Button>}
                            {departmentEvent && <Button size="sm" variant="outline" onClick={() => { closeCard(); setEditor({ kind: "departmentRequest", event: departmentEvent }); }}>Запросить перенос от кафедры</Button>}
                            {requestEvent && <Button size="sm" variant="outline" onClick={() => { closeCard(); setEditor({ kind: "request", event: requestEvent }); }}>{makeup ? "Запросить перенос отработки" : "Подать заявку на изменение"}</Button>}
                            {selectedEdit && <Button size="sm" disabled={removing} onClick={() => { closeCard(); setEditor(selectedEdit); }}>
                                {selectedEdit.kind === "event" ? "Открыть черновик" : "Изменения"}
                            </Button>}
                            {placedDraft && <Button size="sm" variant="outline" disabled={removing}
                                    onClick={() => void unplace(placedDraft)}>
                                    {removing ? "Снимаем…" : "Снять с размещения"}
                                </Button>}
                        </>}
                        {!publicView && selectedShare && <CommonShareLink url={selectedShare} label="Публичная ссылка" />}
                    </SchedulaEventDetails>}
                    {!publicView && personal && student && !upcoming && !makeup
                        && selected?.$typeName === "contract.schedula.entity.Event" && selected.status === EventStatus.PUBLISHED
                        && <SchedulaEventFeedback key={`${selected.id}:${selected.revision}`} event={selected} onRefresh={reload} />}
                </DialogContent>
            </Dialog>

            {planningDesktop && <>
                {internal && catalog && editor?.kind === "event" && (internal.canEdit || internal.canPublish) && <SchedulaEditor catalog={catalog}
                    event={editor.event} canEdit={internal.canEdit && (!editor.event.departmentId || editor.event.details?.startMinute === undefined)} canPublish={internal.canPublish}
                    fromWorkload={internal.workloadDraftIds.includes(editor.event.id)}
                    suggestedDate={from} suggestedRoomId={filter.roomId} onClose={close} onSaved={saved} />}
                {internal?.canPublish && catalog && editor?.kind === "move" && <SchedulaMove event={editor.event} catalog={catalog}
                    onClose={close} onSaved={saved} />}
                {(editor?.kind === "request" || editor?.kind === "departmentRequest") && <SchedulaTransferDialog event={editor.event}
                    departmentId={editor.kind === "departmentRequest" ? editor.event.departmentId : undefined} onRefresh={reload} onClose={close} onSubmitted={saved} />}
                {catalog && editor?.kind === "change" && <SchedulaChanges event={editor.event} catalog={catalog}
                    canSubmit={!editor.event.cycleId && !isDepartmentMakeup(editor.event) &&
                        (!!internal?.canReviewChanges || (!!internal?.canRequestChange && eventInstructors(editor.event).some(t => t.id === userId)))}
                    onClose={close} onSaved={reload} />}
            </>}
        </Collapsible>
    );
}
