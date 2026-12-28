import { useEffect, useState } from "react";
import { ConnectError } from "@connectrpc/connect";
import type { Room, RoomType, Site } from "@fesmu/contract/facilities/service/room.service_pb";
import { ENV } from "@/shared/config/env";
import { useUserProvider } from "@/widgets/session";
import type { BasicFloor, ModelFloor } from "../infrastructure/infrastructure.model";
import { fetchRooms, fetchSites, roomClient } from "./facilities.api";
import { firstBuilding, mapRoomKey, mapRooms } from "./room-map.model";

type MapData = { site: Site; rooms: Map<string, Room>; types: RoomType[] };
type Plan = { floors: ModelFloor[] };
type BasicPlan = { building: number; floors: BasicFloor[] };

async function fetchPlan<T>(path: string, signal: AbortSignal): Promise<T> {
    const request = () => fetch(ENV.FACILITIES + path, { signal, credentials: "include", cache: "no-store" });
    let response = await request();
    if (response.status === 401) {
        await useUserProvider.getState().refreshSession();
        response = await request();
    }
    if (!response.ok) throw new Error("Не удалось загрузить план корпуса.");
    return response.json();
}

export async function fetchBasicMap(signal: AbortSignal) {
    const { building, floors } = await fetchPlan<BasicPlan>("/map", signal);
    const rooms = new Map<string, { id: string; roomNumber: string; floor: number }>();
    for (const { floor, rooms: contours } of floors) {
        for (const { number } of contours) {
            if (!number) continue;
            const id = mapRoomKey(floor, number);
            rooms.set(id, { id, roomNumber: number, floor });
        }
    }
    const options = Array.from(rooms.values(), ({ id, roomNumber, floor }) =>
        ({ value: id, label: `№ ${roomNumber} · ${floor} этаж` }));
    options.sort((a, b) => a.label.localeCompare(b.label, "ru", { numeric: true }));
    return { building, floors, rooms, options, highlighted: new Set(rooms.keys()) };
}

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
            const building = await fetchPlan<Plan>("/map/plan", signal);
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
