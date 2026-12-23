import assert from "node:assert/strict";
import test from "node:test";
import type { WorkloadItem } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { createSchedulaServer } from "./schedula-vite.ts";
import { eventAcademicHours, lectureAttendanceLabel, selectedLectureRows, workloadWithRemainingFirst } from "../src/widgets/schedula/schedula-lecture.utils.ts";

const vite = await createSchedulaServer();

test("lecture attendance distinguishes an empty selection from unknown and partial group sizes", () => {
    assert.equal(lectureAttendanceLabel([]), "0 чел.");
    assert.equal(lectureAttendanceLabel([20, 12]), "32 чел.");
    assert.equal(lectureAttendanceLabel([0, 12]), "12 чел. + группы без данных");
    assert.equal(lectureAttendanceLabel([0]), "численность неизвестна");
});

test("the planner restores only an explicit lecture selection", () => {
    const [first, second] = [{ id: "a" }, { id: "b" }] as WorkloadItem[];
    const choices = [first, second];

    assert.deepEqual(selectedLectureRows(choices, first, null), []);
    assert.deepEqual(selectedLectureRows(choices, first, "b"), []);
    assert.deepEqual(selectedLectureRows(choices, first, "a"), [first]);
    assert.deepEqual(selectedLectureRows(choices, first, "a,b,removed"), [first, second]);
});

test("clinical workload requires a subgroup while ordinary workload still accepts the whole group", async () => {
    const { SchedulaGroupFields } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-group-fields.ui.tsx");
    const render = (requireSubgroup: boolean, subgroups = ["1", "2"]) => renderToStaticMarkup(createElement(SchedulaGroupFields, {
        groups: [{ group: "401", courses: [4], subgroups }], initial: { group: "401", subgroup: "", course: 4 }, suffix: "-0", requireSubgroup,
    }));
    assert.match(render(false), /Подгруппа: Вся группа/);
    const clinical = render(true);
    assert.match(clinical, /Подгруппа: Выберите подгруппу/);
    assert.match(clinical, /<input[^>]*required=""[^>]*name="subgroup-0"/);
    assert.match(render(true, []), /Подгруппа: Нет подгрупп/);
});

