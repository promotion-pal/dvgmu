import assert from "node:assert/strict";
import test from "node:test";
import { create, type MessageInitShape } from "@bufbuild/protobuf";
import type { ChangeOptionsFetchResponseSchema } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createSchedulaServer } from "./schedula-vite.ts";

const vite = await createSchedulaServer();

const { SchedulaChangeCard } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-change-queue.ui.tsx");
const { ChangeStage, ChangeStatus, ChangeType, EventType } = await vite.ssrLoadModule("@fesmu/contract/schedula/enum/schedule.enum_pb");
const submittedAt = "2026-12-13T04:30:00Z";
const render = (details: object, readOnly = false) => renderToStaticMarkup(createElement(SchedulaChangeCard, { change: {
    submittedAt, status: ChangeStatus.PENDING, canDecide: true, reviews: [], seriesDates: [], ...details,
}, readOnly, onChanged() {} }));

test("transfer alternatives keep the attempted start or room and preserve gaps in availability", async () => {
    const { transferAlternatives } = await vite.ssrLoadModule("/src/widgets/schedula/schedula.utils.ts");
    const contracts = await vite.ssrLoadModule("@fesmu/contract/schedula/service/schedula.service_pb") as {
        ChangeOptionsFetchResponseSchema: typeof ChangeOptionsFetchResponseSchema;
    };
    const options = (data: MessageInitShape<typeof ChangeOptionsFetchResponseSchema>) => create(contracts.ChangeOptionsFetchResponseSchema, data);
    const requested = { id: "requested" };
    const alternate = { id: "alternate" };
    const remote = { id: "remote", remote: true };
    const result = transferAlternatives(options({
        rooms: [requested, alternate, remote],
        slots: [
            { startMinute: 480, roomIds: [requested.id] },
            { startMinute: 485, roomIds: [requested.id] },
            { startMinute: 490, roomIds: [alternate.id] },
            { startMinute: 495, roomIds: [requested.id] },
            { startMinute: 500, roomIds: [requested.id, alternate.id, remote.id] },
            { startMinute: 505, roomIds: [requested.id] },
        ],
    }), 500, requested.id, false);
    assert.deepEqual(result.rooms.map(({ id }: { id: string }) => id), [alternate.id]);
    assert.deepEqual(result.starts, [[480, 485], [495, 495], [505, 505]]);

    const departmentOptions = options({ slots: [{ startMinute: 480 }, { startMinute: 485 }, { startMinute: 500 }] });
    assert.deepEqual(transferAlternatives(departmentOptions, 500, requested.id, true), { rooms: [], starts: [[480, 485]] });
    assert.deepEqual(transferAlternatives(options({}), 500, requested.id, false), { rooms: [], starts: [] });
});

test("reopening a teacher's form keeps only the current revision's draft and rechecks the chosen slot", async () => {
    const server = await createSchedulaServer([{ name: "teacher-transfer", enforce: "pre", transform(_, id) {
        if (id.endsWith("/schedula.fn.ts")) return `
            export const view = {};
            export const useChangeOptions = (date, id) => {
                if (!id) return { options: { events: [view.event] } };
                view.requested = date;
                return { options: { slots: view.slots, rooms: [{ id: "b", name: "Ауд. 102" }] } };
            };
        `;
    } }]);
    const { SchedulaTransferForm } = await server.ssrLoadModule("/src/widgets/schedula/schedula-transfer-request.ui.tsx");
    const { view } = await server.ssrLoadModule("/src/widgets/schedula/schedula.fn.ts");
    view.event = { id: "lesson", revision: 3, details: { date: "2026-12-07", startMinute: 540, durationMinutes: 45, roomId: "a" } };
    const draft = { id: "lesson", revision: 3, reason: "Симуляционный центр", date: "2026-12-08", start: 660, roomId: "b" };
    const form = () => renderToStaticMarkup(createElement(SchedulaTransferForm, {
        event: view.event, initialDate: view.event.details.date, draft: [draft, () => {}], onSubmitted() {}, onCancel() {},
    }));
    view.slots = [{ startMinute: 660, roomIds: ["b"] }];
    const valid = form();
    assert.equal(view.requested, draft.date);
    assert.match(valid, /Симуляционный центр/);
    assert.match(valid, /<button(?=[^>]*type="submit")(?![^>]*disabled="")[^>]*>Отправить на согласование/);
    view.slots = [];
    assert.match(form(), /Симуляционный центр.*<button(?=[^>]*type="submit")[^>]*disabled=""/);
    view.event.revision++;
    assert.doesNotMatch(form(), /Симуляционный центр/);
    assert.equal(view.requested, view.event.details.date);
    view.event = { ...view.event, id: "other", revision: draft.revision };
    assert.doesNotMatch(form(), /Симуляционный центр/);
});

