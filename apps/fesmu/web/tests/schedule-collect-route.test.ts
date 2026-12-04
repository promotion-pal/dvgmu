import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { createServer } from "vite";

test("the published schedule collection URL explains that submissions are paused", async (t) => {
    const vite = await createServer({
        root: fileURLToPath(new URL("../", import.meta.url)),
        optimizeDeps: { noDiscovery: true },
        server: { middlewareMode: true, ws: false },
    });
    t.after(() => vite.close());
    const { default: App } = await vite.ssrLoadModule("/src/App.tsx");
    const html = renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: ["/schedule/collect"] }, createElement(App)));
    assert.match(html, /Приём сведений о занятиях временно приостановлен/);
    assert.doesNotMatch(html, /<form\b/);
});
