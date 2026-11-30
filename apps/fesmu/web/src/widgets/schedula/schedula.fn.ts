import { useEffect, useState } from "react";
import { ConnectError } from "@connectrpc/connect";
import type { EventType } from "@fesmu/contract/schedula/enum/schedule.enum_pb";
import type { CatalogFetchResponse, PublicScheduleFetchResponse, ScheduleFetchResponse, WorkloadItem } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { urlCodec, useUrlState, type UrlStateSchema } from "@/features/lib/url-state";
import { schedulaClient } from "./schedula.api";
import { scheduleDate } from "./schedula.utils";

interface FilterState {
    dateFrom?: string;
    dateTo?: string;
    group?: string;
    subgroup?: string;
    course?: number;
    instructorId?: string;
    subjectId?: string;
    siteId?: string;
    roomId?: string;
    type?: number;
    sources?: number[];
    view?: "mine" | "transfers" | "groups" | "all";
    layout?: "grid" | "list";
}

const dateCodec = { ...urlCodec.isoDate, parse: (value: string | null) => scheduleDate(value ?? undefined) };

const filterSchema: UrlStateSchema<FilterState> = {
    dateFrom: { key: "from", codec: dateCodec },
    dateTo: { key: "to", codec: dateCodec },
    group: { key: "group", codec: urlCodec.text },
    subgroup: { key: "subgroup", codec: urlCodec.text },
    course: { key: "course", codec: urlCodec.integer },
    instructorId: { key: "teacher", codec: urlCodec.text },
    subjectId: { key: "subject", codec: urlCodec.text },
    siteId: { key: "site", codec: urlCodec.text },
    roomId: { key: "room", codec: urlCodec.text },
    type: { key: "type", codec: urlCodec.integer },
    sources: { key: "sources", codec: urlCodec.list(urlCodec.integer) },
    view: { key: "view", codec: urlCodec.oneOf(["mine", "transfers", "groups", "all"]) },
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

export function useSchedula(publicView: boolean, defaultPersonal: boolean, personalTabs: boolean, filtersOpen: boolean) {
    const [filter, setFilter] = useUrlState(filterSchema, defaultFilter);
    const [version, setVersion] = useState(0);
    const [state, setState] = useState<ScheduleState>();
    const [catalog, setCatalog] = useState<CatalogFetchResponse>();
    const [catalogError, setCatalogError] = useState<ConnectError>();
    const [audiences, setAudiences] = useState<{ key: string; groups?: Map<string, Set<string>>; error?: ConnectError }>();
    const groupView = personalTabs && filter.view === "groups";
    const movesView = personalTabs && filter.view === "transfers";
    const personal = !publicView && !groupView && (movesView || (!filter.group && !filter.subgroup && !filter.course &&
        (filter.view === "mine" || (filter.view !== "all" && defaultPersonal))));

    useEffect(() => {
        const controller = new AbortController();
        const request = {
            dateFrom: filter.dateFrom ?? filter.dateTo,
            dateTo: filter.dateTo,
            group: filter.group,
            subgroup: publicView ? undefined : filter.subgroup,
            course: filter.course,
            instructorId: publicView ? undefined : filter.instructorId,
            subjectId: filter.subjectId,
            siteId: filter.siteId,
            roomId: filter.roomId,
            type: filter.type as EventType | undefined,
            types: filter.sources as EventType[] | undefined,
        };
        const load = async () => {
            try {
                if (publicView) {
                    const result = await schedulaClient.publicScheduleFetch({ filter: request }, { signal: controller.signal });
                    if (!controller.signal.aborted) setState({ key: filter, personal, kind: "public", result });
                } else {
                    const result = await schedulaClient.scheduleFetch(movesView ? { upcomingMoves: true } : {
                        filter: request, personal, byGroup: groupView, includeDrafts: !personal && !groupView,
                    }, { signal: controller.signal });
                    if (controller.signal.aborted) return;
                    const loaded = { key: filter, personal, kind: "private" as const, result };
                    setState(loaded);
                    if (!movesView && !groupView && result.events.length && canReadCatalog(result)) {
                        // Only offer links that resolve in the anonymous archive.
                        const archived = await schedulaClient.publicScheduleFetch({
                            filter: { ...request, instructorId: undefined, subgroup: undefined },
                        }, { signal: controller.signal }).catch(() => undefined);
                        if (archived && !controller.signal.aborted) {
                            setState({ ...loaded, publicEventIds: new Set(archived.events.map((event) => event.id)) });
                        }
                    }
                }
            } catch (cause) {
                if (!controller.signal.aborted) setState({ key: filter, personal, kind: "error", error: ConnectError.from(cause) });
            }
        };
        void load();
        return () => controller.abort();
    }, [filter, groupView, movesView, personal, publicView, version]);

    const loadCatalog = !publicView && !movesView && state?.kind === "private" && canReadCatalog(state.result);
    useEffect(() => {
        if (!loadCatalog) return;
        const controller = new AbortController();
        schedulaClient.catalogFetch({}, { signal: controller.signal }).then(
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

    const loadAudiences = !movesView && !groupView && filtersOpen && (publicView || !defaultPersonal || loadCatalog);
    const dateFrom = filter.dateFrom ?? filter.dateTo;
    const dateTo = filter.dateTo;
    const audienceKey = JSON.stringify([dateFrom, dateTo, publicView, version]);
    const currentAudiences = loadAudiences && audiences?.key === audienceKey ? audiences : undefined;
    useEffect(() => {
        if (!loadAudiences || currentAudiences) return;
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
    }, [audienceKey, currentAudiences, dateFrom, dateTo, loadAudiences, publicView]);

    return {
        filter, setFilter, groupView, movesView, personal, state: state?.key === filter && state.personal === personal &&
            (state.kind === "error" || (state.kind === "public") === publicView) ? state : undefined,
        catalog: loadCatalog ? catalog : undefined, catalogError: loadCatalog ? catalogError : undefined,
        groups: currentAudiences?.groups, audienceError: currentAudiences?.error, loadingAudiences: loadAudiences && !currentAudiences,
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
            ({ items }) => { if (!controller.signal.aborted) setState({ termId, items }); },
            (cause: unknown) => { if (!controller.signal.aborted) setState({ termId, error: ConnectError.from(cause).rawMessage }); },
        );
        return () => controller.abort();
    }, [termId, version]);
    return { state: state?.termId === termId ? state : undefined, reload: () => setVersion((v) => v + 1) };
}
