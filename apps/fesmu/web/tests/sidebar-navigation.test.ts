import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { ROUTE } from "../src/shared/config/path.ts";
import type * as AccessConfig from "../src/shared/config/access.ts";
import type * as SidebarNavigation from "../src/widgets/layout/sidebar/nav.ts";

test("navigation preserves schedule links and restricts room pages by access", async (t) => {
    const vite = await createServer({
        root: fileURLToPath(new URL("../", import.meta.url)),
        optimizeDeps: { noDiscovery: true },
        server: { middlewareMode: true, ws: false },
    });
    t.after(() => vite.close());
    const { visibleGroups } = await vite.ssrLoadModule("/src/widgets/layout/sidebar/nav.ts") as typeof SidebarNavigation;
    const { ACCESS } = await vite.ssrLoadModule("/src/shared/config/access.ts") as typeof AccessConfig;

    const student = visibleGroups((...roles) => roles.includes(ACCESS.STUDENT[0]), () => false);
    assert.ok(student.find(group => group.label === "Студенту")?.items.some(item => item.url === ROUTE.MY.SCHEDULE));
    const scheduler = visibleGroups(() => false, (...permissions) => permissions.includes("schedule.post"));
    assert.ok(scheduler.find(group => group.label === "Учёба")?.items.some(item => item.url === ROUTE.STUDY.SCHEDULE));

    for (const permission of ["infrastructure.fetch", "infrastructure.post", "schedule_catalog.post", "schedule_drafts.post"]) {
        const groups = visibleGroups(() => false, (...permissions) => permissions.includes(permission));
        const directoryGroups = groups.filter(group => group.items.some(item => item.url === ROUTE.FACILITIES));
        assert.deepEqual(directoryGroups.map(group => group.label), ["Инфраструктура"], permission);
        const expected = [{ url: ROUTE.FACILITIES, title: "Реестр помещений" }];
        if (permission.startsWith("infrastructure.")) {
            expected.push({ url: ROUTE.USER.INFRASTRUCTURE, title: "Инфраструктура" });
        }
        assert.deepEqual(directoryGroups[0].items.map(({ url, title }) => ({ url, title })), expected, permission);
    }

    const groups = visibleGroups(() => false, (...permissions) => permissions.includes("schedule_assignments.post"));
    assert.ok(groups.every(group => group.label !== "Инфраструктура"));
    const items = groups.flatMap(group => group.items);
    assert.ok(items.some(item => item.url === ROUTE.SCHEDULA_PLANNER));
    assert.ok(items.every(item => item.url !== ROUTE.FACILITIES));
});
