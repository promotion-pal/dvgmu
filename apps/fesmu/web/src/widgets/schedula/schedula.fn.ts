import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { ConnectError } from "@connectrpc/connect";
import type { EventType } from "@fesmu/contract/schedula/enum/schedule.enum_pb";
import type { Room } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import type { CatalogFetchResponse, PublicScheduleFetchResponse, ScheduleFetchResponse, WorkloadItem } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { urlCodec, useUrlState, type UrlStateSchema } from "@/features/lib/url-state";
import { schedulaClient } from "./schedula.api";
import { calendarAudiencesCodec, calendarRoomIdsCodec, mobileCalendarRange, scheduleDate, type CalendarAudience } from "./schedula.utils";
import { workloadRemaining, workloadWithRemainingFirst } from "./schedula-lecture.utils";

const desktopQuery = "(min-width: 64rem)";

function subscribeToWidth(onChange: () => void) {
    const query = window.matchMedia(desktopQuery);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
}

export function useSchedulaDesktop() {
    return useSyncExternalStore(subscribeToWidth, () => window.matchMedia(desktopQuery).matches, () => false);
}

interface FilterState {
    day?: string;
    dateFrom?: string;
    dateTo?: string;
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
    view?: "mine" | "transfers" | "groups" | "all";
    tab?: "requests";
    layout?: "grid" | "list";
}

const dateCodec = { ...urlCodec.isoDate, parse: (value: string | null) => scheduleDate(value ?? undefined) };

const filterSchema: UrlStateSchema<FilterState> = {
    day: { key: "day", codec: dateCodec },
    dateFrom: { key: "from", codec: dateCodec },
    dateTo: { key: "to", codec: dateCodec },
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
    view: { key: "view", codec: urlCodec.oneOf(["mine", "transfers", "groups", "all"]) },
    tab: { key: "tab", codec: urlCodec.oneOf(["requests"]) },
    layout: { key: "layout", codec: urlCodec.oneOf(["grid", "list"]) },
};

const defaultFilter: FilterState = {};

function canReadCatalog(result: ScheduleFetchResponse) {
    return result.canEdit || result.canPublish || result.canEditCatalog || result.canReviewChanges ||
        result.canSearchSlots || result.canViewReports;
}

type ScheduleState =
    | { key: object; personal: boolean; kind: "private"; result: ScheduleFetchResponse; publicEventIds?: Set<string> }
    | { key: object; personal: boolean; kind: "public"; result: PublicScheduleFetchResponse }
    | { key: object; personal: boolean; kind: "error"; error: ConnectError };

