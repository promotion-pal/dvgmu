import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { createServer } from "vite";
import type * as Paths from "../src/shared/config/path.ts";
import type * as Navigation from "../src/widgets/layout/navigation.ts";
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

test("task menu and direct links require the same grants", async (t) => {
    const { vite, ROUTE } = await navigationFixture(t);
    const { visibleGroups } = await vite.ssrLoadModule("/src/widgets/layout/sidebar/nav.ts") as typeof SidebarNavigation;
    const { TaskAccessContext } = await vite.ssrLoadModule("/src/features/tasks/task-access.ts");
    const { TaskAccessGate } = await vite.ssrLoadModule("/src/features/tasks/TaskAccessProvider.tsx");
    const pages = [
        [ROUTE.ASSIGNED_TASKS, "canExecute"],
        [ROUTE.WORK_QUEUES, "canViewQueues"],
        [ROUTE.TASK_SLA_REPORT, "canViewAnalytics"],
    ] as const;
    for (const rights of [
        undefined,
        { canExecute: false, canViewQueues: false, canViewAnalytics: false },
        { canExecute: true, canViewQueues: false, canViewAnalytics: false },
        { canExecute: false, canViewQueues: true, canViewAnalytics: true },
        { canExecute: false, canViewQueues: false, canViewAnalytics: true },
    ]) {
        const urls = visibleGroups(() => false, () => false, [], null, rights)
            .flatMap(group => group.items.map(item => item.url));
        for (const url of [ROUTE.TASKS, ROUTE.MY_TASKS, ROUTE.TASK_REVIEW]) assert.ok(urls.includes(url));
        for (const [url, requires] of pages) {
            const allowed = rights?.[requires] ?? false;
            assert.equal(urls.includes(url), allowed, url);
            const html = renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: [url] },
                createElement(TaskAccessContext.Provider, { value: { rights, failed: false } },
                    createElement(Routes, null,
                        createElement(Route, { element: createElement(TaskAccessGate, { requires }) },
                            createElement(Route, { path: url, element: "protected" }))))));
            assert.equal(html.includes("protected"), allowed, url);
        }
    }
});

test("LK actions open only their own portal modules", async (t) => {
    const { vite, ROUTE } = await navigationFixture(t);
    const { visibleGroups } = await vite.ssrLoadModule("/src/widgets/layout/sidebar/nav.ts") as typeof SidebarNavigation;
    const pages = [ROUTE.DORMITORY, ROUTE.TESTING, ROUTE.GRADES, ROUTE.CLINIC_CONTENT, ROUTE.SURVEY_DASHBOARD];
    for (const [permission, page] of [
        ["dormitory.register", ROUTE.DORMITORY], ["dormitory.view", ROUTE.DORMITORY],
        ["test.current_manage", ROUTE.TESTING], ["test.results_approve", ROUTE.TESTING],
        ["clinic.content_manage", ROUTE.CLINIC_CONTENT], ["analytics.fetch", ROUTE.SURVEY_DASHBOARD],
        ["deanery.fetch", ROUTE.GRADES], ["tasks.post", ""],
    ]) {
        const urls = visibleGroups(() => false, (...codes) => codes.includes(permission))
            .flatMap(group => group.items.map(item => item.url)).filter(url => pages.includes(url));
        assert.deepEqual(urls, page ? [page] : [], permission);
    }
});

test("portal sections preserve every authorized destination across permission sets", async (t) => {
    const { vite } = await navigationFixture(t);
    const { visibleGroups } = await vite.ssrLoadModule("/src/widgets/layout/sidebar/nav.ts") as typeof SidebarNavigation;
    const { sectionGroups } = await vite.ssrLoadModule("/src/widgets/layout/navigation.ts") as typeof Navigation;
    for (const allowed of [
        visibleGroups(() => false, () => false),
        visibleGroups(() => false, (...codes) => codes.includes("infrastructure.fetch")),
        visibleGroups(() => true, () => true, [], null, { canExecute: true, canViewQueues: true, canViewAnalytics: true }),
    ]) {
        const sections = sectionGroups(allowed);
        assert.ok(sections.every(section => section.items.length));
        const urls = sections.flatMap(section => section.items.map(item => item.url));
        assert.deepEqual(urls.sort(), allowed.flatMap(group => group.items.map(item => item.url)).sort());
        assert.equal(new Set(urls).size, urls.length);
        for (const section of sections) {
            const titles = section.items.map(item => item.title);
            assert.equal(new Set(titles).size, titles.length, section.label);
        }
    }
});

test("recent sections move repeat visits to the front and retain five distinct destinations", async (t) => {
    const { vite } = await navigationFixture(t);
    const { recentSections } = await vite.ssrLoadModule("/src/widgets/layout/navigation.ts") as typeof Navigation;
    const original = ["a", "b", "c", "d", "e"];
    assert.deepEqual(recentSections(original, "b"), ["b", "a", "c", "d", "e"]);
    assert.deepEqual(recentSections(original, "f"), ["f", "a", "b", "c", "d"]);
    assert.deepEqual(recentSections(["c", "c", "b"], "a"), ["a", "c", "b"]);
});