test("request cards distinguish a new slot from a transfer", async (t) => {
    const event = (date: string, type: number, group: string) => ({
        subject: { name: "Биохимия" }, details: { type, date, startMinute: 510, durationMinutes: 100, audiences: [{ group }] },
    });

    await t.test("an exam shows only the proposed slot and marks the active step separately from history", () => {
        const html = render({ type: ChangeType.SLOT, after: event("2027-01-25", EventType.EXAM, "116-ЛД"),
            reviewStep: 2, reviewRoute: [ChangeStage.DEPARTMENT, ChangeStage.DEANERY],
            reviews: [{ stage: ChangeStage.DEPARTMENT, approve: true, decidedAt: submittedAt, comment: "Свободно" }] });
        assert.doesNotMatch(html, /Было/);
        assert.match(html, /aria-current="step">Деканат</);
        assert.match(html, /Предложено.*25 января.*08:30–10:10.*116-ЛД.*История решений.*Свободно.*Назначить/s);
    });

    await t.test("slot reviewers and history see participants and seats, including missing counts", () => {
        const gia = event("2026-12-21", EventType.GIA, "404-ЛД");
        const after = { ...gia, details: { ...gia.details, expectedAttendance: 7 }, room: { name: "Лаборатория", capacity: 8 } };
        for (const status of [ChangeStatus.PENDING, ChangeStatus.APPROVED, ChangeStatus.REJECTED]) {
            const html = render({ type: ChangeType.SLOT, after, status, canDecide: status === ChangeStatus.PENDING });
            assert.match(html, /Число участников<.*>7<.*Мест в аудитории<.*>8</s);
        }
        const missing = render({ type: ChangeType.SLOT, after: { ...gia, room: { name: "Аудитория 213", capacity: 0 } } });
        assert.match(missing, /Число участников<.*>Не указано<.*Мест в аудитории<.*>Не указано</s);
        assert.doesNotMatch(render({ type: ChangeType.MOVE, before: after, after }), /Число участников|Мест в аудитории/);
    });

    await t.test("automatic closure keeps earlier decisions and the final reason", () => {
        const html = render({ type: ChangeType.MOVE, before: event("2027-01-13", EventType.CLASS, "115-ЛД"),
            status: ChangeStatus.REJECTED, canDecide: false, reviewerId: "schedula", decidedAt: submittedAt,
            decision: "Заявка закрыта. Занятие отменено", reviews: [{ stage: ChangeStage.DEPARTMENT, approve: true, decidedAt: submittedAt }] });
        assert.match(html, /Передано дальше.*Закрыта автоматически.*Заявка закрыта. Занятие отменено/s);
        assert.doesNotMatch(html, />Утвердить</);
    });

    await t.test("a cycle day compares dates in one row and requires a comment to reject", () => {
        const html = render({ type: ChangeType.MOVE, requestingDepartmentId: 30, seriesDates: ["2027-01-12", "2027-01-13"],
            before: { ...event("2027-01-13", EventType.CYCLE, "115-ЛД"), cycleId: "cycle" },
            after: { ...event("2027-01-16", EventType.CYCLE, "115-ЛД"), cycleId: "cycle" } });
        assert.match(html, /Перенос дня цикла.*Было.*Предложено.*Дата<.*13 января.*16 января.*Время</s);
        assert.match(html, /Даты цикла.*12 января.*13 января/s);
        assert.match(html, />Утвердить<.*<button[^>]*disabled[^>]*>Отклонить</s);
    });
});

