import assert from "node:assert/strict";
import test from "node:test";
import type { RoomRecord, Site } from "@fesmu/contract/facilities/service/room.service_pb";
import { buildHallOptions, buildMonthWeeks, buildRoomOptions } from "../src/widgets/schedule/schedule_hall/schedule_hall.utils.ts";

test("linking and booking distinguish identical rooms and keep building separate for filters", () => {
    const sites = [{ id: "a", name: "Корпус 1" }, { id: "b", name: "Корпус 2" }, { id: "c", archived: true }] as Site[];
    const room = (id: string, siteId: string, floor?: number, bookable = true) => ({
        room: { id, siteId, floor, roomNumber: "205", name: "Оптика", capacity: 24, location: "Адрес", profile: { bookable } },
    } as RoomRecord);
    const records = [
        room("a205", "a", 2), room("b205", "b", 0), room("c205", "c"), room("missing", "unknown"),
        room("disabled", "a", 4, false), { ...room("archived", "b"), archived: true },
    ];
    const options = buildRoomOptions(records, sites, []);
    assert.deepEqual(options, [
        { id: "a205", label: "Корпус 1 · 2 эт. · 205 · Оптика · 24 места" },
        { id: "b205", label: "Корпус 2 · 0 эт. · 205 · Оптика · 24 места" },
    ]);
    const halls = records.slice(0, 2).map(({ room }, i) => ({
        ...room!, id: String(i + 1), roomId: room!.id, building: sites[i].name, tone: "sky" as const,
    }));
    assert.deepEqual(buildRoomOptions(records, sites, [halls[0]]), options.slice(1));
    assert.deepEqual(buildRoomOptions([room("external", "")], sites, []), [
        { id: "external", label: "Адрес · 205 · Оптика · 24 места" },
    ]);
    const bookings = buildHallOptions(halls);
    assert.deepEqual(bookings.map(o => o.label), options.map(o => o.label));
    assert.deepEqual(bookings.map(o => o.hall.building), ["Корпус 1", "Корпус 2"]);
    assert.deepEqual(bookings.map(o => o.buildingLabel), ["Корпус 1", "Корпус 2"]);
    assert.deepEqual(bookings.map(o => o.value), ["1", "2"]);
});

const sites = ["r3-east", "r3-west"].map((id, i) => ({
    id, name: "Учебный корпус", address: `ул. Учебная, ${33 + i}`,
})) as Site[];
const records = sites.map(site => ({
    room: { id: site.id + "-304", siteId: site.id, floor: 1, roomNumber: "304", name: "Практикум", capacity: 45, profile: { bookable: true } },
})) as RoomRecord[];
const halls = records.map(({ room }, i) => ({
    ...room!, id: String(i + 5), roomId: room!.id, building: sites[i].name, tone: "sky" as const,
}));

test("namesake sites retain their addresses with only one room returned or still unlinked", () => {
    const options = buildRoomOptions(records, sites, []);
    assert.deepEqual(options, sites.map(({ id, address }) => ({
        id: id + "-304", label: `Учебный корпус · ${address} · 1 эт. · 304 · Практикум · 45 мест`,
    })));
    assert.deepEqual(buildRoomOptions(records, sites, [halls[0]]), options.slice(1));
    assert.deepEqual(buildRoomOptions(records.slice(1), sites, []), options.slice(1));
    const publicHalls = halls.map((hall, i) => ({ ...hall, building: hall.building + " · " + sites[i].address }));
    assert.deepEqual(buildHallOptions(publicHalls).map(o => o.label), options.map(o => o.label));
    assert.equal(buildHallOptions(publicHalls.slice(1))[0].title, "Учебный корпус · ул. Учебная, 34 · 1 эт. · 304 · Практикум");
});

test("identical addresses use administrative codes and only public hall IDs in booking", () => {
    const same = sites.map(site => ({ ...site, address: sites[0].address }));
    const options = buildRoomOptions(records, same, []);
    for (const [i, option] of options.entries()) assert.ok(option.label.includes(sites[i].id));
    assert.deepEqual(buildRoomOptions(records, same, [halls[0]]), options.slice(1));
    const publicOptions = buildHallOptions(halls);
    assert.deepEqual(publicOptions.map(o => o.label), ["5", "6"].map(id =>
        `Учебный корпус · 1 эт. · 304 · Практикум · 45 мест · зал №${id}`));
    assert.deepEqual(publicOptions.map(o => o.buildingLabel), ["Учебный корпус · зал №5", "Учебный корпус · зал №6"]);
    assert.deepEqual(publicOptions.map(o => o.title), publicOptions.map(o => o.label));
    assert.deepEqual(buildHallOptions([...halls].reverse()).reverse(), publicOptions);
});

test("identical standalone rooms keep administrative IDs even after the first link", () => {
    const external = records.map(({ room }) => ({ room: { ...room!, siteId: "", location: "ул. Учебная, 33" } })) as RoomRecord[];
    const [remaining] = buildRoomOptions(external, [], [halls[0]]);
    assert.equal(remaining.label, "ул. Учебная, 33 · 1 эт. · 304 · Практикум · 45 мест · r3-west-304");
});

test("filtering the calendar keeps the public hall number on matching events", () => {
    const events = halls.map(({ id }) => ({
        hallId: id, id, date: "2026-12-23", timeStart: "16:00", timeEnd: "17:00", title: "Занято", status: "approved" as const,
    }));
    const weeks = buildMonthWeeks({ year: 2026, month: 11 }, events, halls, { hallId: "6" }, "2026-12-23");
    const names = weeks.flatMap(week => week.days.flatMap(day => day.events.map(event => event.hallName)));
    assert.deepEqual(names, ["Учебный корпус · 1 эт. · 304 · Практикум · 45 мест · зал №6"]);
});
