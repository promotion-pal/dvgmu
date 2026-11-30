import { CalendarSubscription } from "@/shared/components/schedule/calendar-subscription";
import { useRef, useState, type ReactNode } from "react";
import { useLocation, Link, useNavigate } from "react-router-dom";
import { Code, ConnectError } from "@connectrpc/connect";
import { toast } from "sonner";
import { CalendarDaysIcon, ChevronLeftIcon, ChevronRightIcon, SlidersHorizontalIcon } from "lucide-react";
import { UserRole } from "@fesmu/contract/fesmu/enum/v1/user.enum_pb";
import type { Event, PublicEvent } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import { EventStatus, EventType } from "@fesmu/contract/schedula/enum/schedule.enum_pb";
import { useUserProvider } from "@/features/provider/user.provider";
import { CommonFilterSelect } from "@/shared/components/filter";
import { CommonShareLink } from "@/shared/components/share";
import { CommonControlState, CommonServiceError } from "@/shared/components/state";
import { ROUTE } from "@/shared/config/path";
import { useIsMobile } from "@/shared/hooks/use-mobile";
import { cn } from "@/shared/lib/utils";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/shared/ui/collapsible";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { SchedulaDateField } from "./schedula-date-field.ui";
import { SchedulaEventWorkload } from "./schedula-event-workload.ui";
import { SchedulaMove } from "./schedula-move.ui";
import { SchedulaChanges } from "./schedula-changes.ui";
import { SchedulaEditor } from "./schedula-editor.ui";
import { schedulaClient } from "./schedula.api";
import { useSchedula } from "./schedula.fn";
import { addDays, changeTypes, dateLabel, eventFields, eventStatuses, eventTime, eventTypes, periodTypes, publicScheduleParams, scheduleDate, scheduleWeek, timeLabel, today, workloadSearch } from "./schedula.utils";

type EditorState = { kind: "event"; event: Event } | { kind: "change" | "move"; event: Event };
type CalendarEvent = Event | PublicEvent;
type AudienceLink = (group?: string, course?: number, subgroup?: string) => string;
type VenueLink = (event: Event) => string;
const audienceOrder = new Intl.Collator("ru", { numeric: true });

