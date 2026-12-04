import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { ROUTE } from "../src/shared/config/path.ts";
import type * as SidebarNavigation from "../src/widgets/layout/sidebar/nav.ts";

test("the room directory is listed in general navigation for users allowed to open it", async (t) => {
    const vite = await createServer({
        root: fileURLToPath(new URL("../", import.meta.url)),
        optimizeDeps: { noDiscovery: true },
        server: { middlewareMode: true, ws: false },
    });
    t.after(() => vite.close());
    const { visibleGroups } = await vite.ssrLoadModule("/src/widgets/layout/sidebar/nav.ts") as typeof SidebarNavigation;

    for (const permission of ["infrastructure.fetch", "infrastructure.post", "schedule_catalog.post", "schedule_drafts.post"]) {
        const groups = visibleGroups(() => false, (...permissions) => permissions.includes(permission));
        const directoryGroups = groups.filter(group => group.items.some(item => item.url === ROUTE.FACILITIES));
        assert.deepEqual(directoryGroups.map(group => group.label), ["Навигация"], permission);
        const items = directoryGroups[0].items;
        const index = items.findIndex(item => item.url === ROUTE.FACILITIES);
        assert.equal(items[index].title, "Реестр помещений", permission);
        if (permission.startsWith("infrastructure.")) {
            assert.equal(items[index - 1]?.url, ROUTE.USER.INFRASTRUCTURE, permission);
        }
    }

    const groups = visibleGroups(() => false, (...permissions) => permissions.includes("schedule_assignments.post"));
    const items = groups.flatMap(group => group.items);
    assert.ok(items.some(item => item.url === ROUTE.SCHEDULA_PLANNER));
    assert.ok(items.every(item => item.url !== ROUTE.FACILITIES));
});
