import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { create, type MessageInitShape } from "@bufbuild/protobuf";
import type { ChangeOptionsFetchResponseSchema } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

test("transfer alternatives keep the attempted start or room and preserve gaps in availability", async (t) => {
    const vite = await createServer({ root: fileURLToPath(new URL("../", import.meta.url)), server: { middlewareMode: true, ws: false }, optimizeDeps: { noDiscovery: true } });
    t.after(() => vite.close());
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

test("request cards distinguish a new slot from a transfer", async (t) => {
    const vite = await createServer({ root: fileURLToPath(new URL("../", import.meta.url)), server: { middlewareMode: true, ws: false }, optimizeDeps: { noDiscovery: true } });
    t.after(() => vite.close());
    const { SchedulaChangeCard } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-change-queue.ui.tsx");
    const { ChangeStage, ChangeStatus, ChangeType, EventType } = await vite.ssrLoadModule("@fesmu/contract/schedula/enum/schedule.enum_pb");
    const submittedAt = "2026-12-13T04:30:00Z";
    const render = (details: object) => renderToStaticMarkup(createElement(SchedulaChangeCard, { change: {
        submittedAt, status: ChangeStatus.PENDING, canDecide: true, reviews: [], seriesDates: [], ...details,
    }, onChanged() {} }));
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