test("transfer cards show the saved series dates before and after the decision", async (t) => {
    const dates = ["2026-12-07", "2026-12-14"];
    const pending = render({ seriesDates: dates });
    assert.match(pending, /Даты серии · пн, 7 декабря · пн, 14 декабря/);
    assert.match(pending, /Утвердить/);
    const readOnly = render({ seriesDates: dates }, true);
    assert.match(readOnly, /Даты серии/);
    assert.doesNotMatch(readOnly, /Утвердить/);
    for (const status of [ChangeStatus.APPROVED, ChangeStatus.REJECTED]) {
        const decided = render({ status, canDecide: false, seriesDates: dates });
        assert.match(decided, /Даты серии/);
        assert.doesNotMatch(decided, /Утвердить/);
    }
    assert.match(render({ status: ChangeStatus.APPROVED, canDecide: false, seriesDates: dates.slice(0, 1) }), /Даты серии/);
    assert.doesNotMatch(render({ status: ChangeStatus.APPROVED, canDecide: false }), /Даты серии/);

    await t.test("the history shows every room assigned on a multi-room date", () => {
        const secondBuildingRoom = { id: "room-201-2", name: "Аудитория 201", roomNumber: "201", site: { name: "Корпус №2" } };
        const thirdBuildingRoom = { id: "room-201-3", name: "Аудитория 201", roomNumber: "201", site: { name: "Корпус №3" } };
        const before = {
            room: secondBuildingRoom,
            roomAllocations: [
                { room: secondBuildingRoom, seats: 15 },
                { room: thirdBuildingRoom, seats: 12 },
            ],
            details: { date: dates[0], startMinute: 540, durationMinutes: 45, audiences: [] },
        };
        const markup = render({ before, after: before, type: ChangeType.MOVE, status: ChangeStatus.APPROVED, canDecide: false, seriesDates: dates });
        assert.match(markup, /Корпус №2 · ауд\. 201 \(15 чел\.\), Корпус №3 · ауд\. 201 \(12 чел\.\)/);
    });

    await t.test("a makeup move is decided at the department step", () => {
        const html = render({ before: { subject: { name: "Отработка" } }, type: ChangeType.MOVE,
            stage: ChangeStage.DEPARTMENT, reviewStep: 1, reviewRoute: [ChangeStage.DEPARTMENT] });
        assert.match(html, /Отработка · Перенос/);
        assert.match(html, />Кафедра</);
        assert.match(html, />Утвердить</);
        assert.match(html, />Отклонить</);
        assert.doesNotMatch(html, /Передать дальше|Деканат|Отдел расписания/);
    });

    await t.test("the last deanery approval assigns a slot and is shown as final in history", () => {
        const review = { stage: ChangeStage.DEPARTMENT, approve: true, decidedAt: submittedAt };
        const change = {
            type: ChangeType.SLOT, status: ChangeStatus.PENDING, stage: ChangeStage.DEANERY, reviewStep: 2,
            reviewRoute: [ChangeStage.DEPARTMENT, ChangeStage.DEANERY], canDecide: true, seriesDates: [], submittedAt,
            reviews: [review],
        };
        assert.match(render(change), />Назначить</);
        assert.match(render({ ...change, reviewRoute: [...change.reviewRoute, ChangeStage.SCHEDULING] }), />Передать дальше</);
        const approved = render({ ...change, status: ChangeStatus.APPROVED, canDecide: false,
            reviews: [review, { ...review, stage: ChangeStage.DEANERY }] });
        assert.match(approved, /Кафедра[^<]+Передано дальше/);
        assert.match(approved, /Деканат[^<]+Утверждено/);
    });
});
