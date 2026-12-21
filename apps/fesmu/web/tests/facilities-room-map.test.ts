import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type * as Details from "../src/widgets/facilities/room-details.ui.tsx";
import { createServer } from "vite";
import type { Room, RoomRecord, Site } from "@fesmu/contract/facilities/service/room.service_pb";
import type { Infrastructure } from "@fesmu/contract/fesmu/entity/v1/infrastructure.entity_pb";
import type * as RoomMap from "../src/widgets/facilities/room-map.model.ts";
import type * as InfrastructureMap from "../src/widgets/infrastructure/infrastructure-map.model.ts";
import plan from "../src/widgets/infrastructure/model/building-1.json" with { type: "json" };

test("Facilities cards on the first building plan", async t => {
    const vite = await createServer({
        root: fileURLToPath(new URL("../", import.meta.url)), ssr: { noExternal: ["@fesmu/contract"] },
        optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, ws: false },
    });
    t.after(() => vite.close());
    const { firstBuilding, mapRooms, mapRoomKey, mapSelection } =
        await vite.ssrLoadModule("/src/widgets/facilities/room-map.model.ts") as typeof RoomMap;
    const site = { id: "uuid-1", name: "Учебный корпус № 1", clinical: false, archived: false } as Site;
    const record = (id: string, roomNumber: string, floor?: number, name = "Кабинет", siteId = site.id) =>
        ({ room: { id, roomNumber, floor, name, siteId }, archived: false } as RoomRecord);

    await t.test("only one active non-clinical building can own the plan", () => {
        const second = { ...site, id: "uuid-2", name: "Корпус №1" };
        assert.equal(firstBuilding([site, { ...second, archived: true }, { ...second, clinical: true }]), site);
        assert.equal(firstBuilding([site, second]), undefined);
        assert.equal(firstBuilding([{ ...site, name: "Корпус №10" }]), undefined);
    });

    await t.test("the actual plan links letters, named rooms and unambiguous imports without a floor", () => {
        const rows = [
            record("a", "№ 210а", 2), record("b", "", 1, "Библиотека"), record("c", "205"),
            record("other", "210А", 2, "Кабинет", "uuid-2"), record("wrong-floor", "211", 3),
            { ...record("archived", "210А", 2), archived: true }, record("absent", "999", 1),
        ];
        const rooms = mapRooms(rows, site, plan.floors);
        assert.equal(rooms.size, 3);
        assert.equal(rooms.get(mapRoomKey(2, "210А")), rows[0].room);
        assert.equal(rooms.get(mapRoomKey(1, "Библиотека")), rows[1].room);
        assert.equal(rooms.get(mapRoomKey(2, "205")), rows[2].room);
    });

    await t.test("saved links only show inventory for the same contour after renumbering", () => {
        const item = { floor: 2, title: "ауд. 201" };
        const before = mapRooms([record("test-201", "201", 2)], site, plan.floors);
        assert.equal(mapSelection(before, "test-201", item).selected, item);
        assert.equal(mapSelection(before, undefined, item).facility?.id, "test-201");
        assert.equal(mapSelection(undefined, undefined, item).selected, item);
        const after = mapRooms([record("test-201", "203", 2), record("new", "201", 2)], site, plan.floors);
        const result = mapSelection(after, "test-201", item);
        assert.equal(result.facility?.roomNumber, "203");
        assert.equal(result.selected, undefined);
        assert.equal(mapSelection(after, undefined, item).facility?.id, "new");
    });

    await t.test("the selected card renders work contacts, equipment and an explicit booking restriction", async () => {
        const { RoomDetails } = await vite.ssrLoadModule("/src/widgets/facilities/room-details.ui.tsx") as typeof Details;
        const room = {
            ...record("a", "210А", 2).room!, closures: [], equipment: ["Проектор"],
            profile: { areaM2: 23.5, responsibleDepartmentId: 1, responsibleContact: "доб. 123", bookable: false },
        } as Room;
        const html = renderToStaticMarkup(createElement(RoomDetails, { room, site }));
        for (const value of ["210А", "23,5 м²", "Проектор", "Ответственное подразделение", "доб. 123", "Бронирование недоступно"]) {
            assert.ok(html.includes(value), value);
        }
    });

    await t.test("duplicate records or ambiguous floors never pick an arbitrary card", () => {
        assert.equal(mapRooms([record("a", "201", 2), record("b", "201", 2)], site, plan.floors).size, 0);
        const floors = [1, 2].map(floor => ({ floor, rooms: [{ number: "1", name: "", kind: "room" }] }));
        assert.equal(mapRooms([record("a", "1")], site, floors).size, 0);
    });

    await t.test("the map uses only floor selections present on the plan", async () => {
        const { filterInfrastructureMap } =
            await vite.ssrLoadModule("/src/widgets/infrastructure/infrastructure-map.model.ts") as typeof InfrastructureMap;
        const rooms = mapRooms([record("a", "210А", 2)], site, plan.floors);
        const filter = { search: "210а", floors: [0] };
        const result = filterInfrastructureMap(plan.floors, new Map(), rooms, filter);
        assert.deepEqual(result.floors, []);
        assert.deepEqual(result.floorOptions.map(option => option.value), plan.floors.map(({ floor }) => floor));
        assert.deepEqual([...result.highlighted], [mapRoomKey(2, "210А")]);
        assert.deepEqual(filter.floors, [0]);
        assert.deepEqual(filterInfrastructureMap(plan.floors, new Map(), rooms, { ...filter, floors: [0, 3] }).floors, [3]);
        assert.equal(filterInfrastructureMap(plan.floors, new Map(), rooms, { ...filter, floors: [0, 3] }).highlighted.size, 0);
    });

    await t.test("the keyboard picker follows the visible rooms and preserves both record IDs", async () => {
        const { filterInfrastructureMap, indexInfrastructureRooms } =
            await vite.ssrLoadModule("/src/widgets/infrastructure/infrastructure-map.model.ts") as typeof InfrastructureMap;
        const items = indexInfrastructureRooms([
            { id: 5n, title: "ауд. 205", floor: 2, description: "", location: 1 },
        ] as Infrastructure[]);
        const rooms = mapRooms([record("a", "205", 2), record("b", "210А", 2, "Лаборатория")], site, plan.floors);
        const { roomOptions, highlighted } = filterInfrastructureMap(plan.floors, items, rooms, { floors: [2], search: "" });
        assert.deepEqual(roomOptions.map(option => option.value), [mapRoomKey(2, "205"), mapRoomKey(2, "210А")]);
        assert.equal(highlighted.size, roomOptions.length);
        assert.equal(roomOptions[0].roomId, 5n);
        assert.equal(roomOptions[0].facilityId, "a");
        assert.equal(roomOptions[1].roomId, undefined);
        assert.equal(roomOptions[1].facilityId, "b");
        assert.match(roomOptions[1].label, /Лаборатория/);
        const filtered = filterInfrastructureMap(plan.floors, items, rooms, { floors: [2], search: "205" });
        assert.deepEqual(filtered.roomOptions, [roomOptions[0]]);
    });

    await t.test("the map counts only highlighted rooms, including Facilities-only rooms and counting shared contours once", async () => {
        const { filterInfrastructureMap, indexInfrastructureRooms } =
            await vite.ssrLoadModule("/src/widgets/infrastructure/infrastructure-map.model.ts") as typeof InfrastructureMap;
        const items = indexInfrastructureRooms([
            { id: 1n, title: "ауд. 205", floor: 2, description: "", location: 1 },
            { id: 2n, title: "ауд. 999", floor: 2, description: "205", location: 1 },
        ] as Infrastructure[]);
        const rooms = mapRooms([record("a", "205", 2), record("b", "210А", 2, "Лаборатория")], site, plan.floors);
        assert.deepEqual([...filterInfrastructureMap(plan.floors, items, rooms, { search: "ЛАБОРАТОРИЯ", floors: [2] }).highlighted],
            [mapRoomKey(2, "210А")]);
        assert.deepEqual([...filterInfrastructureMap(plan.floors, items, rooms, { search: "205", floors: [2] }).highlighted],
            [mapRoomKey(2, "205")]);
        assert.equal(filterInfrastructureMap(plan.floors, items, rooms, { search: "205", floors: [2], location: 2 }).highlighted.size, 0);
    });
});
