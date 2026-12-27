import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useLocation } from "react-router-dom";
import type { MessageInitShape } from "@bufbuild/protobuf";
import { ConnectError } from "@connectrpc/connect";
import type { ChangeType, EventType } from "@fesmu/contract/schedula/enum/schedule.enum_pb";
import type { Event, Room, ScheduleFilterSchema } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import type { ChangeOptionsFetchResponse, CatalogFetchResponse, PublicScheduleFetchResponse, ScheduleFetchResponse, WorkloadItem } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { useCan } from "@/features/access";
import { urlCodec, useUrlState, type UrlStateSchema } from "@/features/lib/url-state";
import { PermissionAction, PermissionSection } from "@/shared/config/permissions";
import { schedulaClient } from "./schedula.api";
import { addDays, calendarAudiencesCodec, calendarRequestStart, calendarRoomIdsCodec, calendarViews, calendarWeekDates, calendarWeekPage, mobileCalendarRange, scheduleDate, scheduleWeek, shouldFetchCalendarWeek, type CalendarAudience, type CalendarView } from "./schedula.utils";
import { workloadWithRemainingFirst } from "./schedula-lecture.utils";

const desktopQuery = "(min-width: 64rem)";
const planningQuery = `${desktopQuery} and (hover: hover) and (pointer: fine)`;
const mobileQuery = "(max-width: 767px)";

function subscribeToWidth(mediaQuery: string, onChange: () => void) {
    const query = window.matchMedia(mediaQuery);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
}

const subscribeToDesktop = subscribeToWidth.bind(undefined, desktopQuery);
const subscribeToPlanning = subscribeToWidth.bind(undefined, planningQuery);
const subscribeToMobile = subscribeToWidth.bind(undefined, mobileQuery);

export function useSchedulaDesktop() {
    return useSyncExternalStore(subscribeToDesktop, () => window.matchMedia(desktopQuery).matches, () => false);
}

export function usePlanningDesktop() {
    return useSyncExternalStore(subscribeToPlanning, () => window.matchMedia(planningQuery).matches, () => false);
}

export function useSchedulaMobile() {
    return useSyncExternalStore(subscribeToMobile, () => window.matchMedia(mobileQuery).matches, () => false);
}

export function useScheduleNotificationKey() {
    const { state, key } = useLocation();
    const [lastKey, setLastKey] = useState<string>();
    if (state?.scheduleNotification && key !== lastKey) setLastKey(key);
    return lastKey;
}

export function useCanOpenPlanner() {
    const canEdit = useCan(PermissionSection.SCHEDULE_DRAFTS);
    const canAssign = useCan(PermissionSection.SCHEDULE_ASSIGNMENTS);
    return canEdit || canAssign;
}

export function useCanViewGeneralCalendar() {
    const canEdit = useCan(PermissionSection.SCHEDULE_DRAFTS);
    const canPublish = useCan(PermissionSection.SCHEDULE_PUBLICATION);
    const canViewReports = useCan(PermissionSection.SCHEDULE_REPORTS, PermissionAction.FETCH);
    return canEdit || canPublish || canViewReports;
}

interface FilterState {
    day?: string;
    dateFrom?: string;
    dateTo?: string;
    week?: string;
    group?: string;
    subgroup?: string;
    audiences?: CalendarAudience[];
    course?: number;
    instructorId?: string;
    subjectId?: string;
    siteId?: string;
    roomId?: string;
    roomIds?: string[];
    type?: number;
    view?: CalendarView;
    tab?: "requests" | "department-requests" | "slots";
    layout?: "grid" | "list";
}

const dateCodec = { ...urlCodec.isoDate, parse: (value: string | null) => scheduleDate(value ?? undefined) };

const filterSchema: UrlStateSchema<FilterState> = {
    day: { key: "day", codec: dateCodec },
    dateFrom: { key: "from", codec: dateCodec },
    dateTo: { key: "to", codec: dateCodec },
    week: { key: "week", codec: dateCodec },
    group: { key: "group", codec: urlCodec.text },
    subgroup: { key: "subgroup", codec: urlCodec.text },
    audiences: { key: "audiences", codec: calendarAudiencesCodec },
    course: { key: "course", codec: urlCodec.integer },
    instructorId: { key: "teacher", codec: urlCodec.text },
    subjectId: { key: "subject", codec: urlCodec.text },
    siteId: { key: "site", codec: urlCodec.text },
    roomId: { key: "room", codec: urlCodec.text },
    roomIds: { key: "rooms", codec: calendarRoomIdsCodec },
    type: { key: "type", codec: urlCodec.integer },
    view: { key: "view", codec: urlCodec.oneOf(calendarViews) },
    tab: { key: "tab", codec: urlCodec.oneOf(["requests", "department-requests", "slots"]) },
    layout: { key: "layout", codec: urlCodec.oneOf(["grid", "list"]) },
};

