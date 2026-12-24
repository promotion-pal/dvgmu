import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { Group, Mesh, Raycaster, Shape, ShapeGeometry, Vector2, Vector3 } from "three";
import type * as Details from "../src/widgets/facilities/room-details.ui.tsx";
import { createServer } from "vite";
import type { Room, RoomRecord, Site } from "@fesmu/contract/facilities/service/room.service_pb";
import { readFileSync } from "node:fs";
import type * as RoomMap from "../src/widgets/facilities/room-map.model.ts";
import type * as InfrastructureMap from "../src/widgets/infrastructure/infrastructure-map.model.ts";
import type { ModelFloor } from "../src/widgets/infrastructure/infrastructure.model.tsx";

const plan: { floors: ModelFloor[] } = JSON.parse(readFileSync(
    import.meta.dirname + "/../../api/internal/modules/facilities/building-1.json", "utf8"));

test("Facilities cards on the first building plan", async t => {
    const vite = await createServer({
        root: fileURLToPath(new URL("../", import.meta.url)), ssr: { noExternal: ["@fesmu/contract"] },
        optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, ws: false },
    });
    t.after(() => vite.close());
    const { firstBuilding, mapRooms, mapRoomKey, mapSelection, planRoomLabel } =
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

    await t.test("both contours select one Facilities ID even when another building has room 205", async () => {
        const rooms = mapRooms([
            record("building-1/205", "205", 2),
            record("building-2/205", "205", 2, "Кабинет", "uuid-2"),
        ], site, plan.floors);
        const floor = plan.floors.find(row => row.floor === 2)!;
        const ids = floor.rooms.filter(room => room.number === "205").map(room =>
            rooms.get(mapRoomKey(floor.floor, planRoomLabel(room)))?.id);
        assert.deepEqual(ids, ["building-1/205", "building-1/205"]);
        assert.equal(mapSelection(rooms, "building-2/205"), undefined);
    });

    await t.test("the panel requires inventory access and opens the registry filtered by exact room ID", async t => {
        const { RoomInventory } = await vite.ssrLoadModule("/src/widgets/facilities/room-inventory.ui.tsx");
        const { useUserProvider } = await vite.ssrLoadModule("/src/features/provider/user.provider.ts");
        let permission = "infrastructure.fetch";
        t.mock.method(useUserProvider.getInitialState(), "hasPermission", (...codes: string[]) => codes.includes(permission));
        const render = (roomId: string) => renderToStaticMarkup(createElement(MemoryRouter, null,
            createElement(RoomInventory, { roomId })));
        assert.equal(render("building-1/205"), "");
        for (permission of ["inventory.fetch", "inventory.post"]) {
            assert.equal(render(" "), "");
            const html = render("building-1/205");
            assert.ok(html.includes('href="/lk/inventory?room=building-1%2F205"'));
            assert.ok(!html.includes("Инвентаря нет"));
        }
    });

    await t.test("saved links prefer the Facilities ID after renumbering", () => {
        const before = mapRooms([record("test-201", "201", 2)], site, plan.floors);
        assert.equal(mapSelection(before, "test-201")?.roomNumber, "201");
        assert.equal(mapSelection(before, undefined), undefined);
        assert.equal(mapSelection(undefined, "test-201"), undefined);
        const after = mapRooms([record("test-201", "203", 2), record("new", "201", 2)], site, plan.floors);
        assert.equal(mapSelection(after, "test-201")?.roomNumber, "203");
        const removed = mapRooms([record("new", "201", 2)], site, plan.floors);
        assert.equal(mapSelection(removed, "test-201"), undefined);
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

    await t.test("a single room card keeps its full catalogue identity and shows the address once", async () => {
        const { RoomDetails } = await vite.ssrLoadModule("/src/widgets/facilities/room-details.ui.tsx") as typeof Details;
        const { siteLabels } = await vite.ssrLoadModule("/src/widgets/facilities/site-labels.ts");
        const twin = { ...site, id: "r3-a", name: "Лабораторный корпус", address: "ул. Учебная, 37" };
        const sites = [
            twin, { ...twin, id: "r3-b" }, { ...twin, id: "r3-c", address: "ул. Учебная, 38" },
            { ...twin, id: "r3-north", name: "Северный корпус" },
        ];
        const labels = siteLabels(sites);
        const expected = [
            "Лабораторный корпус · ул. Учебная, 37 · r3-a", "Лабораторный корпус · ул. Учебная, 37 · r3-b",
            "Лабораторный корпус · ул. Учебная, 38", "Северный корпус",
        ];
        for (const [i, site] of sites.entries()) {
            const room = { ...record(`${site.id}-304`, "304", 1, "Практикум", site.id).room!, location: site.address, closures: [], equipment: [] };
            const html = renderToStaticMarkup(createElement(RoomDetails, { room, site, siteLabel: labels.get(site.id) }));
            assert.ok(html.includes(`${expected[i]} · ауд. 304 · Практикум</h2>`), html);
            assert.equal(html.split(site.address).length, 2);
        }
    });

    await t.test("duplicate records or ambiguous floors never pick an arbitrary card", () => {
        assert.equal(mapRooms([record("a", "201", 2), record("b", "201", 2)], site, plan.floors).size, 0);
        const floors = [1, 2].map(floor => ({ floor, rooms: [{ number: "1", name: "", kind: "room" }] }));
        assert.equal(mapRooms([record("a", "1")], site, floors).size, 0);
    });

    await t.test("only registered floors can show explicit, inferred and named placements", () => {
        const rows = [
            record("a", "205", 2), record("b", "210А"), record("c", "", 2, "Приёмная ректора"),
        ];
        for (const floors of [{ numbers: [] }, { numbers: [1, 3] }]) {
            assert.equal(mapRooms(rows, { ...site, floors } as Site, plan.floors).size, 0);
        }
        assert.equal(mapRooms(rows, { ...site, floors: { numbers: [1, 2] } } as Site, plan.floors).size, 3);
    });

    await t.test("manual placement preserves the ID and keeps named and numbered keys distinct", () => {
        const manual = (number: string, floor?: number, name = "Кабинет") =>
            mapRooms([record("manual", number, floor, name)], site, plan.floors);
        assert.equal(manual("", 2, "210А").size, 0);
        assert.equal(manual("210A", 2).size, 0);
        assert.equal(manual("  No.  210а ", 2).get("2:210а")?.id, "manual");
        assert.equal(manual("Библиотека", 1).size, 0);
        assert.equal(manual("", undefined, "Библиотека").size, 0);
        assert.equal(manual("", 2, "  ПРИЕМНАЯ   ректора ").get("2:приемная ректора")?.id, "manual");
        assert.equal(manual("", 5, "Неподписанный центральный зал").size, 0);
    });

    await t.test("the map uses only floor selections present on the plan", async () => {
        const { filterInfrastructureMap } =
            await vite.ssrLoadModule("/src/widgets/infrastructure/infrastructure-map.model.ts") as typeof InfrastructureMap;
        const rooms = mapRooms([record("a", "210А", 2)], site, plan.floors);
        const filter = { search: "210а", floors: [0], typeCodes: [] };
        const result = filterInfrastructureMap(plan.floors, rooms, filter);
        assert.deepEqual(result.floors, []);
        assert.deepEqual(result.floorOptions.map(option => option.value), plan.floors.map(({ floor }) => floor));
        assert.deepEqual([...result.highlighted], [mapRoomKey(2, "210А")]);
        assert.deepEqual(filter.floors, [0]);
        assert.deepEqual(filterInfrastructureMap(plan.floors, rooms, { ...filter, floors: [0, 3] }).floors, [3]);
        assert.equal(filterInfrastructureMap(plan.floors, rooms, { ...filter, floors: [0, 3] }).highlighted.size, 0);
    });

    await t.test("overlapping numbers yield to hovered and selected rooms and return on zoom", async () => {
        const { visibleLabels } =
            await vite.ssrLoadModule("/src/widgets/infrastructure/infrastructure-map.model.ts") as typeof InfrastructureMap;
        const tag = (left: number, priority: number) => ({ bounds: { top: 0, bottom: 20, left, right: left + 36 }, priority });
        const first = tag(0, 1), selected = tag(12, 2), hovered = tag(16, 3), other = tag(60, 1);
        assert.deepEqual([...visibleLabels([first, other, selected])], [selected.bounds, other.bounds]);
        assert.deepEqual([...visibleLabels([first, other, selected, hovered])], [hovered.bounds, other.bounds]);
        assert.equal(visibleLabels([tag(0, 1), tag(40, 2), tag(80, 3)]).size, 3);
    });

    await t.test("the keyboard picker and the selected card follow floor, type and search filters", async () => {
        const { filterInfrastructureMap } =
            await vite.ssrLoadModule("/src/widgets/infrastructure/infrastructure-map.model.ts") as typeof InfrastructureMap;
        const rooms = mapRooms([record("a", "205", 2), record("b", "210А", 2, "Лаборатория")], site, plan.floors);
        const filter = { floors: [2], typeCodes: [] as string[], search: "" };
        const result = filterInfrastructureMap(plan.floors, rooms, filter, "b");
        assert.deepEqual(result.options.map(option => option.value), ["a", "b"]);
        assert.equal(result.highlighted.size, result.options.length);
        assert.equal(result.visibleSelection, true);
        assert.match(result.options[1].label, /Лаборатория/);
        for (const change of [{ floors: [1] }, { search: "205" }, { typeCodes: ["office"] }]) {
            assert.equal(filterInfrastructureMap(plan.floors, rooms, { ...filter, ...change }, "b").visibleSelection, false);
        }
    });

    await t.test("clicking the unnamed fifth-floor hall cannot select the assembly hall beneath it", async () => {
        const { pickMapRoom } =
            await vite.ssrLoadModule("/src/widgets/infrastructure/infrastructure-map.model.ts") as typeof InfrastructureMap;
        const contours = ["Актовый зал", "Неподписанный центральный зал"].map((name, i) => {
            const { polygon } = plan.floors[i + 3].rooms.find(room => room.name === name)!;
            const mesh = new Mesh(new ShapeGeometry(new Shape(polygon.map(([x, y]) => new Vector2(x, y)))));
            const group = new Group();
            group.position.z = i * 46;
            group.add(mesh);
            group.updateMatrixWorld();
            return { mesh, facility: i === 0 ? record("assembly", "", 4, name).room : undefined };
        });
        const ray = new Raycaster(new Vector3(500, 450, 100), new Vector3(0, 0, -1));
        assert.equal(pickMapRoom(ray, contours), undefined);
        contours[1].mesh.parent!.visible = false;
        assert.equal(pickMapRoom(ray, contours)?.facility?.id, "assembly");
    });

    await t.test("saved type filters use Facilities codes on the list and the map", async () => {
        const { useRoomFilter } = await vite.ssrLoadModule("/src/widgets/facilities/room-filter.ts");
        function Filter() {
            const { search, floors, typeCodes } = useRoomFilter();
            return [search, floors.join(","), typeCodes.join(",")].join("|");
        }
        for (const type of ["3", "laboratory"]) {
            const html = renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: [`/?q=Акустика&floor=2&type=${type}`] },
                createElement(Filter)));
            assert.equal(html, "Акустика|2|laboratory");
        }
    });

    await t.test("the laboratory filter includes Акустика 210А, two 205 contours count once", async () => {
        const { filterInfrastructureMap } =
            await vite.ssrLoadModule("/src/widgets/infrastructure/infrastructure-map.model.ts") as typeof InfrastructureMap;
        const lab = record("b", "210А", 2, "Акустика");
        lab.room!.typeCode = "laboratory";
        const rooms = mapRooms([record("a", "205", 2), lab, record("other", "999", 2, "Акустика")], site, plan.floors);
        const filter = { search: "АКУСТИКА", typeCodes: ["laboratory"], floors: [2] };
        const result = filterInfrastructureMap(plan.floors, rooms, filter);
        assert.deepEqual([...result.highlighted], [mapRoomKey(2, "210А")]);
        assert.equal(result.options[0].value, "b");
        assert.equal(filterInfrastructureMap(plan.floors, rooms, { ...filter, typeCodes: ["office"] }).highlighted.size, 0);
        const shared = filterInfrastructureMap(plan.floors, rooms, { search: "205", floors: [2], typeCodes: [] });
        assert.deepEqual([...shared.highlighted], [mapRoomKey(2, "205")]);
        assert.equal(shared.options.length, 1);
    });

    await t.test("all 207 SQL keys correspond to 208 eligible contours, excluding unnamed shapes and common areas", () => {
        const sql = readFileSync(new URL("../../api/migrations/infrastructure/20261019100000_infrastructure_building1_seed.sql", import.meta.url), "utf8");
        const rows = [...sql.matchAll(/\('([^']+)', '[^']+', (\d+), (NULL|\d+), \d+\)/gu)]
            .map(([, title, floor, number], i) => record(String(i), number === "NULL" ? "" : title.replace(/^ауд\. /u, ""), Number(floor), title));
        assert.equal(rows.length, 207);
        const rooms = mapRooms(rows, site, plan.floors);
        assert.equal(rooms.size, 207);
        assert.deepEqual(plan.floors.map(({ floor, rooms: shapes }) => {
            const eligible = shapes.map(planRoomLabel).filter(Boolean);
            const ids = eligible.map(label => rooms.get(mapRoomKey(floor, label))?.id).filter(Boolean);
            return [eligible.length, ids.length, new Set(ids).size, shapes.length - eligible.length];
        }), [[39, 39, 39, 35], [50, 50, 49, 26], [57, 57, 57, 28], [33, 33, 33, 20], [29, 29, 29, 24]]);
    });
});
