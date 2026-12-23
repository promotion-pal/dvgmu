import { useEffect, useState } from "react";
import { ConnectError } from "@connectrpc/connect";
import type { Room, RoomType, Site } from "@fesmu/contract/facilities/service/room.service_pb";
import type buildingPlan from "../infrastructure/model/building-1.json";
import { fetchRooms, fetchSites, roomClient } from "./facilities.api";
import { firstBuilding, mapRooms } from "./room-map.model";

type MapData = { site: Site; rooms: Map<string, Room>; types: RoomType[] };
type Plan = typeof buildingPlan;

async function loadMap(plan: Plan, signal: AbortSignal): Promise<MapData> {
    const site = firstBuilding(await fetchSites(signal));
    if (!site) throw new Error("Для карты нужен один действующий корпус № 1 в реестре помещений.");
    if (!site.floors) throw new Error("Справочник этажей корпуса № 1 недоступен.");
    const [result, catalog] = await Promise.all([
        fetchRooms({ archived: false, siteIds: [site.id] }, signal),
        roomClient.roomTypeFetch({}, { signal }),
    ]);
    return { site, rooms: mapRooms(result.rooms, site, plan.floors), types: catalog.types };
}

export function useMapRooms() {
    const [plan, setPlan] = useState<Plan>();
    const [data, setData] = useState<MapData>();
    const [error, setError] = useState("");
    const [version, setVersion] = useState(0);
    useEffect(() => {
        const controller = new AbortController();
        const { signal } = controller;
        async function load() {
            const { default: building } = await import("../infrastructure/model/building-1.json");
            if (signal.aborted) return;
            setPlan(building);
            return loadMap(building, signal);
        }
        load().then(result => {
            if (!signal.aborted) {
                setData(result);
                setError("");
            }
        }, cause => {
            if (!signal.aborted) {
                setData(undefined);
                setError(ConnectError.from(cause).rawMessage || "Не удалось загрузить карточки помещений.");
            }
        });
        return () => controller.abort();
    }, [version]);
    return { plan, data, loading: !data && !error, error, retry: () => { setError(""); setVersion(v => v + 1); } };
}