const defaultFilter: FilterState = {};

function calendarControls(result: ScheduleFetchResponse) {
    return {
        canManage: result.canEdit || result.canPublish || result.canEditCatalog || result.canReviewChanges ||
            result.canSearchSlots || result.canViewReports,
        canOpenPlanner: result.canEdit || !!result.assignmentDepartments.length,
        canOpenChangeQueue: result.canOpenChangeQueue,
        canSearchSlots: result.canSearchSlots,
    };
}

type ScheduleError = { kind: "error"; error: ConnectError };
type PrivateCalendar = { kind: "private"; result: ScheduleFetchResponse; publicEventIds?: Set<string> };
type CalendarPage = PrivateCalendar | ScheduleError;
type CalendarQuery = {
    filter: Exclude<MessageInitShape<typeof ScheduleFilterSchema>, { $typeName: string }>;
    personal: boolean;
    byGroup: boolean;
    includeDrafts: boolean;
    includeGroupOptions: boolean;
};
type AudienceState = { key: string; groups?: Map<string, Set<string>>; rooms?: Room[]; error?: ConnectError };
type PageCache = {
    controller: AbortController;
    pages: Map<string, CalendarPage>;
    pending: Set<string>;
    prefetched: boolean;
    visibleWeek?: string;
};

function useCalendarPages(query: CalendarQuery, version: number, userId?: string, week?: string) {
    const cache = useRef<PageCache>(null);
    const [snapshot, setSnapshot] = useState<{ query: CalendarQuery; version: number; userId?: string; pages: Map<string, CalendarPage> }>();
    const [capabilities, setCapabilities] = useState<{ userId?: string; controls: ReturnType<typeof calendarControls> }>();
    useEffect(() => {
        const controller = new AbortController();
        cache.current = { controller, pages: new Map(), pending: new Set(), prefetched: false };
        return () => controller.abort();
    }, [query, userId, version]);
    useEffect(() => {
        const entry = cache.current;
        if (!entry) return;
        entry.visibleWeek = week;
        if (!week) return;
        const { pages, pending, controller } = entry;
        const options = { signal: controller.signal };
        const save = (start: string, page: CalendarPage) => {
            pages.set(start, page);
            if (pages.size > 9) {
                const oldest = [...pages.keys()].find((key) => key !== entry.visibleWeek);
                if (oldest) pages.delete(oldest);
            }
            setSnapshot({ query, userId, version, pages: new Map(pages) });
        };
        const load = async (start: string) => {
            if (!shouldFetchCalendarWeek(start, entry)) return;
            pending.add(start);
            const filter = { ...query.filter, ...calendarWeekDates(start) };
            try {
                const result = await schedulaClient.scheduleFetch({
                    ...query, filter, compactCalendar: true, transfersInRange: true,
                }, options);
                if (controller.signal.aborted) return;
                const loaded: PrivateCalendar = { kind: "private", result,
                    publicEventIds: result.archiveLinks && new Set(result.archiveLinks.eventIds) };
                save(start, loaded);
                if (start === entry.visibleWeek) setCapabilities({ userId, controls: calendarControls(result) });
                if (!entry.prefetched && result.dateFrom) {
                    entry.prefetched = true;
                    for (const days of [-7, 7]) {
                        const neighbor = scheduleDate(addDays(scheduleWeek(start).from, days));
                        if (neighbor) void load(neighbor);
                    }
                }
            } catch (cause) {
                if (!controller.signal.aborted && start === entry.visibleWeek) save(start, { kind: "error", error: ConnectError.from(cause) });
            } finally {
                pending.delete(start);
            }
        };
        void load(week);
    }, [query, userId, version, week]);
    const saved = week && snapshot?.query === query && snapshot.userId === userId ? snapshot.pages.get(week) : undefined;
    return {
        page: saved?.kind === "private" || snapshot?.version === version ? saved : undefined,
        controls: capabilities?.userId === userId ? capabilities?.controls : undefined,
    };
}

