import assert from "node:assert/strict";
import test from "node:test";
import { create, toJson } from "@bufbuild/protobuf";
import { Code } from "@connectrpc/connect";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { createSchedulaServer } from "./schedula-vite.ts";
import type { CycleTimingPlan } from "../src/widgets/schedula/schedula-cycles.utils.ts";
import { customPlacementStart, placementReasons, selectedPlacementDates, shouldRefreshPlacement } from "../src/widgets/schedula/schedula-placement.utils.ts";

const vite = await createSchedulaServer();

test("the placement preview reloads after the selected hall is no longer allowed", () => {
    assert.equal(shouldRefreshPlacement(Code.InvalidArgument, "hall"), true);
    assert.equal(shouldRefreshPlacement(Code.InvalidArgument), false);
    assert.equal(shouldRefreshPlacement(Code.FailedPrecondition), true);
    assert.equal(shouldRefreshPlacement(Code.Unavailable, "hall"), false);
});

test("non-desktop planning routes keep navigation and selected workload without editing controls", async () => {
    const vite = await createSchedulaServer([{ name: "planner-access", enforce: "pre", transform(_, id) {
        if (id.endsWith("/schedula-planner.fn.ts")) return `
            import { schedulaClient } from "./schedula.api";
            export const usePlannerQuery = method => method === schedulaClient.scheduleFetch
                ? { data: { canEdit: true, canReviewChanges: true, assignmentDepartments: [30], cycleDepartments: [30] } } : undefined;
        `;
    } }]);
    const { SchedulaPlanner } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-planner.ui.tsx");
    const render = (stage: string, tab: string) => renderToStaticMarkup(createElement(MemoryRouter, {
        initialEntries: [`/lk/schedula/planner?stage=${stage}&tab=${tab}&workload=term&workloadItem=load`],
    }, createElement(SchedulaPlanner)));
    for (const [stage, tab] of [["education", ""], ["education", "cycles"], ["department", ""], ["department", "makeups"], ["department", "transfers"]]) {
        const html = render(stage, tab);
        assert.match(html, /К календарю/);
        assert.match(html, /откройте этот раздел на компьютере/);
        assert.doesNotMatch(html, /<(button|input|select|textarea|form)\b/);
    }
    const { SchedulaWorkload } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-workload.ui.tsx");
    const { SchedulaTerms } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-terms.ui.tsx");
    const { useUserProvider } = await vite.ssrLoadModule("/src/features/provider/user.provider.ts");
    useUserProvider.setState({ user: { roles: [], permissions: ["schedule_drafts.post", "schedule_catalog.post"] } });
    for (const path of ["workload", "workload/subjects", "terms"]) {
        const html = renderToStaticMarkup(createElement(MemoryRouter, {
            initialEntries: [`/lk/schedula/${path}?workload=term`],
        }, createElement(path === "terms" ? SchedulaTerms : SchedulaWorkload)));
        assert.match(html, /К шахматке/);
        assert.match(html, /откройте этот раздел на компьютере/);
        assert.doesNotMatch(html, /<(button|input|select|textarea|form)\b/);
    }
    const department = render("department", "cycles");
    assert.match(department, /aria-current="page"[^>]+>Циклы<\/a>/);
    assert.match(department, /href="\/lk\/schedula\/planner\?stage=education&amp;workload=term&amp;workloadItem=load"[^>]*>К сетке отдела<\/a>/);
    const office = render("education", "transfers");
    assert.match(office, /aria-current="page"[^>]+>Заявки на перенос<\/a>/);
    assert.match(office, /href="\/lk\/schedula\/planner\?stage=department&amp;workload=term&amp;workloadItem=load"[^>]*>К назначениям кафедры<\/a>/);
});

test("room conflicts share lesson details and keep bookings and unknown reasons separate", () => {
    const lesson = "Практикум — биохимия · 101/1 · 08:30–10:10";
    const teacher = "Преподаватель уже занят — " + lesson;
    const room = "Площадка уже занята — " + lesson;
    const booking = "На это время есть бронь — " + lesson;
    const other = "Другая причина — подробности";
    assert.deepEqual(placementReasons([teacher, room, booking, other]), [
        { titles: ["Преподаватель занят", "Аудитория занята"], detail: lesson },
        { titles: ["Аудитория забронирована"], detail: lesson },
        { titles: [], detail: other },
    ]);
});

