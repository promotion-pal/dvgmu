import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import type { RoomDepartments, RoomRecord, RoomPurpose, Site } from "@fesmu/contract/facilities/service/room.service_pb";
import type * as RoomImportModel from "../src/widgets/facilities/room-import.model.ts";
import type * as RoomDetailsUI from "../src/widgets/facilities/room-details.ui.tsx";
import type { RoomSource } from "../src/widgets/facilities/room-import.model.ts";
import { siteLabels } from "../src/widgets/facilities/site-labels.ts";

const column = (values: Partial<RoomSource>) => ({
    source: "Корпус 2!A3", address: "", site: "Корпус №2", name: "", number: "201", department: "Кафедра химии",
    capacityText: "", clinical: false, kind: "", ...values,
});
const site = (id: string, name: string, address = "") => ({ id, name, address, clinical: false, archived: false } as Site);
const room = (id: string, siteId: string, values: { roomNumber?: string; location?: string; name?: string; archived?: boolean } = {}) =>
    ({ archived: values.archived ?? false, room: { id, siteId, roomNumber: values.roomNumber ?? "201", location: values.location,
        name: values.name ?? "Аудитория №201", purpose: 1 as RoomPurpose } } as RoomRecord);

test("the directory matches imported room columns using the confirmed physical place", async t => {
    const vite = await createServer({
        root: fileURLToPath(new URL("../", import.meta.url)), ssr: { noExternal: ["@fesmu/contract"] },
        optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, ws: false },
    });
    t.after(() => vite.close());
    const { groupRooms, importSiteLabel, locationKey, matchRoom, numberKey, proposedSite, roomAction, roomTitle, unavailableRoom } =
        (await vite.ssrLoadModule("/src/widgets/facilities/room-import.model.ts")) as typeof RoomImportModel;

    await t.test("an incomplete room does not imply non-teaching use or university ownership", async () => {
        const { RoomDetails } = await vite.ssrLoadModule("/src/widgets/facilities/room-details.ui.tsx") as typeof RoomDetailsUI;
        const entry = room("legacy", "first");
        const details = entry.room!;
        details.purpose = 0;
        details.ownership = 0;
        details.equipment = [];
        details.closures = [];
        assert.equal(unavailableRoom(entry), "Назначение помещения не уточнено");
        const html = renderToStaticMarkup(createElement(RoomDetails, { room: details, site: site("first", "Корпус") }));
        assert.match(html, /Назначение не уточнено · Принадлежность не уточнена/);
        assert.doesNotMatch(html, /Неучебное|ДВГМУ/);
    });

    await t.test("the same room number in different buildings stays separate while repeated columns combine", () => {
        const first = column({ capacity: 12 });
        const third = column({ site: "Корпус №3", source: "Корпус 3!B3" });
        const repeated = column({ site: "учебный корпус 2", address: "Адрес 2", source: "Комп. классы!B3", kind: "computer", capacity: 14 });
        const result = groupRooms([first, third, repeated], {
            [locationKey(first)]: "building-2", [locationKey(repeated)]: "building-2", [locationKey(third)]: "building-3",
        });
        assert.equal(result.length, 2);
        assert.notEqual(result[0].id, result[1].id);
        assert.deepEqual(result[0].capacities, [12, 14]);
        assert.deepEqual(result[0].columns.map(item => item.source), ["Корпус 2!A3", "Комп. классы!B3"]);
        assert.notEqual(locationKey(first), locationKey({ ...first, clinical: true }));
    });

    await t.test("preview titles identify mapped sites even with a single matching 304 and retain the original cell", () => {
        const sites = [
            site("r3-east", "Учебный корпус", "ул. Учебная, 33"), site("r3-west", "Учебный корпус", "ул. Учебная, 34"),
            site("r3-a", "Лабораторный корпус", "ул. Учебная, 37"), site("r3-b", "Лабораторный корпус", "ул. Учебная, 37"),
            site("r3-north", "Северный корпус", "ул. Учебная, 35"),
        ];
        const labels = siteLabels(sites);
        const source = column({ source: "корпус 2 (УНИ-СТОМ)!C3", number: "304", address: "ул. Примерная, 1" });
        assert.deepEqual(sites.map(target => {
            const [row] = groupRooms([source], { [locationKey(source)]: target.id });
            const id = target.id + "-304";
            const rooms = [room(id, target.id, { roomNumber: "304", name: "Практикум" })];
            const preview = roomAction(row, { department: 42 }, target, rooms, [], true);
            assert.equal(preview.action, "attach");
            assert.equal(preview.roomId, id);
            assert.equal(row.columns[0].source, "корпус 2 (УНИ-СТОМ)!C3");
            const matched = preview.record!.room!;
            return roomTitle(matched.name, matched.roomNumber, importSiteLabel(target, labels, row.columns[0]));
        }), [
            "Учебный корпус · ул. Учебная, 33 · ауд. 304 · Практикум",
            "Учебный корпус · ул. Учебная, 34 · ауд. 304 · Практикум",
            "Лабораторный корпус · ул. Учебная, 37 · r3-a · ауд. 304 · Практикум",
            "Лабораторный корпус · ул. Учебная, 37 · r3-b · ауд. 304 · Практикум",
            "Северный корпус · ауд. 304 · Практикум",
        ]);
        assert.equal(importSiteLabel(undefined, labels, source), "ул. Примерная, 1");
    });

    await t.test("closed searchable mappings wrap the destination and preserve short unique labels", async () => {
        const { CommonFilterSelect } = await vite.ssrLoadModule("/src/shared/components/filter/filter-controls.tsx");
        const options = [
            { value: "r3-b", label: "Лабораторный корпус · ул. Учебная, 37 · r3-b" },
            { value: "r3-north", label: "Северный корпус · ул. Учебная, 35", selectedLabel: "Северный корпус" },
        ];
        const render = (value: string) => renderToStaticMarkup(createElement(CommonFilterSelect, {
            label: "Корпус №2", searchable: true, wrap: true, options, value, onChange() {},
        }));
        const mapped = render("r3-b");
        assert.ok(mapped.includes(`>${options[0].label}</span>`));
        assert.doesNotMatch(mapped, /truncate/);
        assert.match(render("r3-north"), />Северный корпус<\/span>/u);
    });

    await t.test("room identity follows Facilities normalization without folding distinct characters", () => {
        for (const number of [" № 201А\u00a0", "no. 201а", "NO201А"]) assert.equal(numberKey(number), "201а");
        assert.equal(numberKey("Б-Ё"), "б-е");
        assert.notEqual(numberKey("№Б"), numberKey("Б"));
        assert.notEqual(numberKey("２０１"), numberKey("201"));
        const separate = site("", "", "ул. Мира, 2");
        const other = room("other", "", { location: "ул. Мира, ２" });
        assert.deepEqual(matchRoom([other], separate, "201", "").exact, []);
    });

    await t.test("saving a preview requires the same active site and a compatible type", () => {
        const original = site("building-2", "Корпус №2", "Адрес 2");
        const [row] = groupRooms([column({ department: "" })], {});
        const check = (current: Site) => roomAction(row, {}, current, [], [], true, original).action;
        assert.equal(check({ ...original }), "create");
        assert.equal(check({ ...original, address: "Новый адрес" }), undefined);
        assert.equal(check({ ...original, name: "Другой корпус" }), undefined);
        assert.equal(check({ ...original, archived: true }), undefined);
        const clinical = { ...original, clinical: true };
        assert.equal(check(clinical), undefined);
        assert.equal(roomAction(row, {}, clinical, [], [], true).action, undefined);
        const mixed = { ...row, columns: [...row.columns, column({ clinical: true })] };
        assert.equal(roomAction(mixed, {}, original, [], [], true).action, undefined);
    });

    await t.test("a conflicting site address blocks a name-only suggestion", () => {
        const sites = [site("building-2", "Учебный корпус №2", "Адрес 2"), site("building-3", "Корпус №3", "Адрес 3")];
        assert.equal(proposedSite(column({}), sites), "building-2");
        assert.equal(proposedSite(column({ address: "Другой адрес" }), sites), "");
        assert.equal(proposedSite(column({ site: "Корпус №2", address: "АДРЕС 3" }), sites), "");
        assert.equal(proposedSite(column({ site: "Совместный корпус", address: "АДРЕС 3" }), sites), "");
        assert.equal(proposedSite(column({ site: "", address: "АДРЕС 3" }), sites), "building-3");
    });

    await t.test("matching keeps IDs, finds legacy rows only within the selected building, and excludes archived writes", () => {
        const second = site("building-2", "Корпус №2");
        const third = site("building-3", "Корпус №3");
        const rows = [room("legacy", second.id, { roomNumber: "" }), room("current", third.id, { archived: true })];
        assert.deepEqual(matchRoom(rows, second, "201", "Аудитория №201").legacy.map(item => item.room?.id), ["legacy"]);
        assert.deepEqual(matchRoom(rows, third, "201", "Аудитория №201").exact.map(item => item.room?.id), ["current"]);
        assert.equal(unavailableRoom(rows[1]), "Помещение в архиве");
        assert.equal(roomTitle("ауд. 201", "201", second.name), "Корпус №2 · ауд. 201");
        assert.equal(roomTitle("Аудитория №201", "201", second.name), "Корпус №2 · ауд. 201");
        assert.equal(roomTitle("Аудитория №201", "201", third.name), "Корпус №3 · ауд. 201");
    });

    await t.test("separate rooms match a confirmed address and the number", () => {
        const separate = site("", "", "ул. Мира, 2");
        const rows = [room("other-address", "", { location: "ул. Мира, 3" }), room("match", "", { location: "УЛ.  МИРА, 2" }),
            room("other-number", "", { location: "ул. Мира, 2", roomNumber: "202" }), room("building", "site", { location: "ул. Мира, 2" })];
        assert.deepEqual(matchRoom(rows, separate, "201", "Аудитория №201").exact.map(item => item.room?.id), ["match"]);
        assert.equal(roomTitle("Аудитория №201", "201", importSiteLabel(separate, new Map(), column({}))), "ул. Мира, 2 · ауд. 201");
    });

    await t.test("missing creation rights or an existing owner restrict the import action", () => {
        const second = site("building-2", "Корпус №2");
        const [row] = groupRooms([column({})], {});
        const existing = room("room-201", second.id);
        assert.equal(roomAction(row, { department: 2 }, second, [], [], false).action, undefined);
        assert.equal(roomAction(row, { department: 2 }, second, [existing], [], false).action, "attach");
        existing.room!.departments = { ids: [3] } as RoomDepartments;
        const conflict = roomAction(row, { department: 2 }, second, [existing], [], true);
        assert.equal(conflict.action, undefined);
        assert.match(conflict.status, /Текущая привязка/u);
    });

    await t.test("a shared column against a department assignment and ambiguous capacity require confirmation", () => {
        const second = site("building-2", "Корпус №2");
        const shared = column({ source: "Межкафедральные!B3", kind: "shared", department: "", capacity: 12 });
        const [row] = groupRooms([column({ capacity: 16 }), shared], {});
        assert.equal(roomAction(row, {}, second, [], [], true).status, "Подтвердите кафедру");
        assert.equal(roomAction(row, { department: 0 }, second, [], [], true).status, "Подтвердите вместимость");
        assert.equal(roomAction(row, { department: 0, capacity: "" }, second, [], [], true).action, "create");
        assert.equal(roomAction(row, { department: 0, capacity: "0" }, second, [], [], true).action, undefined);
    });
});