test("the regular planner previews a senior-course lecture and excludes a junior-course cycle", async (t) => {
    const dateFrom = "2026-09-01";
    const dateTo = "2027-01-31";
    const primary = {
        id: "shared", revision: 3, termId: "term", subjectId: "biochem", departmentId: 30, type: 1, coursePlanId: "plan",
        audiences: [{ group: "401", course: 4 }, { group: "402", course: 4 }],
        dateFrom, dateTo, hoursPerClass: 2, durationMinutes: 100, plannedHours: 8, draftHours: 2, publishedHours: 0,
    };
    const single = { ...primary, id: "single", revision: 1, audiences: primary.audiences.slice(0, 1) };
    const second = { ...single, id: "second", audiences: primary.audiences.slice(1) };
    const complete = { ...single, id: "complete", draftHours: 4, publishedHours: 4 };
    const practice = { ...single, id: "practice", type: 2, draftHours: 0, publishedHours: 2 };
    const cycle = { ...single, id: "cycle", type: 12, subjectId: "junior-cycle", audiences: [{ group: "101", course: 1 }] };
    const catalog = { terms: [{ id: "term", name: "Семестр", dateFrom, dateTo }],
        subjects: [{ id: "biochem", name: "Биохимия", departmentId: 30 }] };
    const vite = await createSchedulaServer([{
        name: "schedula-planner-test-data",
        enforce: "pre",
        transform(_, id) {
            if (id.endsWith("/schedula.fn.ts")) return `
                const items = ${JSON.stringify([cycle, single, second, primary, complete, practice])};
                export const useSchedulaWorkload = () => ({ state: { items }, version: 0, loading: false, reload() {} });
            `;
            if (id.endsWith("/schedula-planner.fn.ts")) return `
                import { schedulaClient } from "./schedula.api";
                export const gridRequests = [];
                export const charges = [{ id: "second" }];

                export function usePlannerQuery(method, request) {
                    if (method === schedulaClient.catalogFetch) return { data: { catalog: ${JSON.stringify(catalog)} } };
                    if (method === schedulaClient.eventWorkloadFetch && request) return { data: { workload: { items: charges } } };
                    if (method === schedulaClient.groupWeekFetch && request) {
                        gridRequests.push(request);
                        return { version: 0, data: { days: [{
                            weekday: 1, dates: ["2026-09-07"], bestStart: 565,
                            events: [{ id: "booked", subject: { name: "Биохимия" }, assignmentWarnings: ["Проверить аудиторию"],
                                details: { subjectId: "biochem", type: request.day.workloadId === "practice" ? 2 : 1, date: "2026-09-07", startMinute: 510, durationMinutes: 45,
                                    audiences: [{ group: "401" }, { group: "402" }, { group: "403" }] } }],
                            slots: [{ start: 510, blocker: "Занята" }, { start: 555, blocker: "Короткий перерыв" },
                                { start: 565, idle: 10 }, { start: 640, idle: 175 }, { start: 730, idle: 175 }],
                        }] } };
                    }
                }
            `;
        },
    }]);
    const { SchedulaEducation } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-education.ui.tsx");
    const { gridRequests, charges } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-planner.fn.ts");
    const render = (workloadItem: string, stream: string, remainingOnly = "") => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(SchedulaEducation, {
        allowed: [], params: new URLSearchParams({ workload: "term", workloadItem, stream, remainingOnly, gridGroup: "401" }),
        update() {}, canPublish: false, canEditCatalog: false,
    })));
    const html = render("shared", "shared");
    assert.doesNotMatch(html, /Реестр нагрузки/);
    assert.match(html, /401, 402/);
    assert.doesNotMatch(html, /junior-cycle/);
    assert.match(html, /Остаток 6 ак\. ч\./);
    assert.equal(gridRequests.length, 1);
    assert.equal(gridRequests[0].day.workloadId, primary.id);
    assert.equal(gridRequests[0].day.revision, primary.revision);
    assert.deepEqual(gridRequests[0].day.additionalWorkloads, []);
    assert.ok(!gridRequests[0].group);

    await t.test("the grid shows the entire selected stream even with a group in an old link", () => {
        const stream = render("single", "single,second");
        const request = gridRequests.at(-1);
        assert.equal(request.day.workloadId, single.id);
        assert.deepEqual(request.day.additionalWorkloads, [{ id: second.id, revision: second.revision }]);
        assert.ok(!request.group);
        assert.doesNotMatch(stream, /Сетка группы/);
        assert.match(stream, /Простой выбранных групп/);
        assert.match(stream, /type="time"[^>]*min="07:00"[^>]*max="20:20"/);
        assert.match(stream, /22:00<\/th>.*Конец учебного дня/);
        assert.match(stream, /<small>401, 402 ·/);
        assert.doesNotMatch(stream, /403/);
        for (const tone of ["red", "yellow", "green"]) assert.match(stream, new RegExp(`<button[^>]*class="stage-flow-slot signal ${tone}"`));

        assert.match(render("second", "second"), /Простой группы 402/);
        assert.equal(gridRequests.at(-1).group, "402");
    });

    await t.test("the remaining filter selects the first lecture group with hours left", () => {
        render("complete", "complete,second", "1");
        const request = gridRequests.at(-1);
        assert.equal(request.day.workloadId, "second");
        assert.deepEqual(request.day.additionalWorkloads, []);
        assert.equal(request.group, "402");
        render("complete", "complete,second");
        assert.equal(gridRequests.at(-1).day.workloadId, "complete");
    });

    await t.test("booked lectures match charged workload IDs, including a partial stream", () => {
        const partial = render("single", "single,second");
        assert.match(partial, /stage-booked signal purple/);
        assert.match(partial, /Уже в расписании для 402</);
        assert.match(partial, /⚠ Проверить аудиторию/);
        assert.match(render("second", "second"), /Занятие уже в расписании/);
        assert.match(render("second", ""), /stage-booked signal red/);
        assert.match(render("shared", "shared"), /stage-booked signal red/);
        charges.push({ id: "single" });
        assert.match(render("second", "second,single"), /Занятие уже в расписании/);
    });

    await t.test("a published class is highlighted without a lecture stream", () => {
        charges.push({ id: "practice" });
        const html = render("practice", "");
        assert.match(html, /stage-booked signal purple/);
        assert.match(html, /Занятие уже в расписании/);
    });
});