export function useSchedula(publicView: boolean, defaultPersonal: boolean, personalRole: "student" | "teacher" | undefined, groupOnly: boolean, filtersOpen: boolean, today: string, mobile: boolean, userId?: string) {
    const [filter, setFilter] = useUrlState(filterSchema, defaultFilter);
    const [version, setVersion] = useState(0);
    const [direct, setDirect] = useState<{ key: object; version: number; value: PrivateCalendar | ScheduleError |
        { kind: "public"; result: PublicScheduleFetchResponse } }>();
    const [catalog, setCatalog] = useState<CatalogFetchResponse>();
    const [catalogError, setCatalogError] = useState<ConnectError>();
    const [audiences, setAudiences] = useState<AudienceState>();
    const [publicFilters, setPublicFilters] = useState<{ key: string; options?: PublicScheduleFetchResponse; groups?: Map<string, Set<string>>; error?: ConnectError }>();
    const groupView = groupOnly || !!personalRole && filter.view === "groups";
    const upcoming = personalRole && (filter.view === "transfers" || personalRole === "student" && filter.view === "makeups")
        ? filter.view : undefined;
    const requestsView = !publicView && (filter.tab === "requests" || filter.tab === "department-requests");
    const workspaceView = !publicView && !!filter.tab;
    const personal = !publicView && !groupView && (!!upcoming || (!filter.group && !filter.audiences && !filter.course &&
        (filter.view === "mine" || (filter.view !== "all" && defaultPersonal))));
    const range = mobile && !upcoming ? mobileCalendarRange(today, filter.dateFrom, filter.dateTo, filter.layout === "list") :
        { dateFrom: filter.dateFrom ?? filter.dateTo, dateTo: filter.dateTo };
    const pagedCalendar = !publicView && !upcoming && !workspaceView;
    const page = pagedCalendar ? calendarWeekPage(today, range.dateFrom, range.dateTo, filter.week ?? filter.day) : undefined;
    const { dateFrom, dateTo } = page ?? range;
    const audienceKey = JSON.stringify([dateFrom, dateTo, publicView, groupView, userId, version]);
    const { group, subgroup, course, type } = filter;
    const { instructorId, subjectId, siteId, roomId } = groupOnly ? defaultFilter : filter;
    const audienceParam = filter.audiences && calendarAudiencesCodec.format(filter.audiences);
    const roomParam = groupView && !groupOnly && filter.roomIds ? calendarRoomIdsCodec.format(filter.roomIds) : undefined;
    const query = useMemo<CalendarQuery>(() => ({
        filter: {
            group: !publicView && audienceParam ? undefined : group,
            subgroup: !publicView && !audienceParam && group ? subgroup : undefined,
            audiences: publicView ? undefined : calendarAudiencesCodec.parse(audienceParam ?? null),
            course, instructorId: publicView ? undefined : instructorId, subjectId, siteId, roomId: roomParam ? undefined : roomId,
            roomIds: calendarRoomIdsCodec.parse(roomParam ?? null), type: type as EventType | undefined,
        },
        personal, byGroup: groupView, includeDrafts: !personal && !groupView, includeGroupOptions: pagedCalendar && !groupView,
    }), [publicView, audienceParam, group, subgroup, course, instructorId, subjectId, siteId, roomId, roomParam, type, personal, groupView, pagedCalendar]);
    const { page: loadedPage, controls: previousControls } = useCalendarPages(query, version, userId, page && calendarRequestStart(page));
    const directKey = useMemo(() => ({ filter: { ...query.filter, dateFrom, dateTo }, publicView, upcoming, workspaceView, userId }),
        [dateFrom, dateTo, upcoming, publicView, query, workspaceView, userId]);

    useEffect(() => {
        if (pagedCalendar) return;
        const controller = new AbortController();
        const load = async () => {
            try {
                const options = { signal: controller.signal };
                const value = directKey.publicView ?
                    { kind: "public" as const, result: await schedulaClient.publicScheduleFetch({ filter: directKey.filter, omitFilterOptions: true }, options) } :
                    { kind: "private" as const, result: await schedulaClient.scheduleFetch({
                        capabilitiesOnly: directKey.workspaceView,
                        upcomingMoves: directKey.upcoming === "transfers",
                        upcomingMakeups: directKey.upcoming === "makeups",
                    }, options) };
                if (!controller.signal.aborted) setDirect({ key: directKey, version, value });
            } catch (cause) {
                if (!controller.signal.aborted) setDirect({ key: directKey, version, value: { kind: "error", error: ConnectError.from(cause) } });
            }
        };
        void load();
        return () => controller.abort();
    }, [directKey, pagedCalendar, version]);

    const state = useMemo(() => {
        if (!pagedCalendar) return direct?.key === directKey && (direct.version === version || direct.value.kind !== "error") ? direct.value : undefined;
        if (loadedPage?.kind !== "private" || !dateFrom || !dateTo) return loadedPage;
        const inRange = (event: Event) => !event.details?.date || dateFrom <= event.details.date && event.details.date <= dateTo;
        const result = loadedPage.result;
        return { ...loadedPage, result: { ...result, events: result.events.filter(inRange), transfers: result.transfers.filter(inRange),
            periods: result.periods.filter((period) => period.dateFrom <= dateTo && period.dateTo >= dateFrom) } };
    }, [dateFrom, dateTo, direct, directKey, loadedPage, pagedCalendar, version]);
    const controls = state?.kind === "private" ? calendarControls(state.result) : pagedCalendar ? previousControls : undefined;
    const managesSchedule = !!controls?.canManage;
    const loadCatalog = managesSchedule && (workspaceView ? !requestsView && state?.kind === "private" && state.result.canSearchSlots : !upcoming);
    useEffect(() => {
        if (!loadCatalog) return;
        const controller = new AbortController();
        schedulaClient.catalogFetch({ summaryOnly: true }, { signal: controller.signal }).then(
            (result) => {
                if (controller.signal.aborted) return;
                setCatalog(result);
                setCatalogError(undefined);
            },
            (cause: unknown) => {
                if (!controller.signal.aborted) setCatalogError(ConnectError.from(cause));
            },
        );
        return () => controller.abort();
    }, [loadCatalog, version]);

    const currentPublicFilters = publicView && publicFilters?.key === audienceKey ? publicFilters : undefined;
    useEffect(() => {
        if (!publicView || !filtersOpen || currentPublicFilters) return;
        const controller = new AbortController();
        schedulaClient.publicScheduleFetch({ filter: { dateFrom, dateTo }, filterOptionsOnly: true }, { signal: controller.signal }).then(
            (options) => {
                if (controller.signal.aborted) return;
                const groups = options.groupOptions?.groups ?? options.events.flatMap(({ groups }) => groups);
                setPublicFilters({ key: audienceKey, options, groups: new Map(groups.map((group) => [group, new Set<string>()])) });
            },
            (cause: unknown) => {
                if (!controller.signal.aborted) setPublicFilters({ key: audienceKey, error: ConnectError.from(cause) });
            },
        );
        return () => controller.abort();
    }, [audienceKey, currentPublicFilters, dateFrom, dateTo, filtersOpen, publicView]);

    const loadAudiences = !publicView && !requestsView && !upcoming && !groupView && filtersOpen && (!defaultPersonal || loadCatalog);
    const listedAudiences = useMemo<AudienceState | undefined>(() => {
        if (state?.kind !== "private" || !pagedCalendar || !(groupView || state.result.groupOptionsIncluded)) return;
        const { groupOptions, subgroupOptions, roomOptions } = state.result;
        const groups = new Map(groupOptions.map((group) => [group, new Set<string>()]));
        for (const { group, subgroup } of subgroupOptions) groups.get(group)?.add(subgroup);
        return { key: audienceKey, groups, rooms: roomOptions };
    }, [audienceKey, groupView, pagedCalendar, state]);
    const currentAudiences = listedAudiences ?? (loadAudiences && audiences?.key === audienceKey ? audiences : undefined);
    useEffect(() => {
        if (!loadAudiences || currentAudiences || state?.kind !== "private") return;
        const controller = new AbortController();
        const options = { signal: controller.signal };
        const filter = { dateFrom, dateTo };
        const load = async () => {
            const groups = new Map<string, Set<string>>();
            const add = (group: string, subgroup = "") => {
                if (!group) return;
                const subgroups = groups.get(group) ?? new Set<string>();
                if (subgroup) subgroups.add(subgroup);
                groups.set(group, subgroups);
            };
            try {
                const { events, transfers, periods } = await schedulaClient.scheduleFetch({
                    filter, includeDrafts: true, compactCalendar: true, transfersInRange: true,
                }, options);
                for (const event of [...events, ...transfers]) {
                    for (const { group, subgroup } of event.details?.audiences ?? []) add(group, subgroup);
                }
                for (const { audience } of periods) {
                    if (audience) add(audience.group, audience.subgroup);
                }
                if (!controller.signal.aborted) setAudiences({ key: audienceKey, groups });
            } catch (cause) {
                if (!controller.signal.aborted) setAudiences({ key: audienceKey, error: ConnectError.from(cause) });
            }
        };
        void load();
        return () => controller.abort();
    }, [audienceKey, currentAudiences, dateFrom, dateTo, loadAudiences, state]);

    return {
        filter, setFilter, dateFrom, dateTo, range, page, version, groupView, upcoming, personal, requestsView, managesSchedule, controls, state,
        selectedAudiences: filter.audiences ?? (filter.group ? [{ group: filter.group, subgroup: filter.subgroup }] : []),
        catalog: loadCatalog ? catalog : undefined, catalogError: loadCatalog ? catalogError : undefined,
        groups: publicView ? currentPublicFilters?.groups : currentAudiences?.groups, roomOptions: currentAudiences?.rooms,
        publicOptions: currentPublicFilters?.options,
        audienceError: publicView ? currentPublicFilters?.error : currentAudiences?.error,
        loadingAudiences: publicView ? filtersOpen && !currentPublicFilters : loadAudiences && !currentAudiences,
        reload: () => setVersion((v) => v + 1),
    };
}

