import assert from "node:assert/strict";
import test from "node:test";
import { placementCellLabel, placementDateGroups, placementReasons } from "../src/widgets/schedula/schedula-placement.utils.ts";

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
