import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { createServer } from "vite";
import type * as MapRooms from "../src/widgets/facilities/use-map-rooms.ts";

test("the basic map uses one credentialed projection, even for multiple contours and legacy links", async t => {
    const vite = await createServer({
        root: fileURLToPath(new URL("../", import.meta.url)), ssr: { noExternal: ["@fesmu/contract"] },
        optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, ws: false },
    });
    t.after(() => vite.close());
    const { fetchBasicMap } = await vite.ssrLoadModule("/src/widgets/facilities/use-map-rooms.ts") as typeof MapRooms;
    const { BasicMapPage } = await vite.ssrLoadModule("/src/page/Infrastructure.tsx");
    const { useUserProvider } = await vite.ssrLoadModule("/src/features/provider/user.provider.ts");
    const { ENV } = await vite.ssrLoadModule("/src/shared/config/env.ts");
    const requests: string[] = [];
    const polygon = [[0, 0], [1, 0], [1, 1]];
    t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
        requests.push(url);
        assert.equal(init.credentials, "include");
        assert.equal(init.cache, "no-store");
        return Response.json({ building: 1, floors: [{
            floor: 2, outline: polygon, rooms: ["210А", "", "205", "205", ""].map(number => ({ number, polygon })),
        }] });
    });
    const map = await fetchBasicMap(new AbortController().signal);
    assert.deepEqual(requests, [ENV.API + "/facilities/map"]);
    assert.deepEqual(map.floors[0].rooms.map(room => room.number), ["210А", "", "205", "205", ""]);
    assert.equal(map.rooms.size, 2);
    assert.deepEqual(map.options.map(option => option.label), ["№ 205 · 2 этаж", "№ 210А · 2 этаж"]);
    assert.deepEqual(map.rooms.get(map.options[0].value), { id: "2:205", roomNumber: "205", floor: 2 });

    let permission = "";
    t.mock.method(useUserProvider.getInitialState(), "hasPermission", (...codes: string[]) => codes.includes(permission));
    const render = () => renderToStaticMarkup(createElement(MemoryRouter, {
        initialEntries: ["/lk/infrastructure/map?view=list&room=123&facility=private-id"],
    }, createElement(BasicMapPage)));
    const html = render();
    assert.match(html, /Карта помещений/);
    assert.doesNotMatch(html, /Подробная карта|реестр|инвентарь|private-id/iu);
    permission = "infrastructure.fetch";
    assert.match(render(), /href="\/lk\/infrastructure\?view=model"/);
});