export function useSchedula(publicView: boolean, defaultPersonal: boolean, personalTabs: boolean, filtersOpen: boolean, mobileToday?: string) {
    const [filter, setFilter] = useUrlState(filterSchema, defaultFilter);
    const [version, setVersion] = useState(0);
    const [state, setState] = useState<ScheduleState>();
    const [catalog, setCatalog] = useState<CatalogFetchResponse>();
    const [catalogError, setCatalogError] = useState<ConnectError>();
    const [audiences, setAudiences] = useState<{ key: string; groups?: Map<string, Set<string>>; rooms?: Room[]; error?: ConnectError }>();
    const groupView = personalTabs && filter.view === "groups";
    const movesView = personalTabs && filter.view === "transfers";
    const requestsView = !publicView && filter.tab === "requests";
    const personal = !publicView && !groupView && (movesView || (!filter.group && !filter.audiences && !filter.course &&
        (filter.view === "mine" || (filter.view !== "all" && defaultPersonal))));
    const { dateFrom, dateTo } = mobileToday && !movesView ? mobileCalendarRange(mobileToday, filter.dateFrom, filter.dateTo) :
        { dateFrom: filter.dateFrom ?? filter.dateTo, dateTo: filter.dateTo };
    const audienceKey = JSON.stringify([dateFrom, dateTo, publicView, groupView, version]);
    const { group, subgroup, course, instructorId, subjectId, siteId, roomId, type } = filter;
    const audienceParam = filter.audiences && calendarAudiencesCodec.format(filter.audiences);
    const roomParam = groupView && filter.roomIds ? calendarRoomIdsCodec.format(filter.roomIds) : undefined;
    const query = useMemo(() => ({
        filter: {
            dateFrom, dateTo, group: !publicView && audienceParam ? undefined : group,
            subgroup: !publicView && !audienceParam && group ? subgroup : undefined,
            audiences: publicView ? undefined : calendarAudiencesCodec.parse(audienceParam ?? null),
            course, instructorId: publicView ? undefined : instructorId, subjectId, siteId, roomId: roomParam ? undefined : roomId,
            roomIds: calendarRoomIdsCodec.parse(roomParam ?? null), type: type as EventType | undefined,
        },
        personal, byGroup: groupView, includeDrafts: !personal && !groupView, includeGroupOptions: !groupView, upcomingMoves: movesView,
        capabilitiesOnly: requestsView,
    }), [dateFrom, dateTo, publicView, audienceParam, group, subgroup, course, instructorId, subjectId, siteId, roomId, roomParam, type, personal, groupView, movesView, requestsView]);

    useEffect(() => {
        const controller = new AbortController();
        const request = query.filter;
        const load = async () => {
            try {
                if (publicView) {
                    const result = await schedulaClient.publicScheduleFetch({ filter: request }, { signal: controller.signal });
                    if (controller.signal.aborted) return;
                    setState({ key: query, personal, kind: "public", result });
                    if (result.groupOptions) {
                        const groups = new Map(result.groupOptions.groups.map((group) => [group, new Set<string>()]));
                        setAudiences({ key: audienceKey, groups });
                    }
                } else {
                    const result = await schedulaClient.scheduleFetch(requestsView ? { capabilitiesOnly: true } :
                        movesView ? { upcomingMoves: true } : query, { signal: controller.signal });
                    if (controller.signal.aborted) return;
                    const loaded = { key: query, personal, kind: "private" as const, result,
                        publicEventIds: result.archiveLinks && new Set(result.archiveLinks.eventIds) };
                    setState(loaded);
                    if (!requestsView && (groupView || result.groupOptionsIncluded)) {
                        const groups = new Map(result.groupOptions.map((group) => [group, new Set<string>()]));
                        for (const { group, subgroup } of result.subgroupOptions) groups.get(group)?.add(subgroup);
                        setAudiences({ key: audienceKey, groups, rooms: result.roomOptions });
                    }
                    if (!result.archiveLinks && !movesView && !groupView && result.events.length && canReadCatalog(result)) {
                        // Only offer links that resolve in the anonymous archive.
                        const selectedGroups = [...new Set(request.audiences?.map(({ group }) => group))];
                        const archived = await schedulaClient.publicScheduleFetch({
                            filter: { ...request, group: selectedGroups.length === 1 ? selectedGroups[0] : request.group,
                                instructorId: undefined, subgroup: undefined, audiences: undefined },
                        }, { signal: controller.signal }).catch(() => undefined);
                        if (archived && !controller.signal.aborted) {
                            setState({ ...loaded, publicEventIds: new Set(archived.events.map((event) => event.id)) });
                        }
                    }
                }
            } catch (cause) {
                if (!controller.signal.aborted) setState({ key: query, personal, kind: "error", error: ConnectError.from(cause) });
            }
        };
        void load();
        return () => controller.abort();
    }, [audienceKey, query, groupView, movesView, personal, publicView, requestsView]);

    const managesSchedule = !publicView && state?.kind === "private" && canReadCatalog(state.result);
    const loadCatalog = !requestsView && !movesView && managesSchedule;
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

    const loadAudiences = !requestsView && !movesView && !groupView && filtersOpen && (publicView || !defaultPersonal || loadCatalog);
    const currentAudiences = (loadAudiences || groupView) && audiences?.key === audienceKey ? audiences : undefined;
    useEffect(() => {
        if (!loadAudiences || currentAudiences || state?.key !== query || state.kind === "error") return;
        if (state.kind === "public" ? state.result.groupOptions : state.result.groupOptionsIncluded) return;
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
                if (publicView) {
                    const { events } = await schedulaClient.publicScheduleFetch({ filter }, options);
                    for (const event of events) {
                        for (const group of event.groups) add(group);
                    }
                } else {
                    const { events, transfers, periods } = await schedulaClient.scheduleFetch({ filter, includeDrafts: true }, options);
                    for (const event of [...events, ...transfers]) {
                        for (const { group, subgroup } of event.details?.audiences ?? []) add(group, subgroup);
                    }
                    for (const { audience } of periods) {
                        if (audience) add(audience.group, audience.subgroup);
                    }
                }
                if (!controller.signal.aborted) setAudiences({ key: audienceKey, groups });
            } catch (cause) {
                if (!controller.signal.aborted) setAudiences({ key: audienceKey, error: ConnectError.from(cause) });
            }
        };
        void load();
        return () => controller.abort();
    }, [audienceKey, currentAudiences, dateFrom, dateTo, loadAudiences, publicView, query, state]);

    return {
        filter, setFilter, dateFrom, dateTo, groupView, movesView, personal, managesSchedule, state: state?.key === query && state.personal === personal &&
            (state.kind === "error" || (state.kind === "public") === publicView) ? state : undefined,
        selectedAudiences: filter.audiences ?? (filter.group ? [{ group: filter.group, subgroup: filter.subgroup }] : []),
        catalog: loadCatalog ? catalog : undefined, catalogError: loadCatalog ? catalogError : undefined,
        groups: currentAudiences?.groups, roomOptions: currentAudiences?.rooms,
        audienceError: currentAudiences?.error, loadingAudiences: loadAudiences && !currentAudiences,
        reload: () => setVersion((v) => v + 1),
    };
}

export function useSchedulaWorkload(termId?: string) {
    const [version, setVersion] = useState(0);
    const [state, setState] = useState<{ termId: string; items?: WorkloadItem[]; error?: string }>();
    useEffect(() => {
        if (!termId) return;
        const controller = new AbortController();
        schedulaClient.workloadFetch({ termId }, { signal: controller.signal }).then(
            ({ items }) => { if (!controller.signal.aborted) setState({ termId, items: workloadWithRemainingFirst(items) }); },
            (cause: unknown) => { if (!controller.signal.aborted) setState({ termId, error: ConnectError.from(cause).rawMessage }); },
        );
        return () => controller.abort();
    }, [termId, version]);
    const current = state?.termId === termId ? state : undefined;
    const complete = !!current?.items?.length && current.items.every((item) => workloadRemaining(item) === 0);
    return { state: current, complete, reload: () => setVersion((v) => v + 1) };
}