test("room requirements and insufficient travel time retain the values returned by the service", () => {
    const travel = "На переход 15 мин, требуется 20 мин — Биология · группа 101 · 12:00–13:40";
    assert.deepEqual(placementReasons(["Участников 36, мест 30", "Нет оборудования «экран — большой»", travel]), [
        { titles: ["Не хватает мест"], detail: "Участников 36, мест 30" },
        { titles: ["Нет оборудования"], detail: "экран — большой" },
        { titles: ["Мало времени на переход"], detail: travel },
    ]);
});

test("room warnings combine matching dates and hall blockers stay visible on their own dates", async () => {
    const { SchedulaHallIssues, SchedulaPlacementIssues } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-issues.ui.tsx");
    const repeated = renderToStaticMarkup(createElement(SchedulaPlacementIssues, { warnings: [
        "12.10 · Аудитория 1 · 14 / 20 мест", "19.10 · Аудитория 1 · 14 / 20 мест", "26.10 · Аудитория 1 · 17 / 20 мест",
    ] }));
    assert.match(repeated, /12\.10, 19\.10 · Аудитория 1 · 14 \/ 20 мест/);
    assert.match(repeated, /26\.10 · Аудитория 1 · 17 \/ 20 мест/);
    const free = { date: "2026-10-12", blockers: [] };
    const blocked = { date: "2026-10-19", blockers: ["Участников 36, мест 30", "На переход 15 мин, требуется 20 мин"] };
    const hall = renderToStaticMarkup(createElement(SchedulaHallIssues, { dates: [free, blocked] }));
    assert.doesNotMatch(hall, /12 окт|<details/);
    assert.match(hall, /19 окт · Не хватает мест · Участников 36, мест 30/);
    assert.match(hall, /Мало времени на переход · На переход 15 мин, требуется 20 мин/);
});

