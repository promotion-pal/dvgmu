import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { MemoryRouter } from "react-router-dom";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import type { Inventory } from "@fesmu/contract/fesmu/entity/v1/inventory.entity_pb";
import type { InventoryRoom } from "@fesmu/contract/fesmu/service/v1/inventory.service_pb";
import type * as Api from "../src/widgets/inventory/inventory.api.ts";
import type * as Hooks from "../src/widgets/inventory/Inventory.fn.tsx";
import type * as Form from "../src/widgets/inventory/inventory.form.tsx";
import type * as Schema from "../src/widgets/inventory/inventory.schema.ts";
import type * as Utils from "../src/widgets/inventory/inventory.utils.ts";

test("Inventory registry and forms", async t => {
    const vite = await createServer({
        root: fileURLToPath(new URL("../", import.meta.url)), ssr: { noExternal: ["@fesmu/contract"] },
        optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, ws: false },
    });
    t.after(() => vite.close());

    const { inventoryDefaults, inventoryPayload, responsibleLabel, roomOptions, searchInventory } =
        await vite.ssrLoadModule("/src/widgets/inventory/inventory.utils.ts") as typeof Utils;
    const { inventorySchema, inventoryCreateSchema, inventoryEditSchema } =
        await vite.ssrLoadModule("/src/widgets/inventory/inventory.schema.ts") as typeof Schema;
    const room = (id: string, siteName: string) => ({ id, siteName, floor: 2, roomNumber: "205", name: "Класс" } as InventoryRoom);
    const options = roomOptions([room("room-B", "Корпус 2"), room("room-A", "Корпус 1")]);
    const item = {
        id: 1n, infrastructureId: 205n, roomId: "room-B", title: "Ноутбук", inventoryNumber: "QA-1", serialNumber: "SNx",
        responsibleUserId: 9007199254740993n, purchasePrice: 42.75, purchaseDate: timestampFromDate(new Date("2026-03-14T03:01:00Z")),
        status: 1, type: 1,
    } as Inventory;

    await t.test("the form uses the room ID even when numbers match across sites", async () => {
        assert.deepEqual(options, [
            { value: "room-A", label: "Корпус 1 · 2 эт. · 205 · Класс" },
            { value: "room-B", label: "Корпус 2 · 2 эт. · 205 · Класс" },
        ]);
        const { InventoryForm } = await vite.ssrLoadModule("/src/widgets/inventory/inventory.form.tsx") as typeof Form;
        const html = renderToStaticMarkup(createElement(InventoryForm, { options, item, onSaved() {} }));
        assert.ok(html.includes(options[1].label));
        assert.ok(!html.includes(options[0].label));
        assert.match(html, /aria-label="Дата покупки · День"/);
        assert.match(html, /Очистить дату покупки/);
        const values = inventoryCreateSchema.parse(inventoryDefaults(item));
        assert.equal(inventoryPayload(values).roomId, "room-B");
        assert.ok(!inventoryCreateSchema.safeParse({ ...values, roomId: undefined }).success);
        assert.ok(!inventoryCreateSchema.safeParse({ ...values, roomId: 205 }).success);
        assert.ok(!inventoryCreateSchema.safeParse({ ...values, roomId: "" }).success);
    });

    await t.test("purchase price accepts both decimal separators and rejects malformed values", () => {
        const values = inventoryDefaults(item);
        for (const purchasePrice of ["42,75", "42.75", 42.75]) {
            const parsed = inventorySchema.parse({ ...values, purchasePrice });
            assert.equal(parsed.purchasePrice, 42.75);
            assert.deepEqual(inventoryPayload(parsed, item).updateMask.paths, []);
        }
        for (const purchasePrice of ["42,7.5", "-42", ".", "4e2"]) {
            assert.ok(!inventorySchema.safeParse({ ...values, purchasePrice }).success);
        }
        assert.equal(inventorySchema.parse({ ...values, purchasePrice: "0" }).purchasePrice, 0);
    });

    await t.test("unknown purchase prices stay blank and can be set to zero or cleared", () => {
        const unknown = { ...item, purchasePrice: undefined };
        const values = inventoryDefaults(unknown);
        const blank = inventoryCreateSchema.parse({ ...values, purchasePrice: "" });
        assert.equal(inventoryPayload(blank).purchasePrice, undefined);
        assert.deepEqual(inventoryPayload(blank, unknown).updateMask.paths, []);
        const cleared = inventoryPayload(blank, { ...item, purchasePrice: 0 });
        assert.equal(cleared.purchasePrice, undefined);
        assert.deepEqual(cleared.updateMask.paths, ["purchase_price"]);
        const free = inventoryPayload(inventorySchema.parse({ ...values, purchasePrice: "0,00" }), unknown);
        assert.equal(free.purchasePrice, 0);
        assert.deepEqual(free.updateMask.paths, ["purchase_price"]);
    });

    await t.test("manual assignment explains the unresolved mapping without resubmitting import metadata", async () => {
        const { InventoryForm } = await vite.ssrLoadModule("/src/widgets/inventory/inventory.form.tsx") as typeof Form;
        const old = { ...item, roomId: undefined, roomMappingIssue: "Несколько подходящих помещений" };
        const html = renderToStaticMarkup(createElement(InventoryForm, { options, item: old, onSaved() {} }));
        assert.ok(html.includes(old.roomMappingIssue));
        const values = inventorySchema.parse({ ...inventoryDefaults(old), roomId: "room-A" });
        const payload = inventoryPayload(values, old);
        assert.deepEqual(payload.updateMask.paths, ["room_id"]);
        assert.ok(!("roomMappingIssue" in payload));
        assert.ok(!("infrastructureId" in payload));
    });

    await t.test("identical room labels include a distinguishing ID", () => {
        const same = roomOptions([room("room-B", "Корпус"), room("room-A", "Корпус")]);
        assert.equal(same.length, 2);
        for (const option of same) assert.ok(option.label.endsWith(option.value));
    });

    await t.test("the picker retains a selection outside the loaded page and distinguishes namesakes by exact ID", async () => {
        const { InventoryForm } = await vite.ssrLoadModule("/src/widgets/inventory/inventory.form.tsx") as typeof Form;
        const render = (record?: Inventory) => renderToStaticMarkup(createElement(InventoryForm, { options, item: record, onSaved() {} }));
        const named = { ...item, responsibleFullName: "Сотрудник Тестовый" };
        assert.match(render(), /aria-label="Ответственный: Не назначен"/);
        assert.match(render(item), /aria-label="Ответственный: ID 9007199254740993"/);
        assert.match(render(named), /aria-label="Ответственный: Сотрудник Тестовый · ID 9007199254740993"/);
        assert.doesNotMatch(render(named), /<input[^>]*name="responsibleUserId"/);
        const nextId = item.responsibleUserId + 1n;
        assert.notEqual(responsibleLabel(nextId, named.responsibleFullName), responsibleLabel(item.responsibleUserId, named.responsibleFullName));
        const values = inventorySchema.parse({ ...inventoryDefaults(named), responsibleUserId: String(nextId) });
        const changed = inventoryPayload(values, named);
        assert.deepEqual(changed.updateMask.paths, ["responsible_user_id"]);
        assert.equal(changed.responsibleUserId, nextId);
        assert.equal(inventoryPayload(values).responsibleUserId, nextId);
        assert.ok(!("responsibleFullName" in changed));
    });

    await t.test("an invalid legacy ID can be preserved but never assigned", () => {
        const legacy = { ...item, responsibleUserId: -7n };
        const values = { ...inventoryDefaults(legacy), title: "Тест" };
        const edit = inventoryEditSchema(legacy.responsibleUserId);
        assert.deepEqual(inventoryPayload(edit.parse(values), legacy).updateMask.paths, ["title"]);
        assert.ok(!inventoryCreateSchema.safeParse(values).success);
        assert.ok(!edit.safeParse({ ...values, responsibleUserId: "-8" }).success);
    });

    await t.test("employee lookup debounces typing, cancels stale pages and reports errors for retry", async t => {
        const { searchInventoryEmployees, inventoryClient } =
            await vite.ssrLoadModule("/src/widgets/inventory/inventory.api.ts") as typeof Api;
        t.mock.timers.enable({ apis: ["setTimeout"] });
        const old = Promise.withResolvers<{ nextOffset: number }>();
        const rpc = t.mock.method(inventoryClient, "inventoryEmployeeSearch", () => old.promise);
        const done = t.mock.fn();
        const cancel = searchInventoryEmployees({ query: "", offset: 50, debounce: false }, done);
        t.mock.timers.tick(0);
        assert.equal(rpc.mock.callCount(), 1);
        assert.deepEqual(rpc.mock.calls[0].arguments[0], { query: "", offset: 50 });
        cancel();
        assert.ok(rpc.mock.calls[0].arguments[1].signal.aborted);
        const stopTyping = searchInventoryEmployees({ query: "Т", offset: 0, debounce: true }, done);
        t.mock.timers.tick(299);
        stopTyping();
        const latest = { nextOffset: 0 };
        rpc.mock.mockImplementation(async () => latest);
        searchInventoryEmployees({ query: " Тест ", offset: 0, debounce: true }, done);
        t.mock.timers.tick(299);
        assert.equal(rpc.mock.callCount(), 1);
        t.mock.timers.tick(1);
        await Promise.resolve();
        assert.deepEqual(rpc.mock.calls[1].arguments[0], { query: "Тест", offset: 0 });
        old.resolve({ nextOffset: 100 });
        await old.promise;
        assert.equal(done.mock.callCount(), 1);
        assert.deepEqual(done.mock.calls[0].arguments, [latest]);
        rpc.mock.mockImplementation(async () => { throw new Error("offline"); });
        searchInventoryEmployees({ query: "Тест", offset: 0, debounce: false }, done);
        t.mock.timers.tick(0);
        await Promise.resolve();
        assert.deepEqual(done.mock.calls[1].arguments, []);
    });

    await t.test("updates preserve untouched values and can assign unmapped assets manually", () => {
        const values = inventorySchema.parse(inventoryDefaults(item));
        const unchanged = inventoryPayload(values, item);
        assert.equal(unchanged.roomId, undefined);
        assert.equal(unchanged.purchaseDate, item.purchaseDate);
        assert.equal(unchanged.responsibleUserId, item.responsibleUserId);
        assert.ok(!("infrastructureId" in unchanged));
        const moved = inventoryPayload({ ...values, roomId: "room-A", purchaseDate: "", purchasePrice: 0, responsibleUserId: "" }, item);
        assert.deepEqual(moved.updateMask.paths, ["purchase_price", "purchase_date", "responsible_user_id", "room_id"]);
        assert.equal(moved.roomId, "room-A");
        assert.equal(moved.purchaseDate, undefined);
        assert.equal(moved.purchasePrice, 0);
        assert.equal(moved.responsibleUserId, 0n);
        const old = { ...item, roomId: undefined };
        const unmapped = inventorySchema.parse(inventoryDefaults(old));
        assert.equal(inventoryPayload(unmapped, old).roomId, undefined);
        assert.equal(inventoryPayload({ ...unmapped, roomId: "room-B" }, old).roomId, "room-B");
    });

    await t.test("manual assignment preserves whitespace in existing identifiers and titles", () => {
        const old = { ...item, roomId: undefined, title: " Old ", inventoryNumber: "001 " };
        const values = inventorySchema.parse({ ...inventoryDefaults(old), roomId: "room-A" });
        const payload = inventoryPayload(values, old);
        assert.deepEqual(payload.updateMask.paths, ["room_id"]);
        assert.equal(payload.title, old.title);
        assert.equal(payload.inventoryNumber, old.inventoryNumber);
        assert.equal(payload.roomId, "room-A");
        assert.ok(!inventorySchema.safeParse({ ...values, title: " " }).success);
        assert.ok(!inventorySchema.safeParse({ ...values, inventoryNumber: " " }).success);
    });

    await t.test("purchase dates round-trip through local midnight in Vladivostok", async t => {
        const previous = process.env.TZ;
        t.after(() => {
            if (previous === undefined) delete process.env.TZ;
            else process.env.TZ = previous;
        });
        process.env.TZ = "Asia/Vladivostok";
        const { formatDate } = await vite.ssrLoadModule("/src/features/utils/date.ts");
        const purchaseDate = timestampFromDate(new Date("2026-03-14T00:00:00+10:00"));
        const old = { ...item, purchaseDate };
        const values = inventorySchema.parse(inventoryDefaults(old));
        assert.match(formatDate("date", purchaseDate), /^14 /);
        assert.equal(values.purchaseDate, "2026-03-14");
        assert.equal(inventoryPayload(values, old).purchaseDate, purchaseDate);
        const changed = inventoryPayload({ ...values, purchaseDate: "2026-03-15" }, old);
        assert.deepEqual(changed.purchaseDate, timestampFromDate(new Date("2026-03-15T00:00:00+10:00")));
        assert.match(formatDate("date", changed.purchaseDate), /^15 /);
    });

    await t.test("a stale API returning all assets cannot populate a room or the unmapped filter", async () => {
        const { fetchInventory, inventoryClient } =
            await vite.ssrLoadModule("/src/widgets/inventory/inventory.api.ts") as typeof Api;
        const signal = new AbortController().signal;
        const rpc = t.mock.method(inventoryClient, "inventoryFetch", async () => ({ list: [item] }));
        assert.deepEqual(await fetchInventory({ roomId: "room-B" }, signal), [item]);
        assert.deepEqual(rpc.mock.calls[0].arguments, [{ roomId: "room-B" }, { signal }]);
        await assert.rejects(fetchInventory({ roomId: "room-A" }, signal), /фильтру/);
        await assert.rejects(fetchInventory({ unmapped: true }, signal), /фильтру/);
        assert.deepEqual(await fetchInventory({}, signal), [item]);
    });

    await t.test("a late save after Escape cannot close another edit or a reopened edit", async () => {
        const { useInventory } = await vite.ssrLoadModule("/src/widgets/inventory/Inventory.fn.tsx") as typeof Hooks;
        for (const nextId of [2n, 1n]) {
            let finishFirstSave: () => void;
            let step = 0;
            function EditSequence() {
                const { modal } = useInventory({});
                switch (step++) {
                    case 0:
                        modal.openModal("update", 1n);
                        break;
                    case 1:
                        finishFirstSave = modal.onSaved;
                        modal.onOpenChange(false);
                        break;
                    case 2:
                        assert.equal(modal.open, false);
                        modal.openModal("update", nextId);
                        break;
                    case 3:
                        finishFirstSave();
                        break;
                    case 4:
                        assert.equal(modal.open, true);
                        assert.equal(modal.id, nextId);
                        modal.onSaved();
                        break;
                    case 5:
                        assert.equal(modal.open, false);
                }
                return null;
            }
            renderToStaticMarkup(createElement(EditSequence));
            assert.equal(step, 6);
        }
    });

    await t.test("saved inventory links use one room filter and ignore blank rooms and false flags", async () => {
        const { default: InventoryPage } = await vite.ssrLoadModule("/src/page/Inventory.tsx");
        const render = (search: string) => renderToStaticMarkup(createElement(MemoryRouter,
            { initialEntries: ["/lk/inventory?" + search] }, createElement(InventoryPage)));
        const byRoom = render("room=building-1%2F205&unmapped=1");
        assert.match(byRoom, /Помещение: building-1\/205/);
        assert.match(byRoom, /Сбросить/);
        assert.match(byRoom, /Поиск по ШК, серийному номеру или названию/);
        assert.match(render("room=%20&unmapped=true"), /Помещение: Помещение не сопоставлено/);
        for (const query of ["room=", "unmapped=0", "unmapped=false"]) {
            assert.match(render(query), /Помещение: Все помещения/);
            assert.doesNotMatch(render(query), /Сбросить/);
        }
    });

    await t.test("fetch can open details but only post exposes write actions", async t => {
        const { useUserProvider } = await vite.ssrLoadModule("/src/features/provider/user.provider.ts");
        const { InventoryList } = await vite.ssrLoadModule("/src/widgets/inventory/inventory.ui.tsx");
        const { default: InventoryPage } = await vite.ssrLoadModule("/src/page/Inventory.tsx");
        let permission = "inventory.fetch";
        t.mock.method(useUserProvider.getInitialState(), "hasPermission", (...codes: string[]) => codes.includes(permission));
        const render = (secondPrice?: number) => renderToStaticMarkup(createElement(MemoryRouter, null,
            createElement(InventoryPage), createElement(InventoryList, {
                state: { modal: { open: false }, labels: new Map(options.map(({ value, label }) => [value, label])) },
                list: [item, { ...item, id: 2n, responsibleUserId: 25n, responsibleFullName: "Сотрудник Тестовый",
                    purchasePrice: secondPrice, roomId: undefined, roomMappingIssue: "Не найдено на плане" }],
                isLoading: false, isEmpty: false, isError: false,
            })));
        const readOnly = render();
        assert.match(readOnly, /Подробнее/);
        assert.match(readOnly, /ID 9007199254740993/);
        assert.match(readOnly, /Сотрудник Тестовый · ID 25/);
        assert.match(readOnly, /42,75/);
        assert.doesNotMatch(readOnly, /0,00/);
        assert.match(render(0), /0,00/);
        assert.match(readOnly, /Помещение не сопоставлено/);
        assert.match(readOnly, /Не найдено на плане/);
        assert.ok(readOnly.includes(options[1].label));
        assert.ok(!readOnly.includes(options[0].label));
        permission = "inventory.post";
        const writable = render();
        for (const action of ["Добавить объект", "Изменить", "Удалить"]) {
            assert.ok(!readOnly.includes(action));
            assert.ok(writable.includes(action));
        }
    });

    await t.test("local search handles names and both numbers after filtering", () => {
        for (const search of ["ноут", " qa-1 ", "snX", ""]) assert.deepEqual(searchInventory([item], search), [item]);
        assert.deepEqual(searchInventory([item], "missing"), []);
    });
});