export function Schedula({ publicView = false }: { publicView?: boolean }) {
    const roles = useUserProvider((s) => s.user?.roles);
    const userId = useUserProvider((s) => s.user?.uuid);
    const teacher = roles?.includes(UserRole.TEACHER) ?? false;
    const student = roles?.includes(UserRole.STUDENT) ?? false;
    const admin = roles?.includes(UserRole.ADMIN) ?? false;
    const { search, hash, state: locationState } = useLocation();
    const navigate = useNavigate();
    const mobile = useIsMobile();
    const [filtersOpen, setFiltersOpen] = useState(false);
    const [lastGroup, setLastGroup] = useState<string>();
    const personalTabs = !publicView && (student || teacher);
    const { filter, setFilter, groupView, movesView, personal: requestedPersonal, state, catalog, catalogError, reload, groups, audienceError, loadingAudiences } =
        useSchedula(publicView, personalTabs && !admin, personalTabs, filtersOpen);
    const [editor, setEditor] = useState<EditorState>();
    const [removing, setRemoving] = useState(false);
    const cardTrigger = useRef<HTMLAnchorElement>(null);
    const internal = state?.kind === "private" ? state.result : undefined;
    const external = state?.kind === "public" ? state.result : undefined;
    const managesSchedule = internal?.canEdit || internal?.canPublish || internal?.canSearchSlots ||
        internal?.canReviewChanges || internal?.canViewReports || internal?.canEditCatalog;
    const reader = !publicView && !admin && (student || teacher) && !managesSchedule;
    const personal = !groupView && (reader || requestedPersonal);
    const showSubgroupFilter = !publicView && (!student || teacher || managesSchedule);
    const events = (movesView ? internal?.upcomingMoves : internal?.events ?? external?.events) ?? [];
    const transfers = (movesView ? undefined : internal?.transfers) ?? [];
    const periods = (movesView ? undefined : internal?.periods) ?? [];
    const from = filter.dateFrom ?? filter.dateTo ?? internal?.dateFrom ?? external?.dateFrom;
    const to = filter.dateTo ?? filter.dateFrom ?? internal?.dateTo ?? external?.dateTo;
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
    const groupOptions = [...(groups?.keys() ?? [])].sort(audienceOrder.compare).map((value) => ({ value, label: value }));
    const availableGroups = internal?.groupOptions.slice().sort(audienceOrder.compare).map((value) => ({ value, label: value })) ?? [];
    const subgroups = filter.group ? groups?.get(filter.group) ?? [] : new Set([...(groups?.values() ?? [])].flatMap((items) => [...items]));
    const subgroupOptions = [...subgroups].sort(audienceOrder.compare).map((value) => ({ value, label: value }));

    const workloadTerm = lists?.terms.find((term) => from && term.dateFrom <= from && from <= term.dateTo) ?? lists?.terms.at(-1);

    const close = () => setEditor(undefined);
    const saved = () => { close(); reload(); };
    const calendarDay = today();
    const oneDay = Boolean(from && to && from === to);
    const weekRange = Boolean(from && to && to > from && to <= addDays(from, 6));
    const showGrid = !movesView && weekRange && (filter.layout === "grid" || (!mobile && filter.layout !== "list"));
    const chooseGroup = groupView && !filter.group;
    const changeView = (view: "mine" | "transfers" | "groups" | "all") => {
        if (groupView) setLastGroup(filter.group);
        setFilter((current) => {
            if (view === "transfers") return { ...current, view };
            if (!groupView && view === "all") return { ...current, view };
            if (!groupView && view === "mine") return { ...current, view, group: undefined, subgroup: undefined, course: undefined };
            const { dateFrom, dateTo, layout, type, sources } = current;
            return { view, dateFrom, dateTo, layout, type, sources, group: view === "groups" ? lastGroup : undefined };
        });
    };
    const selectRange = (dateFrom: string, dateTo = dateFrom) => setFilter((f) => ({ ...f, dateFrom, dateTo }));
    const move = (step: number) => {
        if (!from || !to) return;
        const first = scheduleDate(addDays(from, step));
        const last = scheduleDate(addDays(to, step));
        if (first && last) selectRange(first, last);
    };
    const jumpToWeek = (date: string) => {
        const range = scheduleWeek(date);
        if (scheduleDate(range.from) && scheduleDate(range.to)) selectRange(range.from, range.to);
    };

    const publicLink = (event?: CalendarEvent) => {
        if (movesView || !from || !to || reader || state?.kind !== "private" || !state.publicEventIds?.size) return undefined;
        if (event && !state.publicEventIds.has(event.id)) return undefined;
        const url = new URL(ROUTE.PUBLIC.SCHEDULA, window.location.origin);
        const params = publicScheduleParams(search, from, to);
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
        group, course: course ? String(course) : undefined, subgroup: publicView ? undefined : subgroup,
    });
    const venueLink: VenueLink = (event) => {
        const params = new URLSearchParams(scopeLink({
            site: event.room?.site?.id, room: event.room?.id,
            group: undefined, subgroup: undefined, course: undefined, teacher: undefined, subject: undefined, type: undefined, sources: undefined,
        }));
        if (event.details?.date) {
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
        if ((internal?.canReviewChanges || (internal?.canRequestChange && item.details?.instructorId === userId)) && item.status !== EventStatus.DRAFT) {
            return { kind: "change", event: item };
        }
    };

    const renderEvent = (event: CalendarEvent) => <EventCard key={event.id} event={event} hideAudience={personalTabs && student && !teacher}
        to={eventLink(event)} onOpen={(trigger) => { cardTrigger.current = trigger; }} />;
    const workloads = new Map<string, { name: string; hours: number; unknown: number }>();
    for (const item of internal?.events ?? []) {
        const minutes = item.details?.durationMinutes ?? 0;
        const instructor = item.details?.instructorId;
        if (item.status === EventStatus.PUBLISHED && instructor && item.instructorName && minutes > 0) {
            const hours = internal?.workloadHours[item.id] ?? ((catalog?.academicDurations.indexOf(minutes) ?? -1) + 1);
            const total = workloads.get(instructor) ?? { name: item.instructorName, hours: 0, unknown: 0 };
            total.hours += hours;
            if (!hours) total.unknown++;
            workloads.set(instructor, total);
        }
    }
    const days = new Map<string, CalendarEvent[]>();
    for (const item of events) {
        const { date } = eventFields(item);
        const bucket = days.get(date) ?? [];
        bucket.push(item);
        days.set(date, bucket);
    }
    const selectedFields = selected && eventFields(selected);
    const selectedEdit = selected?.$typeName === "contract.schedula.entity.Event" ? editEvent(selected) : undefined;
    const publishedEvent = !movesView && !groupView && internal?.canPublish && selected?.$typeName === "contract.schedula.entity.Event" &&
        (selected.status === EventStatus.PUBLISHED || selected.status === EventStatus.TRANSFER) ? selected : undefined;
    const placedDraft = selected?.$typeName === "contract.schedula.entity.Event" && selected.status === EventStatus.DRAFT &&
        internal?.canEdit && internal.workloadDraftIds.includes(selected.id) ? selected : undefined;
    const selectedShare = selected && selected.status !== EventStatus.DRAFT && selected.status !== EventStatus.TRANSFER && publicLink(selected);
    const emptySchedule = <p className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground">
        {movesView ? "Перенесённых занятий нет." : "По выбранным условиям занятий нет."}
    </p>;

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
                    {!reader && filter.group && (publicView || shareUrl) && <CalendarSubscription group={filter.group} title={`Группа ${filter.group}`} />}
                    {!publicView && shareUrl && <CommonShareLink url={shareUrl} label="Публичная ссылка" />}
                    {!groupView && internal?.canEdit && catalog && <Button size="sm" asChild><Link to={{ pathname: ROUTE.SCHEDULA_PLANNER, search: workloadSearch(search, workloadTerm?.id) }}>Открыть шахматку</Link></Button>}
                </div>}
            </header>

            {personalTabs && <div className="flex flex-wrap gap-2" role="group" aria-label="Представление расписания">
                <Button size="sm" variant={personal && !movesView ? "secondary" : "ghost"} aria-pressed={personal && !movesView}
                    onClick={() => { if (!personal || movesView) changeView("mine"); }}>Моё расписание</Button>
                <Button size="sm" variant={groupView ? "secondary" : "ghost"} aria-pressed={groupView}
                    onClick={() => { if (!groupView) changeView("groups"); }}>Расписание по группам</Button>
                <Button size="sm" variant={movesView ? "secondary" : "ghost"} aria-pressed={movesView}
                    onClick={() => { if (!movesView) changeView("transfers"); }}>Переносы</Button>
                {!reader && <Button size="sm" variant={personal || groupView ? "ghost" : "secondary"} aria-pressed={!personal && !groupView}
                    onClick={() => { if (personal || groupView) changeView("all"); }}>Общая сетка</Button>}
            </div>}

            {groupView && <CommonFilterSelect searchable label="Группа" value={filter.group} disabled={!availableGroups.length}
                options={availableGroups}
                onChange={(group) => setFilter((f) => ({ ...f, group, subgroup: undefined, course: undefined }))} />}

            {!movesView && <div className="flex flex-wrap items-center gap-2">
                {(oneDay || weekRange) && <Button size="icon-sm" variant="ghost" aria-label="Предыдущий период"
                    onClick={() => move(oneDay ? -1 : -7)}><ChevronLeftIcon /></Button>}
                {from && to && <strong className="text-sm">{oneDay ? dateLabel(from) : `${dateLabel(from)} – ${dateLabel(to)}`}</strong>}
                {(oneDay || weekRange) && <Button size="icon-sm" variant="ghost" aria-label="Следующий период"
                    onClick={() => move(oneDay ? 1 : 7)}><ChevronRightIcon /></Button>}
                <Button size="sm" variant="ghost" onClick={() => selectRange(calendarDay)}>Сегодня</Button>
                <div className="flex flex-wrap gap-1" role="group" aria-label="Масштаб расписания">
                    <Button size="sm" variant={oneDay ? "secondary" : "ghost"} aria-pressed={oneDay}
                        onClick={() => selectRange(from ?? calendarDay)}>День</Button>
                    <Button size="sm" variant={weekRange ? "secondary" : "ghost"} aria-pressed={weekRange}
                        onClick={() => jumpToWeek(from ?? calendarDay)}>Неделя</Button>
                </div>
                {week > 0 && (oneDay || weekRange) && <Badge variant="outline">{week}-я учебная неделя · {week % 2 === 0 ? "чётная" : "нечётная"}</Badge>}
                {weekRange && <div className="flex flex-wrap gap-1" role="group" aria-label="Вид недели">
                    <Button size="sm" variant={showGrid ? "secondary" : "ghost"} aria-pressed={showGrid}
                        onClick={() => setFilter((f) => ({ ...f, layout: "grid" }))}>Сетка</Button>
                    <Button size="sm" variant={showGrid ? "ghost" : "secondary"} aria-pressed={!showGrid}
                        onClick={() => setFilter((f) => ({ ...f, layout: "list" }))}>Список</Button>
                </div>}
                <CollapsibleTrigger asChild>
                    <Button type="button" variant="outline" size="sm"><SlidersHorizontalIcon />Фильтры</Button>
                </CollapsibleTrigger>
            </div>}

            {!movesView && <CollapsibleContent className="flex flex-wrap items-end gap-3 rounded-xl border bg-muted/30 p-3">
                <fieldset className="min-w-0">
                    <legend className="mb-1 text-xs font-medium text-muted-foreground">Период</legend>
                    <div className="flex flex-wrap items-center gap-1.5">
                        <SchedulaDateField label="Период: с" hideLabel clearable value={from} onChange={(next) => {
                            if (next) selectRange(next, to && to >= next ? to : next);
                            else setFilter((f) => ({ ...f, dateFrom: undefined, dateTo: undefined }));
                        }} />
                        <span aria-hidden="true" className="text-muted-foreground">–</span>
                        <SchedulaDateField label="Период: по" hideLabel clearable value={to} min={from}
                            onChange={(next) => { if (from || next) selectRange(from || next, next || from); }} />
                    </div>
                </fieldset>
                {!!lists?.terms.length && <CommonFilterSelect searchable label="Семестр" value={currentTerm?.id} allLabel="Выбрать семестр"
                    options={selectOptions(lists.terms)} onChange={(id) => {
                        const term = lists.terms.find((item) => item.id === id);
                        if (term) selectRange(term.dateFrom, term.dateTo);
                        else setFilter((f) => ({ ...f, dateFrom: undefined, dateTo: undefined }));
                    }} />}
                {!reader && !groupView && <>
                    <CommonFilterSelect searchable label="Группа" value={filter.group} options={groupOptions} allLabel="Все группы"
                        onChange={(group) => setFilter((f) => ({ ...f, group, subgroup: group === f.group ? f.subgroup : undefined }))} />
                    {showSubgroupFilter && <CommonFilterSelect searchable label="Подгруппа" value={filter.subgroup} options={subgroupOptions} allLabel="Все подгруппы"
                        onChange={(subgroup) => setFilter((f) => ({ ...f, subgroup }))} />}
                    <CommonFilterSelect searchable label="Курс" value={filter.course?.toString()} allLabel="Все"
                        onChange={(course) => setFilter((f) => ({ ...f, course: course ? Number(course) : undefined }))}
                        options={Array.from({ length: 6 }, (_, i) => ({ value: String(i + 1), label: `${i + 1}-й курс` }))} />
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
                            id, name: [name, siteNames.get(siteId)].filter(Boolean).join(" · "),
                        })), filter.roomId)}
                        onChange={(roomId) => setFilter((f) => ({ ...f, roomId }))} />
                </>}
                <CommonFilterSelect searchable label="Тип события" allLabel="Все" value={filter.type?.toString()}
                    options={Object.entries(eventTypes).slice(1).map(([value, label]) => ({ value, label }))}
                    onChange={(kind) => setFilter((f) => ({ ...f, type: kind ? Number(kind) : undefined }))} />
                {!publicView && <CommonFilterSelect searchable label="Источники" allLabel="Учёба и тестирование"
                    value={filter.sources?.includes(EventType.COMPUTER_CLASS_TEST) ? "testing" : filter.sources?.length ? "study" : undefined}
                    options={[{ value: "study", label: "Учебное расписание" }, { value: "testing", label: "Компьютерные классы" }]}
                    onChange={(source) => setFilter((f) => ({
                        ...f,
                        sources: source === "testing" ? [EventType.COMPUTER_CLASS_TEST]
                            : source === "study" ? Object.keys(eventTypes).map(Number).filter((type) => type > 0 && type !== EventType.COMPUTER_CLASS_TEST) : undefined,
                    }))} />}
                <Button variant="ghost" className="self-end" onClick={() => setFilter({ view: filter.view, layout: filter.layout, group: groupView ? filter.group : undefined })}>Сбросить</Button>
                {loadingAudiences && <p role="status" className="basis-full text-sm text-muted-foreground">Загружаем группы…</p>}
                {audienceError && <p role="alert" className="basis-full text-sm text-destructive">Не удалось загрузить группы. <Button variant="link" size="sm" onClick={reload}>Повторить</Button></p>}
            </CollapsibleContent>}

            {catalogError && !publicView && <p role="alert" className="text-sm text-destructive">{catalogError.rawMessage}</p>}
            <CommonControlState isLoading={!state} isError={state?.kind === "error"}
                isEmpty={chooseGroup || (!showGrid && !events.length && !transfers.length && !periods.length)}
                empty={chooseGroup ? <p className="text-sm text-muted-foreground">{availableGroups.length
                    ? "Выберите группу для просмотра расписания." : "За выбранный период нет расписания по группам."}</p> : emptySchedule}
                error={<CommonServiceError service="schedula" hint={state?.kind === "error" ? state.error.rawMessage : undefined} onRetry={reload} />}>
                {periods.length > 0 && <section className="mb-4 flex flex-wrap gap-2" aria-label="Учебные периоды">
                    {periods.map((period) => {
                        const audience = period.audience;
                        const label = [audience?.group, audience?.subgroup].filter(Boolean).join(" ") || (audience?.course ? `${audience.course}-й курс` : "");
                        return <Badge key={JSON.stringify([period.id, period.dateFrom])} variant="secondary" className="whitespace-normal">
                            {[label, periodTypes[period.type], `${dateLabel(period.dateFrom)} – ${dateLabel(period.dateTo)}`].filter(Boolean).join(" · ")}
                        </Badge>;
                    })}
                </section>}
                {showGrid && from && to ? <WeekGrid from={from} to={to} today={calendarDay} days={days} onDay={selectRange} renderEvent={renderEvent} /> :
                    events.length > 0 && <div className="max-w-4xl space-y-4">
                        {[...days].sort(([a], [b]) => a.localeCompare(b)).map(([day, items]) => <section key={day} className="min-w-0 space-y-2">
                            <h2 className="text-sm font-semibold">{dateLabel(day, movesView)}</h2>
                            {items.map(renderEvent)}
                        </section>)}
                    </div>}
                {!events.length && <div className={cn(showGrid && "mt-3")}>{emptySchedule}</div>}
                {!movesView && internal?.canViewReports && workloads.size > 0 && weekRange && <details className="mt-4 rounded-lg border p-3">
                    <summary className="cursor-pointer text-sm font-medium">Нагрузка преподавателей за выбранный период</summary>
                    <ul className="mt-2 space-y-1 text-sm text-muted-foreground">
                        {[...workloads].map(([id, { name, hours, unknown }]) => <li key={id}>{name} · {hours} ак. ч.
                            {unknown > 0 && ` · Занятий без нормы: ${unknown}`}</li>)}
                    </ul>
                </details>}
                {transfers.length > 0 && <section className="mt-6 space-y-2">
                    <h2 className="font-semibold">Перенос</h2>
                    <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">{transfers.map(renderEvent)}</div>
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
                    {selected && <EventCard event={selected} audienceLink={groupView || movesView ? undefined : audienceLink} venueLink={groupView || movesView ? undefined : venueLink} />}
                    {!movesView && !groupView && selected?.$typeName === "contract.schedula.entity.Event" && (internal?.canEdit || internal?.canPublish) &&
                        <SchedulaEventWorkload key={selected.id + ":" + selected.revision} event={selected} catalog={catalog} canPublish={internal.canPublish}
                            onRefresh={reload} />}
                    {(publishedEvent || selectedEdit || (!publicView && selectedShare)) && <div className="flex flex-wrap gap-2">
                        {publishedEvent && catalog && <Button size="sm" onClick={() => { closeCard(); setEditor({ kind: "move", event: publishedEvent }); }}>Перенести</Button>}
                        {selectedEdit && <Button size="sm" disabled={removing} onClick={() => { closeCard(); setEditor(selectedEdit); }}>
                            {selectedEdit.kind === "event" ? "Открыть черновик" : "Изменения"}
                        </Button>}
                        {placedDraft && <Button size="sm" variant="outline" disabled={removing}
                                onClick={() => void unplace(placedDraft)}>
                                {removing ? "Снимаем…" : "Снять с размещения"}
                            </Button>}
                        {!publicView && selectedShare && <CommonShareLink url={selectedShare} label="Публичная ссылка" />}
                    </div>}
                </DialogContent>
            </Dialog>

            {internal && catalog && editor?.kind === "event" && (internal.canEdit || internal.canPublish) && <SchedulaEditor catalog={catalog}
                event={editor.event} canEdit={internal.canEdit} canPublish={internal.canPublish}
                fromWorkload={internal.workloadDraftIds.includes(editor.event.id)}
                suggestedDate={from} suggestedRoomId={filter.roomId} onClose={close} onSaved={saved} />}
            {internal?.canPublish && catalog && editor?.kind === "move" && <SchedulaMove event={editor.event} catalog={catalog}
                onClose={close} onSaved={saved} />}
            {catalog && editor?.kind === "change" && <SchedulaChanges event={editor.event} catalog={catalog} canDecide={internal?.canReviewChanges ?? false}
                canSubmit={!!internal?.canReviewChanges || (!!internal?.canRequestChange && editor.event.details?.instructorId === userId)}
                onClose={close} onSaved={reload} />}
        </Collapsible>
    );
}