export function useCalendarEvent(eventId: string | undefined, locationKey: string, calendarVersion: number, userId?: string) {
    const [attempt, setAttempt] = useState(0);
    const scope = eventId && JSON.stringify([eventId, locationKey, userId]);
    const [response, setResponse] = useState<{ scope: string; calendarVersion: number; attempt: number; event?: Event; error?: ConnectError }>();
    useEffect(() => {
        if (!eventId || !scope) return;
        const controller = new AbortController();
        const request = { scope, calendarVersion, attempt };
        schedulaClient.calendarEventFetch({ eventId }, { signal: controller.signal }).then(
            ({ event }) => { if (!controller.signal.aborted) setResponse({ ...request, event }); },
            (cause: unknown) => { if (!controller.signal.aborted) setResponse({ ...request, error: ConnectError.from(cause) }); },
        );
        return () => controller.abort();
    }, [attempt, calendarVersion, eventId, scope]);
    const current = response?.scope === scope && (response?.event || response?.attempt === attempt && response.calendarVersion === calendarVersion) ? response : undefined;
    return { current, retry: () => setAttempt((n) => n + 1) };
}

export function useSchedulaWorkload(termId?: string) {
    const [version, setVersion] = useState(0);
    const [state, setState] = useState<{ termId: string; version: number; items?: WorkloadItem[]; error?: string }>();
    useEffect(() => {
        if (!termId) return;
        const controller = new AbortController();
        schedulaClient.workloadFetch({ termId }, { signal: controller.signal }).then(
            ({ items }) => { if (!controller.signal.aborted) setState({ termId, version, items: workloadWithRemainingFirst(items) }); },
            (cause: unknown) => { if (!controller.signal.aborted) setState({ termId, version, error: ConnectError.from(cause).rawMessage }); },
        );
        return () => controller.abort();
    }, [termId, version]);
    const current = state?.termId === termId ? state : undefined;
    return { state: current, version, loading: !!termId && current?.version !== version, reload: () => setVersion((v) => v + 1) };
}

export function useChangeOptions(date: string, eventId = "", type?: ChangeType, requestingDepartmentId?: number, directMove = false) {
    const [version, setVersion] = useState(0);
    const query = useMemo(() => ({ date, eventId, type, requestingDepartmentId, directMove, eventsOnly: !eventId }),
        [date, eventId, type, requestingDepartmentId, directMove]);
    const [state, setState] = useState<{ query: typeof query; version: number; result: ChangeOptionsFetchResponse | ConnectError }>();
    useEffect(() => {
        if (!date) return;
        const controller = new AbortController();
        schedulaClient.changeOptionsFetch(query, { signal: controller.signal }).then(
            (result) => { if (!controller.signal.aborted) setState({ query, version, result }); },
            (cause: unknown) => { if (!controller.signal.aborted) setState({ query, version, result: ConnectError.from(cause) }); },
        );
        return () => controller.abort();
    }, [date, query, version]);
    const data = state?.query === query && state.version === version ? state.result : undefined;
    return {
        options: data instanceof ConnectError ? undefined : data,
        error: data instanceof ConnectError ? data : undefined,
        loading: !!date && !data,
        refresh: () => setVersion((value) => value + 1),
    };
}
