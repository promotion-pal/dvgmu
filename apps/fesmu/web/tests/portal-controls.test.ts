import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

async function loadPortal(t: TestContext) {
    const vite = await createServer({
        root: fileURLToPath(new URL("../", import.meta.url)),
        optimizeDeps: { noDiscovery: true },
        server: { middlewareMode: true, ws: false },
    });
    t.after(() => vite.close());
    return vite;
}

test("purchase layout highlights the visible view when returning from a code tree", async (t) => {
    const vite = await loadPortal(t);
    const { PurchaseFilterBar } = await vite.ssrLoadModule("/src/widgets/purchase-v3/purchase-v3.filters.tsx");
    const { usePurchaseV3 } = await vite.ssrLoadModule("/src/widgets/purchase-v3/purchase-v3.fn.ts");
    for (const [lotLayout, label] of [["ktru", "По кодам КТРУ"], ["okpd2", "По кодам ОКПД2"], ["list", "Списком"]]) {
        for (const view of ["lots", "requests", "tasks"]) {
            function Filters() {
                const state = { ...usePurchaseV3(), view, lotLayout };
                return createElement(PurchaseFilterBar, { state });
            }
            const html = renderToStaticMarkup(createElement(Filters));
            const selected = Array.from(html.matchAll(/<button[^>]*aria-pressed="true"[^>]*>([^<]+)<\/button>/g), m => m[1]);
            assert.deepEqual(selected, [view === "lots" ? label : "Карточками"], view + "/" + lotLayout);
        }
    }
});

test("purchase deletion follows the request permissions", async (t) => {
    const vite = await loadPortal(t);
    const { RequestDetail } = await vite.ssrLoadModule("/src/widgets/purchase-v3/purchase-v3.ui.tsx");
    const { usePurchaseV3 } = await vite.ssrLoadModule("/src/widgets/purchase-v3/purchase-v3.fn.ts");
    const { PurchaseMove, PurchaseRequestStatus } = await vite.ssrLoadModule("/src/widgets/purchase-v3/purchase-v3.schema.ts");
    const { create } = await import("@bufbuild/protobuf");
    const { PurchaseRequestSchema } = await vite.ssrLoadModule("@fesmu/contract/fesmu/entity/v3/purchase.entity_pb");
    for (const remove of [true, false]) {
        for (const suggestedDepartment of [0, 3]) {
            function Detail() {
                const r = create(PurchaseRequestSchema, {
                    id: 42n, title: "Микроскоп", status: PurchaseRequestStatus.CURATOR_REVIEW,
                    suggestedDepartment, allowed: { remove, moves: [PurchaseMove.FORWARD] },
                });
                return createElement(RequestDetail, { r, state: usePurchaseV3(), onEdit() {} });
            }
            const html = renderToStaticMarkup(createElement(Detail));
            assert.equal(html.includes('aria-label="Удалить заявку №42"'), remove);
        }
    }
});

test("portal date and time pickers preserve native form values, bounds and disabled state", async (t) => {
    const vite = await loadPortal(t);
    const { Input } = await vite.ssrLoadModule("/src/shared/ui/input.tsx");
    for (const [type, min, max, label] of [
        ["date", "2026-12-01", "2026-12-31", "Выбрать дату"],
        ["time", "08:30", "18:45", "Выбрать время"],
        ["datetime-local", "2026-12-01T08:30:10", "2026-12-31T18:45:59", "Выбрать дату и время"],
    ]) {
        const html = renderToStaticMarkup(createElement(Input, {
            type, name: "start", min, max, defaultValue: min, step: 1, required: true, readOnly: true,
        }));
        for (const attr of [`type="${type}"`, 'name="start"', `value="${min}"`, `min="${min}"`, `max="${max}"`, 'step="1"', 'required=""']) {
            assert.ok(html.includes(attr), attr);
        }
        assert.match(html, /<button[^>]*disabled=/);
        assert.ok(html.includes(`aria-label="${label}"`));
    }
    assert.doesNotMatch(renderToStaticMarkup(createElement(Input, { type: "text" })), /<button/);
});

test("searchable room selections expose the complete label and the field error on the trigger", async (t) => {
    const vite = await loadPortal(t);
    const { SearchableFilterSelect } = await vite.ssrLoadModule("/src/shared/components/filter/filter-controls.tsx");
    const label = "Корпус № 1 · 2 эт. · 205 · Кабинет симуляционного обучения · 24 места";
    const render = (values: string[], fieldErrorId?: string) => renderToStaticMarkup(createElement(SearchableFilterSelect, {
        label: "Помещение", options: [{ value: "205", label }], values, fieldErrorId, wrap: true, onChange() {},
    }));
    const selected = render(["205"]);
    assert.ok(selected.includes('aria-label="Помещение: ' + label + '"'));
    assert.ok(selected.includes('>' + label + '</span>'));
    assert.doesNotMatch(selected, /aria-invalid="true"/);
    const invalid = render([], "hall-error");
    assert.match(invalid, /<button[^>]*aria-invalid="true"/);
    assert.match(invalid, /<button[^>]*aria-describedby="hall-error"/);
});

test("shared search fields have a visible caption alongside the specific search hint", async (t) => {
    const vite = await loadPortal(t);
    const { CommonSearchInput } = await vite.ssrLoadModule("/src/shared/components/filter/filter.tsx");
    const html = renderToStaticMarkup(createElement(CommonSearchInput, {
        value: "", placeholder: "Название, автор…", onChange() {},
    }));
    assert.match(html, /<label[^>]*>.*>Поиск<.*<input[^>]*type="search".*<\/label>/);
    assert.ok(html.includes('placeholder="Название, автор…"'));
});

test("suggestions preserve free text and only expose a combobox when choices are available", async (t) => {
    const vite = await loadPortal(t);
    const { Input } = await vite.ssrLoadModule("/src/shared/ui/input.tsx");
    for (const suggestions of [[], [""], ["Физиология", "Анатомия"]]) {
        const html = renderToStaticMarkup(createElement(Input, {
            name: "discipline", defaultValue: "Своя дисциплина", required: true, suggestions,
        }));
        assert.match(html, /name="discipline"/);
        assert.match(html, /value="Своя дисциплина"/);
        assert.match(html, /required=""/);
        assert.equal(html.includes('role="combobox"'), suggestions.some(Boolean));
        assert.equal(html.includes('aria-expanded="false"'), suggestions.some(Boolean));
        assert.doesNotMatch(html, /<datalist| suggestions=/);
    }
});