function WeekGrid({ from, to, today, days, onDay, renderEvent }: {
    from: string; to: string; today: string; days: Map<string, CalendarEvent[]>;
    onDay: (date: string) => void; renderEvent: (event: CalendarEvent) => ReactNode;
}) {
    const dayStart = 8 * 60 + 30;
    type Slot = number | "early" | "untimed";
    const columns: { date: string; slots: Map<Slot, CalendarEvent[]> }[] = [];
    const startTimes = new Set<Slot>([dayStart]);
    for (let date = from; date <= to; date = addDays(date, 1)) {
        const slots = new Map<Slot, CalendarEvent[]>();
        for (const event of days.get(date) ?? []) {
            const { start } = eventFields(event);
            const slot = start === undefined ? "untimed" : start < dayStart ? "early" : start;
            startTimes.add(slot);
            const events = slots.get(slot) ?? [];
            events.push(event);
            slots.set(slot, events);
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
                            <div className="space-y-1">{slots.get(start)?.map(renderEvent)}</div>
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

function EventCard({ event, audienceLink, venueLink, to, onOpen, hideAudience }: {
    event: CalendarEvent;
    audienceLink?: AudienceLink;
    venueLink?: VenueLink;
    to?: { search: string; hash: string };
    onOpen?: (trigger: HTMLAnchorElement) => void;
    hideAudience?: boolean;
}) {
    const { date, start, duration, kind, groups, location, point, instructor } = eventFields(event);
    const item = event.$typeName === "contract.schedula.entity.Event" ? event : undefined;
    const status = eventStatuses[event.status];
    const variant = event.status === EventStatus.CANCELLED ? "destructive" : "secondary";
    const courses = [...new Set(groups.flatMap(({ course }) => course ? [course] : []))];
    if (to) {
        const audience = hideAudience ? "" : [
            ...courses.map((course) => `${course}-й курс`),
            ...groups.map(({ group, subgroup }) => subgroup ? `${group} (${subgroup})` : group),
        ].join(" · ");
        const place = item ? [item.room?.name, item.room?.site?.name].filter(Boolean).join(" · ") : location;
        const person = item?.instructorName || item?.details?.department;
        return <Link to={to} state={{ scheduleCardOpened: true }} preventScrollReset
            onClick={(click) => onOpen?.(click.currentTarget)}
            className="block min-w-0 space-y-0.5 rounded-lg border bg-card px-2 py-1.5 text-xs leading-snug wrap-anywhere hover:border-primary/50 hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring">
            <div className="flex flex-wrap items-baseline gap-x-1.5 text-muted-foreground">
                <span className="font-mono font-semibold text-foreground">{eventTime(start, duration)}</span>
                {event.subject?.name && <span>{eventTypes[kind]}</span>}
                {status && <span className={cn("font-medium", event.status === EventStatus.CANCELLED && "text-destructive")}>{status}</span>}
            </div>
            <h3 className="line-clamp-2 font-semibold">{event.subject?.name || eventTypes[kind]}</h3>
            {audience && <p className="line-clamp-2 text-muted-foreground">{audience}</p>}
            {(person || place) && <p className="line-clamp-2 text-muted-foreground">{[person, place].filter(Boolean).join(" · ")}</p>}
            {event.status === EventStatus.TRANSFER && date && <p className="text-muted-foreground">{dateLabel(date)}</p>}
            {event.change !== 0 && event.status !== EventStatus.CANCELLED && <p className="text-primary">{changeTypes[event.change]}</p>}
        </Link>;
    }
    const linkStyle = "underline-offset-4 hover:underline focus-visible:underline";
    return <div className="min-w-0 text-sm">
        <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs font-semibold">{eventTime(start, duration)}</span>
            <Badge variant="outline" className="whitespace-normal">{eventTypes[kind]}</Badge>
            {status && <Badge variant={variant}>{status}</Badge>}
        </div>
        {groups.length > 0 && <div className="mt-1 flex flex-wrap gap-x-2 text-xs text-muted-foreground">
            {groups.map(({ group, subgroup, course }) => {
                const label = item && !subgroup ? `Группа ${group} целиком` : group;
                return <span key={`${group}/${subgroup}`} className="inline-flex flex-wrap items-center gap-x-1">
                    {audienceLink ? <Link to={audienceLink(group, course)} replace preventScrollReset className={linkStyle}>{label}</Link> : label}
                    {subgroup && (audienceLink ? <Link to={audienceLink(group, course, subgroup)} replace preventScrollReset className={linkStyle}>
                        Подгруппа {subgroup}
                    </Link> : <span>Подгруппа {subgroup}</span>)}
                </span>;
            })}
            {courses.map((course) => audienceLink ?
                <Link key={course} to={audienceLink(undefined, course)} replace preventScrollReset className={linkStyle}>{course}-й курс</Link> :
                <span key={course}>{course}-й курс</span>)}
        </div>}
        {instructor && <p className="mt-2 break-words text-xs">{instructor}</p>}
        {location && <p className="mt-1 break-words text-xs">
            {item?.room?.id && venueLink ? <Link to={venueLink(item)} replace preventScrollReset className={linkStyle}
                title="Открыть расписание площадки на эту дату">{location}</Link> : location}
        </p>}
        {point && <p className="mt-1 break-words text-xs text-muted-foreground">Точка сбора · {point}</p>}
        {event.change !== 0 && event.status !== EventStatus.CANCELLED && <p className="mt-1 text-xs text-primary">{changeTypes[event.change]}</p>}
    </div>;
}
