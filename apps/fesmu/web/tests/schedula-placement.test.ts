import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { placementCellLabel, placementDateGroups, placementReasons, selectedPlacementDates } from "../src/widgets/schedula/schedula-placement.utils.ts";

test("room conflicts share lesson details and keep bookings and unknown reasons separate", () => {
    const lesson = "Практикум — биохимия · 101/1 · 08:30–10:10";
    const teacher = "Преподаватель уже занят — " + lesson;
    const room = "Площадка уже занята — " + lesson;
    const booking = "На это время есть бронь — " + lesson;
    const other = "Другая причина — подробности";
    assert.equal(placementCellLabel([teacher, room, booking, other]), "Аудитория занята +3");
    assert.deepEqual(placementReasons([teacher, room, booking, other]), [
        { titles: ["Преподаватель занят", "Аудитория занята"], detail: lesson },
        { titles: ["Аудитория забронирована"], detail: lesson },
        { titles: [], detail: other },
    ]);
    assert.equal(placementCellLabel([other]), "Недоступно · 1");
});

test("room requirements and travel warnings retain the values returned by the service", () => {
    assert.deepEqual(placementReasons(["Участников 36, мест 30", "Нет оборудования «экран — большой»",
        "Переход не проверен: между площадками не указан норматив, доступно 15 мин — Биология · 101 · 12:00–13:40"]), [
        { titles: ["Не хватает мест"], detail: "Участников 36, мест 30" },
        { titles: ["Нет оборудования"], detail: "экран — большой" },
        { titles: ["Не задан норматив перехода"], detail: "доступно 15 мин — Биология · 101 · 12:00–13:40" },
    ]);
});

test("series dates share only identical blockers and warnings, with selectable dates first", () => {
    const groups = placementDateGroups([
        { date: "2026-12-01", blockers: ["a", "b"], warnings: ["w"] },
        { date: "2026-12-08", blockers: [], warnings: ["w"] },
        { date: "2026-12-15", blockers: ["b", "a"], warnings: ["w"] },
        { date: "2026-12-22", blockers: ["a", "b"], warnings: [] },
        { date: "2026-12-29", blockers: [], warnings: [] },
    ]);
    assert.deepEqual(groups, [
        { dates: ["2026-12-08"], blockers: [], warnings: ["w"] },
        { dates: ["2026-12-29"], blockers: [], warnings: [] },
        { dates: ["2026-12-01", "2026-12-15"], blockers: ["a", "b"], warnings: ["w"] },
        { dates: ["2026-12-22"], blockers: ["a", "b"], warnings: [] },
    ]);
});

test("placement preview groups identical gaps by audience and teaching-week parity", async (t) => {
    const vite = await createServer({ root: fileURLToPath(new URL("../", import.meta.url)), server: { middlewareMode: true, ws: false }, optimizeDeps: { noDiscovery: true } });
    t.after(() => vite.close());
    const { placementGapRows } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-planner.utils.ts");
    const dates = ["2026-11-30", "2026-12-07", "2026-12-14", "2026-12-21"];
    const gaps = dates.flatMap((date, index) => [
        { date, audience: "115-ЛД", after: 35 },
        { date, audience: "116-ЛД", before: [10, 15, 10, 20][index] },
    ]);
    gaps.push({ date: dates[3], audience: "117-ЛД", before: 0 });
    const rows = placementGapRows(gaps, "2026-09-01").map(({ label, gap }: { label: string; gap: typeof gaps[number] }) => [label, gap]);

    assert.deepEqual(rows, [
        ["Все недели", gaps[0]],
        ["Чётные недели", gaps[1]],
        ["пн, 7 дек", gaps[3]],
        ["пн, 21 дек", gaps[7]],
        ["пн, 21 дек", gaps[8]],
    ]);
    assert.equal(placementGapRows([gaps[3], { ...gaps[7], before: 15 }], "2026-09-01")[0].label, "Нечётные недели");
    assert.deepEqual(placementGapRows([], "2026-09-01"), []);
});

test("group placement defaults to the earliest free dates within the budget and keeps manual choices", () => {
    const dates = ["2026-11-02", "2026-11-09", "2026-11-16", "2026-11-23", "2026-11-30", "2026-12-07", "2026-12-14"];
    const blocked = { [dates[1]]: "Группа занята" };
    assert.deepEqual(selectedPlacementDates(dates, {}, 4), dates.slice(0, 4));
    assert.deepEqual(selectedPlacementDates(dates, blocked, 4), [dates[0], ...dates.slice(2, 5)]);
    assert.deepEqual(selectedPlacementDates(dates, blocked, 4, [dates[6], dates[1], dates[3]]), [dates[3], dates[6]]);
    assert.deepEqual(selectedPlacementDates(dates, {}, 4, []), []);
    assert.deepEqual(selectedPlacementDates(dates, {}, 0), []);
});
