import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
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

test("Excel import follows the directory even when the path ends with a slash", async (t) => {
    const vite = await loadPortal(t);
    for (const [page, path, kind] of [
        ["Student", "/lk/students", "Студенты"],
        ["Employee", "/lk/employees", "Сотрудники"],
        ["User", "/lk/users", "Сотрудники"],
    ]) {
        const { default: Directory } = await vite.ssrLoadModule(`/src/page/${page}.tsx`);
        for (const url of [path, path + "/"]) {
            const html = renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: [url] }, createElement(Directory)));
            assert.ok(html.includes(`aria-label="Загрузить из Excel: ${kind}"`), url);
        }
    }
});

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

test("purchase decisions require a department and deletion follows the request permissions", async (t) => {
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
            const forward = html.match(/<button[^>]*>Согласовать → в реализующий отдел/);
            assert.ok(forward);
            assert.equal(forward[0].includes("disabled="), !suggestedDepartment);
        }
    }
});