test("the workload registry only adds course plans on explicit selection", async () => {
    const term = { id: "term", name: "Осенний семестр", dateFrom: "2026-09-01", dateTo: "2027-01-31" };
    const nextTerm = { ...term, id: "next", name: "Весенний семестр", dateFrom: "2027-02-01", dateTo: "2027-06-30" };
    const manual = {
        id: "manual-row", termId: term.id, subjectId: "manual", departmentId: 30, type: 2,
        audiences: [{ group: "401", course: 4 }], plannedHours: 8, draftHours: 0, publishedHours: 8, hoursPerClass: 2, durationMinutes: 100,
    };
    const planned = { ...manual, id: "planned-row", subjectId: "planned", coursePlanId: "plan", facultyName: "Лечебный факультет", publishedHours: 0 };
    const items = [planned, manual, { ...planned, id: "next-row", termId: nextTerm.id }];
    const catalog = { catalog: { subjects: [
        { id: "manual", name: "Ручная позиция", departmentId: 30 }, { id: "planned", name: "Плановая позиция", departmentId: 30 },
    ] } };
    const vite = await createSchedulaServer([{
        name: "schedula-registry-test-data",
        enforce: "pre",
        transform(_, id) {
            if (id.endsWith("/schedula.fn.ts")) return `
                const items = ${JSON.stringify(items)};
                export const useSchedulaWorkload = termId => ({ state: { items: items.filter(item => item.termId === termId) }, reload() {} });
            `;
        },
    }]);
    const { WorkloadRegistry } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-workload.ui.tsx");
    const render = (activeTerm = term, selectedRowId: string | null = null, includePlans = false, remainingOnly = false) => {
        const query = new URLSearchParams({
            workload: activeTerm.id, workloadFaculty: planned.facultyName, gridFaculty: "Лечебное дело",
            gridCourse: "1", gridFlow: "old", gridType: "1", board: "all", stage: "department", weeks: "2",
        });
        if (selectedRowId) query.set("workloadItem", selectedRowId);
        if (includePlans) query.set("includePlans", "1");
        if (remainingOnly) query.set("remainingOnly", "1");
        return renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: [`/lk/schedula/workload?${query}`] },
            createElement(WorkloadRegistry, { catalog, term: activeTerm, terms: [term, nextTerm], selectedRowId, refreshCatalog() {} })));
    };

    const registry = render();
    assert.match(registry, /Ручная позиция/);
    assert.match(registry, /Изменить/);
    assert.match(registry, /Удалить нагрузку/);
    assert.match(registry, /Открыть шахматку/);
    const plannerLink = registry.match(/href="([^"]*workloadItem=manual-row[^"]*)"/)?.[1];
    assert.ok(plannerLink);
    assert.match(plannerLink, /weeks=2/);
    assert.doesNotMatch(plannerLink, /gridFaculty=|gridCourse=|gridFlow=|gridType=|board=|stage=/);
    assert.match(registry, /Учебные планы/);
    assert.match(registry, /Вся нагрузка из реестра распределена/);
    assert.doesNotMatch(registry, /Плановая позиция|План курса|Все факультеты/);
    const remaining = render(term, null, true, true);
    assert.match(remaining, /Только непроставленная/);
    assert.match(remaining, /Плановая позиция/);
    assert.doesNotMatch(remaining, /Ручная позиция|href="[^"]*remainingOnly=/);
    assert.match(render(term, null, false, true), /Непроставленной нагрузки нет/);
    assert.match(render(term, manual.id, false, true), /Ручная позиция/);
    const mixed = render(term, null, true);
    assert.match(mixed, /Плановая позиция.*План курса.*Открыть шахматку/s);
    assert.match(mixed, /Ручная позиция.*Изменить/s);
    const planRow = mixed.split("<li ").find(row => row.includes("Плановая позиция"));
    assert.ok(planRow);
    assert.doesNotMatch(planRow, /Изменить|Удалить нагрузку/);
    assert.match(render(term, manual.id), /Ручная позиция/);
    const oldLink = render(term, planned.id);
    assert.match(oldLink, /Позиция не найдена в реестре/);
    assert.doesNotMatch(oldLink, /Плановая позиция|Изменить|Удалить нагрузку/);
    const hidden = render(nextTerm);
    assert.match(hidden, /Ручной нагрузки нет. Включите «Показывать нагрузку из учебных планов»/);
    assert.doesNotMatch(hidden, /В реестре пока нет нагрузки|Плановая позиция|Вся нагрузка из реестра распределена/);
    assert.match(render(nextTerm, null, true), /Плановая позиция/);
    const empty = render({ ...term, id: "empty" });
    assert.match(empty, /В реестре пока нет нагрузки на этот семестр/);
    assert.doesNotMatch(empty, /Показывать нагрузку из учебных планов|Плановая позиция|Вся нагрузка из реестра распределена/);
});