test("placement preview groups identical gaps by audience and teaching-week parity", async () => {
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

test("removal warnings use assignments on the dates being removed", async () => {
    const { removalAssignmentWarning } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-planner.utils.ts");
    const empty = { assignedInstructors: [], roomAllocations: [] };
    const instructor = { ...empty, assignedInstructors: [{ id: "teacher" }] };
    const room = { ...empty, roomAllocations: [{ room: { id: "room" } }] };

    assert.equal(removalAssignmentWarning([empty]), undefined);
    assert.match(removalAssignmentWarning([instructor]), /Уже назначен преподаватель\./);
    assert.match(removalAssignmentWarning([room]), /Уже назначена аудитория\./);
    assert.match(removalAssignmentWarning([empty, { ...room, details: { instructorId: "teacher" } }]), /преподаватель и аудитория/);
    assert.equal(removalAssignmentWarning([{ ...empty, room: { id: "online", remote: true } }]), undefined);
});

test("a custom start is offered only when the entire lesson fits in the teaching day", () => {
    assert.equal(customPlacementStart(undefined, 100).start, undefined);
    assert.equal(customPlacementStart(419, 100).start, undefined);
    assert.equal(customPlacementStart(420, 100).start, 420);
    assert.equal(customPlacementStart(510, 100).start, 510);
    assert.equal(customPlacementStart(20 * 60 + 20, 100).start, 20 * 60 + 20);
    assert.equal(customPlacementStart(20 * 60 + 21, 100).start, undefined);
    assert.equal(customPlacementStart(20 * 60 + 21, 45).start, 20 * 60 + 21);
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

test("cycle group selection combines separate workload positions and explains incompatible groups", async () => {
    const { availableCycleWorkload, cycleWorkloadKey, cycleGroupBlocker } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-cycles.utils.ts");
    const { EventType } = await vite.ssrLoadModule("@fesmu/contract/schedula/enum/schedule.enum_pb");
    const row = {
        id: "load-412", termId: "semester", subjectId: "therapy", departmentId: 10, type: EventType.CYCLE, coursePlanId: "plan-a", disciplineId: "line-a",
        audiences: [{ group: "412", subgroup: "" }], plannedHours: 9, hoursPerClass: 3, draftHours: 1, publishedHours: 0,
        dateFrom: "2026-12-01", dateTo: "2026-12-26",
    };
    const second = { ...row, id: "load-411", coursePlanId: "plan-b", disciplineId: "line-b", audiences: [{ group: "411", subgroup: "" }] };
    const third = { ...row, id: "load-406", coursePlanId: "", disciplineId: "", audiences: [{ group: "406", subgroup: "" }] };
    const differentPlan = { ...row, id: "other-plan", plannedHours: 10, draftHours: 2 };
    const differentDay = { ...row, id: "other-day", hoursPerClass: 4 };
    const differentRemaining = { ...row, id: "other-remaining", draftHours: 2 };
    const completed = { ...row, id: "completed", publishedHours: 8 };
    const items = [row, second, third, differentPlan, differentDay, differentRemaining, completed];

    assert.equal(cycleWorkloadKey(row), cycleWorkloadKey(second));
    assert.notEqual(cycleWorkloadKey(row), cycleWorkloadKey({ ...second, subjectId: "biology" }));
    assert.notEqual(cycleWorkloadKey(row), cycleWorkloadKey({ ...second, departmentId: 20 }));
    assert.notEqual(cycleWorkloadKey(row), cycleWorkloadKey({ ...second, type: EventType.CLINICAL_CYCLE }));
    assert.deepEqual([...availableCycleWorkload(items, new Set()).values()], [[row, second, third], [differentPlan], [differentDay], [differentRemaining]]);
    assert.deepEqual([...availableCycleWorkload(items, new Set([row.id, second.id])).values()], [[third], [differentPlan], [differentDay], [differentRemaining]]);
    assert.equal(cycleGroupBlocker(second, [row]), "");
    assert.equal(cycleGroupBlocker(completed, []), "Распределено");
    assert.equal(cycleGroupBlocker({ ...second, draftHours: 2 }, [row]), "Другой остаток часов");
    assert.equal(cycleGroupBlocker({ ...second, audiences: [{ group: "412", subgroup: "А" }] }, [row]), "Группа уже выбрана");
    assert.equal(cycleGroupBlocker({ ...second, dateFrom: "2026-12-27", dateTo: "2026-12-31" }, [row]), "Периоды нагрузки не пересекаются");
});

test("cycle start options fit all selected groups across the full workload period", async () => {
    const { availableCycleStarts, cycleDates } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-cycles.utils.ts");
    const first = { id: "load-401", dateFrom: "2026-12-30", dateTo: "2027-01-08", plannedHours: 9, draftHours: 0, publishedHours: 0 };
    const second = { ...first, id: "load-402", dateFrom: "2026-12-31" };
    const third = { ...second, id: "load-403", dateTo: "2027-01-07" };
    const blockedDays = new Map([[first.id, "2027-01-04"], [second.id, "2027-01-08"], [third.id, "2027-01-07"]]);
    const holidays = new Set(["2027-01-01"]);
    const plan: CycleTimingPlan = { date: "", hoursPerDay: 4, startMinute: 510, overrides: [] };
    const starts = (items: typeof first[], timing = plan) =>
        availableCycleStarts(items, timing, holidays, (item: typeof first, date: string) => blockedDays.get(item.id) === date, 0);

    const single = starts([first]);
    assert.deepEqual(single, ["2026-12-30", "2027-01-05", "2027-01-06"]);
    assert.deepEqual(cycleDates(first, 9, { ...plan, date: single[0] }, holidays).days.map(({ date, hours }: { date: string; hours: number }) => [date, hours]), [
        ["2026-12-30", 4], ["2026-12-31", 4], ["2027-01-02", 1],
    ]);
    assert.deepEqual(starts([first, second]), ["2027-01-05"]);
    const shorter = { ...second, dateTo: "2027-01-06" };
    assert.deepEqual(starts([first, shorter]), []);
    assert.deepEqual(starts([first, { ...shorter, plannedHours: 4 }]), ["2027-01-05", "2027-01-06"]);
    assert.deepEqual(starts([first, second, third]), []);
    assert.deepEqual(starts([]), []);
    assert.deepEqual(starts([first, second], { ...plan, hoursPerDay: 17 }), []);
    assert.deepEqual(starts([first, second], {
        ...plan, date: "2026-12-31", overrides: [{ date: "2026-12-31", hours: 5 }],
    }), ["2026-12-31", "2027-01-05"]);
});

test("a fixed cycle reserves the full interval and charges only the academic hours of each day", async () => {
    const { savedCycleDays, cycleDates, cyclePlanAt, cycleScheduleInput, availableCycleStarts } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-cycles.utils.ts");
    const item = { dateFrom: "2026-12-07", dateTo: "2026-12-12", plannedHours: 10, draftHours: 10, publishedHours: 0 };
    const dates = [item.dateFrom, "2026-12-10"];
    const schedule = { date: item.dateFrom, dates, hoursPerDay: 6, startMinute: 540,
        overrides: [{ date: dates[1], hours: 6 }, { date: dates[0], hours: 4 }] };
    const days = dates.map(date => ({ event: { details: { date, startMinute: 540, durationMinutes: 300 } } }));
    const { placedHours, fixedDuration, days: saved } = savedCycleDays({ schedule, days });
    assert.equal(fixedDuration, 300);
    assert.equal(placedHours, 10);
    assert.deepEqual(saved.map((d: { hours: number }) => d.hours), [4, 6]);
    const plan = { ...schedule, fixedDuration };
    const preview = (settings: CycleTimingPlan) => cycleDates(item, placedHours, settings, new Set());
    assert.deepEqual(preview(plan).days, [{ date: dates[0], hours: 4, start: 540 }, { date: dates[1], hours: 6, start: 540 }]);
    assert.ok(preview({ ...plan, startMinute: 17 * 60 }).fits);
    assert.ok(!preview({ ...plan, startMinute: 17 * 60 + 1 }).fits);
    assert.ok(!preview({ ...plan, hoursPerDay: 7 }).fits);
    assert.ok(!preview({ ...plan, overrides: [{ date: dates[0], hours: 7 }] }).fits);
    assert.deepEqual(availableCycleStarts([item], { ...plan, startMinute: 17 * 60 + 1 }, new Set(), () => false, placedHours, schedule), []);
    const moved = cyclePlanAt(plan, "2026-12-08", schedule);
    assert.equal(moved.fixedDuration, 300);
    assert.deepEqual(cycleScheduleInput(cyclePlanAt(moved, schedule.date, schedule)), schedule);
    const ordinary = savedCycleDays({ days: [{ event: { details: { date: dates[0], durationMinutes: 180 } } }] });
    assert.equal(ordinary.fixedDuration, undefined);
    assert.equal(ordinary.placedHours, 4);
});

test("returning to the saved cycle start checks the actual rescheduled days", async () => {
    const { availableCycleStarts, cycleDates, cyclePlanAt } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-cycles.utils.ts");
    const item = { dateFrom: "2026-12-07", dateTo: "2026-12-17", plannedHours: 8, draftHours: 8, publishedHours: 0 };
    const saved: CycleTimingPlan = { date: item.dateFrom, dates: [item.dateFrom, "2026-12-11"], hoursPerDay: 4, startMinute: 510, overrides: [] };
    const alternative = cyclePlanAt(saved, "2026-12-14", saved);
    assert.equal(alternative.dates, undefined);
    const restored = cyclePlanAt(alternative, saved.date, saved);
    assert.deepEqual(cycleDates(item, 8, restored, new Set()).days.map((day: { date: string }) => day.date), saved.dates);
    const starts = (busy: string) => availableCycleStarts([item], alternative, new Set(), (_: unknown, date: string) => date === busy, 8, saved);
    assert.ok(starts("2026-12-08").includes(saved.date));
    assert.ok(!starts("2026-12-11").includes(saved.date));
});

test("joint cycle assignments use actual common dates and peak simultaneous attendance", async () => {
    const { commonCycleDates, peakCycleAttendance } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-cycles.utils.ts");
    const event = (date: string, startMinute: number, expectedAttendance: number) => ({
        details: { date, startMinute, durationMinutes: 180, expectedAttendance },
    });
    const first = event("2026-12-07", 540, 20);
    const second = event("2026-12-07", 600, 12);
    const next = event("2026-12-07", 780, 19);
    const anotherDay = event("2026-12-09", 540, 28);
    const cycle = (...events: ReturnType<typeof event>[]) => ({ days: events.map(event => ({ event })) });

    assert.deepEqual(commonCycleDates([cycle(first, anotherDay), cycle(second)]), ["2026-12-07"]);
    assert.deepEqual(commonCycleDates([cycle(first, anotherDay), cycle(event("2026-12-08", 540, 28))]), []);
    assert.deepEqual(commonCycleDates([cycle(first, anotherDay), cycle(second), cycle(anotherDay)]), []);
    assert.equal(peakCycleAttendance([first, second, next, anotherDay]), 32);
    assert.equal(peakCycleAttendance([second, next]), 19);
    assert.equal(peakCycleAttendance([{ ...first, id: "first" }, { ...second, id: "second" }],
        { first: { expectedAttendance: 16 }, second: { expectedAttendance: 10 } }), 26);
    assert.equal(peakCycleAttendance([first, event("2026-12-07", 600, 0)]), undefined);
});

test("department cycle cards mark missing resources and offer combining after selection", async () => {
    const { SchedulaCycleDepartment } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-cycle-department.ui.tsx");
    const cycle = (id: string, name: string, date: string, confirmed: boolean) => ({
        id, confirmed, days: [{ event: { subject: { name }, details: { date, audiences: [] } } }],
    });
    const render = (confirmed: boolean, selected?: string) => renderToStaticMarkup(createElement(SchedulaCycleDepartment, {
        data: { cycles: [
            cycle("first", "Терапия", "2026-03-24", confirmed),
            cycle("second", "Биология", "2026-03-24", true),
            cycle("third", "История", "2026-03-25", true),
        ], subjects: [] }, term: { id: "term" },
        departmentId: 10, version: 0, params: new URLSearchParams(selected ? { cycle: selected } : {}), update() {}, reload() {},
    }));

    const pending = render(false);
    assert.match(pending, /<button[^>]*>.*<span[^>]*data-variant="destructive"[^>]*>Ресурсы не назначены<\/span><\/button>/);
    assert.doesNotMatch(pending, /<button[^>]*class="[^"]*\bsignal\b/);
    assert.doesNotMatch(pending, /Совместить/);
    const assigned = render(true);
    assert.match(assigned, /Ресурсы назначены/);
    assert.doesNotMatch(assigned, /data-slot="badge"/);
    const selected = render(false, "second");
    const cards = [...selected.matchAll(/<div class="stage-choice cycle-list-card">(.*?)<\/div>/g)].map(match => match[1]);
    assert.equal(cards.length, 3);
    assert.deepEqual(cards.filter(card => card.includes("Совместить")), cards.filter(card => card.includes("Биология")));
    assert.doesNotMatch(render(false, "third"), /Совместить/);
});

test("clinical cycle calendar selects only explicitly linked workloads and keeps subgroup availability separate", async () => {
    const term = { id: "term", name: "Декабрь", dateFrom: "2026-12-07", dateTo: "2026-12-08" };
    const workload = ["1", "2"].map(subgroup => ({
        id: "load-" + subgroup, termId: term.id, type: 4, subjectId: "subject", audiences: [{ group: "401", subgroup, course: 4 }],
        dateFrom: term.dateFrom, dateTo: term.dateTo, plannedHours: 4, hoursPerClass: 4, draftHours: 0, publishedHours: 0,
    }));
    const other = { ...workload[0], id: "other", subjectId: "biology" };
    const data = { terms: [term], subjects: [{ id: "subject", name: "Терапия" }], workload: [other, ...workload], holidays: [], cycles: [] };
    const vite = await createSchedulaServer([{ name: "clinical-cycle-board", enforce: "pre", transform(_, id) {
        if (id.endsWith("/schedula-planner.fn.ts")) return `
            export function usePlannerQuery(_, request) {
                if (!request.batches) return { data: ${JSON.stringify(data)} };
                const busy = { group: "401", title: "Хирургия", date: "2026-12-07", cycleId: "other" };
                return { data: request.batches.map(ids => ids.includes("load-1") ? [busy] : []) };
            }
        `;
    } }]);
    const { SchedulaCycles } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-cycles.ui.tsx");
    const { cycleWorkloadKey } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-cycles.utils.ts");
    const render = (params: Record<string, string>) => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(SchedulaCycles, {
        params: new URLSearchParams(params), allowed: [], canPublish: true, update() {},
    })));
    const grouped = render({ cycleWorkload: cycleWorkloadKey(workload[0]) });
    assert.match(grouped, /<h2>Терапия<\/h2>/);
    for (const html of [render({}), grouped]) {
        assert.doesNotMatch(html, /aria-checked="true"|День цикла/);
        assert.match(html, /<button[^>]*disabled[^>]*>Передать на кафедру<\/button>/);
    }
    assert.match(render({ cycleWorkload: "load-1" }), /2026-12-07, недоступно для начала/);
    assert.match(render({ workloadItem: "load-2" }), /2026-12-07, можно начать.*Хирургия.*День цикла/);
    assert.match(render({ cycleWorkload: "load-2" }), /2026-12-07, можно начать.*Хирургия.*День цикла/);
});

test("placed cycles keep the same resource and group cells on days without assignments", async () => {
    const term = { id: "term", name: "Осенний семестр", dateFrom: "2026-09-01", dateTo: "2027-01-31" };
    const workload = ["115-ЛД", "116-ЛД"].map(group => ({
        id: group, termId: term.id, subjectId: "subject", audiences: [{ group, course: 1 }],
        dateFrom: term.dateFrom, dateTo: term.dateTo, plannedHours: 8, hoursPerClass: 4, draftHours: 8, publishedHours: 0,
    }));
    const days = ["2027-01-12", "2027-01-13"].map((date, index) => ({ event: {
        id: date, assignedInstructors: [], roomAllocations: [], details: { date, startMinute: 510, durationMinutes: 180, audiences: workload.flatMap(row => row.audiences) },
        ...(index ? { instructorName: "Смирнова И. А.", room: { name: "Клиническая лаборатория" } } : {}),
    } }));
    const data = { terms: [term], subjects: [{ id: "subject", name: "Биохимия" }], workload, holidays: [],
        cycles: [{ id: "cycle", workloads: workload, days }] };
    const vite = await createSchedulaServer([{ name: "cycle-board", enforce: "pre", transform(_, id) {
        if (id.endsWith("/schedula-planner.fn.ts")) return `
            export const board = ${JSON.stringify(data)};
            export const usePlannerQuery = (_, request) => ({ data: request.batches ? [] : board });
        `;
    } }]);
    const { SchedulaCycles } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-cycles.ui.tsx");
    const render = (remainingOnly = "") => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(SchedulaCycles, {
        params: new URLSearchParams({ cycleWorkload: workload[0].id, remainingOnly }), allowed: [], update() {},
    })));
    const filtered = render("1");
    assert.match(filtered, /Только непроставленная/);
    assert.doesNotMatch(filtered, /Размещённые циклы|Смирнова И. А./);
    const html = render();
    assert.doesNotMatch(html, /Реестр нагрузки/);
    const rows = [...html.matchAll(/<tr>(.*?)<\/tr>/gs)].map(match => match[1]);
    assert.equal(rows.length, 3);
    assert.match(rows[0], /Дата.*Преподаватель и место.*115-ЛД.*116-ЛД/);
    assert.match(rows[1], /2027-01-12.*Преподаватель не назначен.*Аудитория не назначена/);
    assert.match(rows[2], /2027-01-13.*Смирнова И. А.*Клиническая лаборатория/);
    for (const row of rows.slice(1)) assert.equal(row.match(/<td\b/g)?.length, 3);
    const { board } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-planner.fn.ts");
    const cycle = board.cycles[0];
    cycle.schedule = { date: days[0].event.id, startMinute: 540, hoursPerDay: 4,
        overrides: days.map(({ event }) => ({ date: event.id, hours: 4 })) };
    for (const { event } of cycle.days) Object.assign(event.details, { startMinute: 540, durationMinutes: 300 });
    const fixed = render();
    assert.equal(fixed.match(/09:00–14:00<\/strong><small>4 ак\. ч\./g)?.length, 4);
});

