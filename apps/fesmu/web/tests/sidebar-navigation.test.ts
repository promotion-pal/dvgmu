import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { createServer } from "vite";
import type * as Paths from "../src/shared/config/path.ts";
import type * as SidebarNavigation from "../src/widgets/layout/sidebar/nav.ts";

async function navigationFixture(t: TestContext) {
    const vite = await createServer({
        root: fileURLToPath(new URL("../", import.meta.url)),
        optimizeDeps: { noDiscovery: true },
        server: { middlewareMode: true, ws: false },
    });
    t.after(() => vite.close());
    const { ROUTE } = await vite.ssrLoadModule("/src/shared/config/path.ts") as typeof Paths;
    return { vite, ROUTE };
}

test("navigation shows Schedula and hides the legacy timetable even with full access", async (t) => {
    const { vite, ROUTE } = await navigationFixture(t);
    const { visibleGroups } = await vite.ssrLoadModule("/src/widgets/layout/sidebar/nav.ts") as typeof SidebarNavigation;
    const all = visibleGroups(() => true, () => true).flatMap(group => group.items.map(item => item.url));
    assert.ok(!all.includes(ROUTE.MY.SCHEDULE));
    assert.ok(!all.includes(ROUTE.STUDY.SCHEDULE));
    assert.ok(all.includes(ROUTE.STUDY.SCHEDULE_HALL));
    assert.ok(all.includes(ROUTE.STUDY.COMPUTER_CLASS));

    const basic = visibleGroups(() => false, () => false).flatMap(group => group.items.map(item => item.url));
    assert.ok(basic.includes(ROUTE.SCHEDULA));
    assert.ok(!basic.includes(ROUTE.SCHEDULA_PLANNER));
    assert.ok(!basic.includes(ROUTE.SCHEDULA_WORKLOAD));
});

test("infrastructure navigation lists only the pages each user can open", async (t) => {
    const { vite, ROUTE } = await navigationFixture(t);
    const { visibleGroups } = await vite.ssrLoadModule("/src/widgets/layout/sidebar/nav.ts") as typeof SidebarNavigation;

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

test("only the current infrastructure page is active with or without a trailing slash", async (t) => {
    const { vite, ROUTE } = await navigationFixture(t);
    const { AppSidebar } = await vite.ssrLoadModule("/src/widgets/layout/sidebar/app-sidebar.tsx");
    const { SidebarProvider } = await vite.ssrLoadModule("/src/shared/ui/sidebar.tsx");
    const { useUserProvider } = await vite.ssrLoadModule("/src/features/provider/user.provider.ts");
    t.mock.method(useUserProvider.getInitialState(), "hasPermission", (...codes: string[]) => codes.includes("infrastructure.fetch"));

    for (const url of [ROUTE.USER.INFRASTRUCTURE, ROUTE.FACILITIES]) {
        for (const entry of [url, url + "/"]) {
            const html = renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: [entry] },
                createElement(SidebarProvider, null, createElement(AppSidebar))));
            const active = [...html.matchAll(/<a\b[^>]*>/g)].filter(([tag]) => tag.includes('data-active="true"'));
            assert.equal(active.length, 1, entry);
            assert.ok(active[0][0].includes(`href="${url}"`), entry);
        }
    }
});