test("returning to the planner keeps the lecture selection", async () => {
    const { workloadSearch } = await vite.ssrLoadModule("/src/widgets/schedula/schedula.utils.ts");
    const search = "workload=term&workloadItem=a&stream=a%2Cb&gridGroup=301&seriesTo=2026-12-24&weeks=2";
    assert.equal(workloadSearch(search, "term", "a"), search);
    assert.equal(workloadSearch(search, "term", "c", true), "workload=term&workloadItem=c&weeks=2");
    assert.equal(workloadSearch(search, "next"), "workload=next&weeks=2");
});

test("the faculty filter includes cycles and regular work and keeps unassigned rows in the full list", async () => {
    const { workloadFacultyFilter } = await vite.ssrLoadModule("/src/widgets/schedula/schedula.utils.ts");
    const { EventType } = await vite.ssrLoadModule("@fesmu/contract/schedula/enum/schedule.enum_pb");
    const [cycle, other, regular, unassigned] = [
        { id: "cycle", type: EventType.CYCLE, facultyName: "Педиатрический факультет" },
        { id: "other", type: EventType.CLASS, facultyName: "Лечебный факультет" },
        { id: "regular", type: EventType.LECTURE, facultyName: "Педиатрический факультет" },
        { id: "unassigned", type: EventType.CLASS, facultyName: "" },
    ] as WorkloadItem[];
    const items = [cycle, other, regular, unassigned];
    const options = ["Лечебный факультет", "Педиатрический факультет"].map(value => ({ value, label: value }));

    assert.deepEqual(workloadFacultyFilter(items), { options, rows: items });
    assert.deepEqual(workloadFacultyFilter(items, cycle.facultyName), { options, rows: [cycle, regular] });
    assert.deepEqual(workloadFacultyFilter(items, "Другой факультет"), { options, rows: [] });
    assert.deepEqual(workloadFacultyFilter([unassigned]), { options: [], rows: [unassigned] });
});

test("workload course and group filters match the same audience", async () => {
    const { workloadAudienceFilter } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-planner.utils.ts");
    const mixed = { audiences: [{ group: "301", course: 3 }, { group: "401", course: 4 }] };
    const courseFour = { audiences: [{ group: "401", course: 4 }, { group: "402", course: 4 }] };
    const items = [mixed, courseFour];
    assert.deepEqual(workloadAudienceFilter(items, "4", "301"), {
        courses: [{ value: "3", label: "3" }, { value: "4", label: "4" }],
        groups: [{ value: "401", label: "401" }, { value: "402", label: "402" }],
        rows: [],
    });
    assert.deepEqual(workloadAudienceFilter(items, "4", "401").rows, items);
    assert.deepEqual(workloadAudienceFilter(items, undefined, "301").rows, [mixed]);
});