test("placed cycle date ranges use actual first and last days", async () => {
    const { cycleDateRange } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-cycles.utils.ts");
    const day = (date: string) => ({ event: { details: { date } } });

    assert.equal(cycleDateRange({ days: [day("2026-10-28"), {}, day("2026-10-21")], schedule: { date: "2026-10-18" } }), "21.10-28.10");
    assert.equal(cycleDateRange({ days: [day("2026-12-29"), day("2027-01-03")] }), "29.12-03.01");
    assert.equal(cycleDateRange({ days: [day("2026-10-21"), day("2026-10-21")] }), "21.10");
    assert.equal(cycleDateRange({ days: [] }), undefined);
});

test("per-day room edits on a saved cycle survive Connect JSON serialization", async () => {
    const { assignCycleResource } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-cycles.utils.ts");
    const { CycleAssignRequestSchema, CycleResourcesSchema } = await vite.ssrLoadModule("@fesmu/contract/schedula/service/schedula.service_pb");
    const saved = create(CycleResourcesSchema, { instructorId: "teacher", roomIds: ["101"], overrides: [
        { eventId: "day-1", instructorId: "substitute", rooms: { ids: ["103"] } },
        { eventId: "day-2", rooms: { ids: [] } },
    ] });
    const first = assignCycleResource(saved, { kind: "rooms", day: "day-1" }, ["101", "102"]);
    const changed = assignCycleResource(first, { kind: "rooms", day: "day-3" }, ["102", "104"]);
    const assignments = [{ cycle: { id: "cycle", revision: 1 }, resources: changed }];
    const request = JSON.parse(JSON.stringify({ assignments, preview: true }));

    assert.deepEqual(toJson(CycleAssignRequestSchema, create(CycleAssignRequestSchema, request)), {
        assignments: [{ cycle: { id: "cycle", revision: 1 }, resources: {
            instructorId: "teacher", roomIds: ["101"], overrides: [
                { eventId: "day-2", rooms: {} },
                { eventId: "day-1", instructorId: "substitute", rooms: { ids: ["101", "102"] } },
                { eventId: "day-3", rooms: { ids: ["102", "104"] } },
            ],
        } }], preview: true,
    });
    assert.equal(assignCycleResource(changed, { kind: "rooms", day: "day-3" }).overrides.length, 2);
    assert.equal(saved.overrides[0].rooms.ids[0], "103");
});

test("joint placement inherits published resources by date, preserving explicit day assignments", async () => {
    const { jointCycleResources, sameCycleResources } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-cycles.utils.ts");
    const day = (id: string, date: string) => ({ event: { id, details: { date } } });
    const source = { confirmed: true, days: [day("a", "2026-12-08"), day("b", "2026-12-09")],
        resources: { instructorId: "main", roomIds: ["101"], overrides: [{ eventId: "a", instructorId: "sub", rooms: { ids: ["102", "103"] } }] } };
    const draft = { confirmed: false, days: [day("x", "2026-12-07"), day("y", "2026-12-08")],
        resources: { instructorId: "", roomIds: [], overrides: [{ eventId: "y", rooms: { ids: [] } }] } };

    const proposal = jointCycleResources(draft, source);
    assert.deepEqual(proposal, { instructorId: "main", roomIds: ["101"], overrides: [{ eventId: "y", instructorId: "sub", rooms: { ids: [] } }] });
    assert.equal(sameCycleResources(proposal, draft.resources), false);
    assert.deepEqual(jointCycleResources({ ...draft, resources: undefined }, source).overrides,
        [{ eventId: "y", instructorId: "sub", rooms: { ids: ["102", "103"] } }]);
    assert.equal(jointCycleResources(source, draft), source.resources);
    assert.equal(jointCycleResources(draft), draft.resources);
    assert.equal(sameCycleResources(proposal, jointCycleResources({ ...draft, resources: proposal }, source)), true);
});