test("the lecture picker keeps explicitly checked workloads visible outside the current filters", async () => {
    const { SchedulaLecture } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-lecture.ui.tsx");
    const row = { id: "first", termId: "term", subjectId: "chem", audiences: [{ group: "301" }], plannedHours: 4, draftHours: 0, publishedHours: 0, hoursPerClass: 2, revision: 1 };
    const next = { ...row, id: "next", audiences: [{ group: "302" }] };
    const render = (selected: typeof row[]) => renderToStaticMarkup(createElement(SchedulaLecture, {
        lecture: next, selected, choices: [next], date: "2026-12-01", onSelect() {},
    }));
    assert.doesNotMatch(render([]), /301|checked=""/);
    const pinned = render([row]);
    assert.match(pinned, /301/);
    assert.match(pinned, /302/);
    assert.match(pinned, /вне выбранных фильтров/);
    assert.equal(pinned.match(/checked=""/g)?.length, 1);
});

test("department choices distinguish MDM codes and offer only own or unassigned subjects", async () => {
    const { departments, departmentSubjectOptions } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-planner.utils.ts");
    const labels = departments.map((d: { label: string }) => d.label);
    assert.equal(new Set(labels).size, labels.length);
    const subjects = [{ id: "biochem", name: "Биохимия", departmentId: 30 }, { id: "other", name: "Другая", departmentId: 107 }, { id: "new", name: "Новая", departmentId: 0 }];
    assert.deepEqual(departmentSubjectOptions(subjects, 30), [
        { value: "biochem", label: "Биохимия" }, { value: "new", label: "Новая · закрепить за кафедрой" },
    ]);
});

test("в ручной план можно добавить дисциплину прежней кафедры без новых закреплений за её кодом", async () => {
    const { departmentSubjectOptions } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-planner.utils.ts");
    const { catalogDepartments } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-plx-plan.utils.ts");
    const { TEACHING_DEPARTMENT_OPTIONS } = await vite.ssrLoadModule("/src/shared/config/departments.ts");
    const subjects = [{ id: "surgery", name: "Хирургия", departmentId: 118 }, { id: "new", name: "Новая", departmentId: 0 }];
    const ids = catalogDepartments(TEACHING_DEPARTMENT_OPTIONS, subjects).map((d: { value: number }) => d.value);
    assert.ok(ids.includes(11) && ids.includes(118) && !ids.includes(112));
    assert.deepEqual(departmentSubjectOptions(subjects, 118), [{ value: "surgery", label: "Хирургия" }]);
    assert.deepEqual(departmentSubjectOptions(subjects, 11), [{ value: "new", label: "Новая · закрепить за кафедрой" }]);
});

test("workload with any hours left precedes completed positions while preserving order within each group", () => {
    const row = { plannedHours: 4, hoursPerClass: 2, draftHours: 0, publishedHours: 0 };
    const published = { ...row, id: "published", publishedHours: 4 };
    const partial = { ...row, id: "partial", draftHours: 2, publishedHours: 1 };
    const placed = { ...row, id: "placed", draftHours: 2, publishedHours: 2 };
    const unused = { ...row, id: "unused" };
    const items = [published, partial, placed, unused];

    assert.deepEqual(workloadWithRemainingFirst(items), [partial, unused, published, placed]);
    assert.deepEqual(items, [published, partial, placed, unused]);
    const reopened = { ...placed, draftHours: 0 };
    assert.deepEqual(workloadWithRemainingFirst([published, partial, reopened, unused]), [partial, reopened, unused, published]);
});

test("event hours use the original placement or the catalog norm for a standalone lesson", () => {
    const durations = [45, 100, 145, 185, 255];
    assert.equal(eventAcademicHours(3, 100, durations), 3);
    assert.equal(eventAcademicHours(2), 2);
    assert.equal(eventAcademicHours(undefined, 100, durations), 2);
    assert.equal(eventAcademicHours(undefined, 90, durations), 0);
    assert.equal(eventAcademicHours(undefined, 100), 0);
});
