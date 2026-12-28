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

async function navigationFixture(t: TestContext, localTasks = true) {
    const vite = await createServer({
        root: fileURLToPath(new URL("../", import.meta.url)),
        optimizeDeps: { noDiscovery: true },
        server: { middlewareMode: true, ws: false, watch: null },
    });
    t.after(() => vite.close());
    if (!localTasks) {
        const { ENV } = await vite.ssrLoadModule("/src/shared/config/env.ts");
        ENV.LOCAL_TASKS = false;
    }
    const { ROUTE } = await vite.ssrLoadModule("/src/shared/config/path.ts") as typeof Paths;
    return { vite, ROUTE };
}

test("favorite edits preserve changes made in another tab and can be retried", async (t) => {
    const { vite, ROUTE } = await navigationFixture(t);
    const { applyFavoriteChanges } = await vite.ssrLoadModule("/src/widgets/layout/portal-preferences.ts");
    const { SCHEDULA, EXAM_TEST, LIBRARY } = ROUTE;
    const initial = [SCHEDULA, EXAM_TEST, LIBRARY.CATALOG];
    const first = applyFavoriteChanges(initial, { [SCHEDULA]: false });
    const edits = { [EXAM_TEST]: false, [LIBRARY.MANUALS]: true };
    const second = applyFavoriteChanges(first, edits);
    assert.deepEqual(second, [LIBRARY.CATALOG, LIBRARY.MANUALS]);
    assert.deepEqual(applyFavoriteChanges(second, edits), second);
    assert.deepEqual(applyFavoriteChanges(first, { [SCHEDULA]: true }), [...first, SCHEDULA]);
});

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

test("infrastructure has one directory entry with the destination allowed by the user's permissions", async (t) => {
    const { vite, ROUTE } = await navigationFixture(t);
    const { visibleGroups } = await vite.ssrLoadModule("/src/widgets/layout/sidebar/nav.ts") as typeof SidebarNavigation;

    const map = { url: ROUTE.FACILITIES_MAP, title: "Карта помещений" };
    const basic = visibleGroups(() => false, () => false).flatMap(group => group.items);
    assert.deepEqual(basic.filter(item => item.url.startsWith(ROUTE.USER.INFRASTRUCTURE))
        .map(({ url, title }) => ({ url, title })), [map]);
    assert.ok(!basic.some(item => item.url === ROUTE.USER.INVENTORY));

    for (const permission of ["infrastructure.fetch", "infrastructure.post", "schedule_catalog.post", "schedule_drafts.post"]) {
        const groups = visibleGroups(() => false, (...permissions) => permissions.includes(permission));
        assert.equal(groups.some(group => group.items.some(item => item.url === ROUTE.SCHEDULA_SUBJECTS)),
            permission === "schedule_catalog.post" || permission === "schedule_drafts.post", permission);
        const url = permission.startsWith("infrastructure.") ? ROUTE.USER.INFRASTRUCTURE : ROUTE.FACILITIES;
        assert.deepEqual(groups.find(group => group.label === "Инфраструктура")?.items
            .map(({ url, title }) => ({ url, title })), [map, { url, title: "Инфраструктура" }], permission);
    }

    const groups = visibleGroups(() => false, (...permissions) => permissions.includes("schedule_assignments.post"));
    assert.deepEqual(groups.find(group => group.label === "Инфраструктура")?.items
        .map(({ url, title }) => ({ url, title })), [map]);
    const items = groups.flatMap(group => group.items);
    assert.ok(items.some(item => item.url === ROUTE.SCHEDULA_PLANNER));
    assert.ok(items.every(item => item.url !== ROUTE.FACILITIES && item.url !== ROUTE.SCHEDULA_SUBJECTS));
});

test("only the current infrastructure page is active with or without a trailing slash", async (t) => {
    const { vite, ROUTE } = await navigationFixture(t);
    const { AppSidebar } = await vite.ssrLoadModule("/src/widgets/layout/sidebar/app-sidebar.tsx");
    const { SidebarProvider } = await vite.ssrLoadModule("/src/shared/ui/sidebar.tsx");
    const { useUserProvider } = await vite.ssrLoadModule("/src/features/provider/user.provider.ts");
    t.mock.method(useUserProvider.getInitialState(), "hasPermission", (...codes: string[]) => codes.includes("infrastructure.fetch"));

    for (const url of [ROUTE.FACILITIES_MAP, ROUTE.USER.INFRASTRUCTURE, ROUTE.FACILITIES]) {
        for (const entry of [url, url + "/"]) {
            const html = renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: [entry] },
                createElement(SidebarProvider, null, createElement(AppSidebar))));
            const active = [...html.matchAll(/<a\b[^>]*>/g)].filter(([tag]) => tag.includes('data-active="true"'));
            assert.equal(active.length, 1, entry);
            assert.ok(active[0][0].includes(`href="${url === ROUTE.FACILITIES ? ROUTE.USER.INFRASTRUCTURE : url}"`), entry);
        }
    }
});

test("opening restricted demo purchases does not mark regular purchases as visited", async (t) => {
    const { vite, ROUTE } = await navigationFixture(t);
    const { AppSidebar } = await vite.ssrLoadModule("/src/widgets/layout/sidebar/app-sidebar.tsx");
    const { SidebarProvider } = await vite.ssrLoadModule("/src/shared/ui/sidebar.tsx");
    const { useUserProvider } = await vite.ssrLoadModule("/src/features/provider/user.provider.ts");
    const { UserRole } = await vite.ssrLoadModule("@fesmu/contract/fesmu/enum/v1/user.enum_pb");
    useUserProvider.setState({ user: { roles: [UserRole.STAFF], permissions: [] } });
    const html = renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: [ROUTE.PURCHASE.V2] },
        createElement(SidebarProvider, null, createElement(AppSidebar))));
    assert.ok(html.includes(`href="${ROUTE.PURCHASE.V3}"`));
    assert.ok(!html.includes('data-active="true"'));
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
        { canExecute: false, canViewQueues: false, canViewAnalytics: false, reviewCount: 1 },
        { canExecute: false, canViewQueues: false, canViewAnalytics: false },
        { canExecute: true, canViewQueues: false, canViewAnalytics: false },
        { canExecute: false, canViewQueues: true, canViewAnalytics: true },
        { canExecute: false, canViewQueues: false, canViewAnalytics: true },
    ]) {
        const urls = visibleGroups(() => false, () => false, [], null, rights)
            .flatMap(group => group.items.map(item => item.url));
        assert.ok(urls.includes(ROUTE.MY_TASKS));
        assert.equal(urls.includes(ROUTE.TASK_WORK), !!rights && Object.values(rights).some(Boolean));
        const { workSections } = await vite.ssrLoadModule("/src/features/tasks/workspace.ts");
        const tabs = workSections(rights, false).map((link: { to: string }) => link.to);
        assert.equal(tabs.includes(ROUTE.TASK_REVIEW), !!(rights?.reviewCount || rights?.canExecute || rights?.canViewQueues));
        for (const [url, requires] of pages) {
            const allowed = rights?.[requires] ?? false;
            assert.equal(urls.includes(url), false, url);
            assert.equal(tabs.includes(url), allowed, url);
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
    const { vite, ROUTE } = await navigationFixture(t);
    const { UserRole } = await vite.ssrLoadModule("@fesmu/contract/fesmu/enum/v1/user.enum_pb");
    const { visibleGroups } = await vite.ssrLoadModule("/src/widgets/layout/sidebar/nav.ts") as typeof SidebarNavigation;
    const { sectionGroups, quickActions, searchSections } = await vite.ssrLoadModule("/src/widgets/layout/navigation.ts") as typeof Navigation;
    const { ADMIN, STAFF, TEACHER, STUDENT, UNSPECIFIED } = UserRole;
    const combined = visibleGroups(() => true, () => true, [ADMIN, STAFF, STUDENT], null,
        { canExecute: true, canViewQueues: true, canViewAnalytics: true });
    for (const [role, allowed] of [
        [UNSPECIFIED, visibleGroups(() => false, () => false)],
        [TEACHER, visibleGroups((...roles) => roles.includes(TEACHER), () => false, [TEACHER])],
        [STAFF, visibleGroups((...roles) => roles.includes(STAFF), () => false, [STAFF])],
        [STAFF, visibleGroups(() => false, (...codes) => codes.includes("infrastructure.fetch"), [STAFF], null,
            { canExecute: true, canViewQueues: false, canViewAnalytics: false })],
        [ADMIN, visibleGroups(() => true, () => true, [ADMIN])],
        [ADMIN, combined], [STAFF, combined], [STUDENT, combined],
    ] as const) {
        const sections = sectionGroups(allowed, role);
        assert.ok(sections.every(section => section.items.length));
        const items = sections.flatMap(section => section.items);
        const urls = items.map(item => item.url);
        assert.deepEqual(urls.sort(), allowed.flatMap(group => group.items.map(item => item.url)).sort());
        assert.equal(new Set(urls).size, urls.length);
        const actions = quickActions(role, items).map(action => action.url);
        assert.ok(actions.every(url => urls.includes(url)));
        assert.equal(new Set(actions).size, actions.length);
        for (const action of quickActions(role, items)) {
            const matches = searchSections(sections, action.title);
            assert.equal(matches[0].items[0].url, action.url, action.title);
        }
        if (role === ADMIN) {
            assert.equal(sections[0].label, "Сотрудники и доступ");
            assert.equal(actions[0], "/lk/users?tab=permissions");
            for (const query of ["Проверить доступ", "Права по функциям"]) {
                assert.equal(searchSections(sections, query)[0].items[0].url, "/lk/users?tab=permissions");
            }
            assert.equal(searchSections(sections, "Пользователи")[0].items[0].url, ROUTE.USER.USERS);
            assert.equal(searchSections(sections, "сотрудники")[0].items[0].url, ROUTE.USER.EMPLOYEES);
            assert.equal(urls.includes(ROUTE.EXAM_TEST), allowed === combined);
            assert.equal(urls.includes(ROUTE.TASK_WORK), true);
        } else if (role === STAFF) {
            assert.equal(sections[0].label, allowed === combined ? "Заявки и опросы" : "Сервис заявок");
            assert.equal(actions[0] === ROUTE.TASK_WORK, urls.includes(ROUTE.TASK_WORK));
        } else if (role === TEACHER) {
            assert.equal(sections[0].label, "Расписание");
            assert.equal(actions[0], ROUTE.SCHEDULA);
        }
        for (const section of sections) {
            const titles = section.items.map(item => item.title);
            assert.equal(new Set(titles).size, titles.length, section.label);
        }
    }
});

test("student shortcuts keep extra grants searchable alongside personal services", async (t) => {
    const { vite, ROUTE } = await navigationFixture(t);
    const { UserRole } = await vite.ssrLoadModule("@fesmu/contract/fesmu/enum/v1/user.enum_pb");
    const { visibleGroups } = await vite.ssrLoadModule("/src/widgets/layout/sidebar/nav.ts") as typeof SidebarNavigation;
    const { sectionGroups, quickActions, searchSections } = await vite.ssrLoadModule("/src/widgets/layout/navigation.ts") as typeof Navigation;
    const role = UserRole.STUDENT;
    const direct = [ROUTE.SCHEDULA, ROUTE.EXAM_TEST, ROUTE.EXAM_TESTS.MY_RESULTS, ROUTE.LIBRARY.CATALOG, ROUTE.MY_TASKS];
    for (const manage of [false, true]) {
        const allowed = visibleGroups((...roles) => roles.includes(role),
            (...codes) => manage && codes.includes("test.manage"), [role]);
        const sections = sectionGroups(allowed, role);
        const items = sections.flatMap(group => group.items);
        assert.deepEqual(items.slice(0, direct.length).map(item => item.url), direct);
        assert.equal(quickActions(role, items)[0].url, ROUTE.SCHEDULA);
        const search = (query: string) => searchSections(sections, query).flatMap(group => group.items.map(item => item.url));
        assert.ok(!items.some(item => item.url === ROUTE.MY.CERTIFICATE));
        for (const term of ["Подать заявку", "Заказать справку", "справк"]) {
            assert.deepEqual(search(term), [ROUTE.MY_TASKS], term);
        }
        assert.deepEqual(search(" БИБЛИОТЕКА ").sort(), [ROUTE.LIBRARY.CATALOG, ROUTE.LIBRARY.MANUALS].sort());
        assert.equal(search("Тестирование и ГИА").includes(ROUTE.TESTING), manage);
        assert.deepEqual(search("Пользователи"), []);
        assert.deepEqual(search("Проверить доступ"), []);
        assert.deepEqual(search("зарплата"), []);
    }
});

test("staff find the request action, and only students can search for their certificates", async (t) => {
    const { vite, ROUTE } = await navigationFixture(t);
    const { UserRole } = await vite.ssrLoadModule("@fesmu/contract/fesmu/enum/v1/user.enum_pb");
    const { visibleGroups } = await vite.ssrLoadModule("/src/widgets/layout/sidebar/nav.ts") as typeof SidebarNavigation;
    const { sectionGroups, searchSections } = await vite.ssrLoadModule("/src/widgets/layout/navigation.ts") as typeof Navigation;
    for (const roles of [[UserRole.STAFF], [UserRole.STAFF, UserRole.STUDENT]]) {
        const groups = sectionGroups(visibleGroups((...r) => r.some(role => roles.includes(role)), () => false, roles), UserRole.STAFF);
        const search = (query: string) => searchSections(groups, query).flatMap(group => group.items.map(item => item.url));
        assert.deepEqual(search("Подать заявку"), [ROUTE.MY_TASKS]);
        assert.deepEqual(search("Заказать справку"), roles.includes(UserRole.STUDENT) ? [ROUTE.MY_TASKS] : []);
    }
});

test("room search and the home shortcut use the single infrastructure entry", async (t) => {
    const { vite, ROUTE } = await navigationFixture(t);
    const { UserRole } = await vite.ssrLoadModule("@fesmu/contract/fesmu/enum/v1/user.enum_pb");
    const { visibleGroups } = await vite.ssrLoadModule("/src/widgets/layout/sidebar/nav.ts") as typeof SidebarNavigation;
    const { sectionGroups, quickActions, searchSections } = await vite.ssrLoadModule("/src/widgets/layout/navigation.ts") as typeof Navigation;
    for (const [role, grants, destination] of [
        [UserRole.ADMIN, ["infrastructure.fetch", "schedule_drafts.post"], ROUTE.USER.INFRASTRUCTURE],
        [UserRole.TEACHER, ["schedule_drafts.post"], ROUTE.FACILITIES],
        [UserRole.STUDENT, [], undefined],
        [UserRole.UNSPECIFIED, [], undefined],
    ] as const) {
        const groups = sectionGroups(visibleGroups(() => false,
            (...codes) => codes.some(code => grants.some(grant => grant === code))), role);
        const search = (query: string) => searchSections(groups, query).flatMap(group => group.items);
        assert.deepEqual(search("Карта помещений").map(item => item.url), [ROUTE.FACILITIES_MAP]);
        assert.deepEqual(search("Инфраструктура").filter(item => item.title === "Инфраструктура").map(item => item.url),
            destination ? [destination] : []);
        assert.deepEqual(search("Реестр помещений"), []);
        const items = groups.flatMap(group => group.items);
        assert.equal(quickActions(role, items).find(item => item.title === "Найти помещение")?.url,
            role === UserRole.ADMIN ? destination : undefined);
        const saved = quickActions(role, items, false, [ROUTE.FACILITIES, ROUTE.USER.INFRASTRUCTURE, ROUTE.SCHEDULA]);
        assert.deepEqual(saved.map(item => item.url).filter(url => url === ROUTE.FACILITIES || url === ROUTE.USER.INFRASTRUCTURE),
            destination ? [destination] : []);
        assert.ok(saved.length <= 3 && !saved.some(item => item.url === ROUTE.SCHEDULA));
        if (destination) assert.equal(saved[0].url, destination);
    }
});

test("student access to halls and purchases follows independent grants in navigation and search", async (t) => {
    const { vite, ROUTE } = await navigationFixture(t);
    const { UserRole } = await vite.ssrLoadModule("@fesmu/contract/fesmu/enum/v1/user.enum_pb");
    const { visibleGroups } = await vite.ssrLoadModule("/src/widgets/layout/sidebar/nav.ts") as typeof SidebarNavigation;
    const { sectionGroups, searchSections } = await vite.ssrLoadModule("/src/widgets/layout/navigation.ts") as typeof Navigation;
    const role = UserRole.STUDENT;
    for (const grant of ["", "halls.fetch", "halls.post", "purchase.view_all", "purchase.lot_full_edit", "purchase_request.fetch"]) {
        const allowed = visibleGroups((...roles) => roles.includes(role), (...codes) => codes.includes(grant), [role]);
        const groups = sectionGroups(allowed, role);
        const urls = (query: string) => searchSections(groups, query).flatMap(group => group.items.map(item => item.url));
        for (const query of ["", "лекционных залов"]) {
            assert.equal(urls(query).includes(ROUTE.STUDY.SCHEDULE_HALL), grant === "halls.post", grant);
        }
        for (const query of ["", "закупки"]) {
            assert.equal(urls(query).includes(ROUTE.PURCHASE.V3), grant.startsWith("purchase."), grant);
            assert.equal(urls(query).includes(ROUTE.PURCHASE.V2), grant === "purchase_request.fetch", grant);
        }
        assert.ok(urls("методички").includes(ROUTE.LIBRARY.MANUALS));
    }
});

test("the cabinet gate accepts employee roles or the matching section grant", async (t) => {
    const { vite } = await navigationFixture(t);
    const { PermissionGate } = await vite.ssrLoadModule("/src/widgets/user-gate/index.ts");
    const { useUserProvider } = await vite.ssrLoadModule("/src/features/provider/user.provider.ts");
    const { UserRole } = await vite.ssrLoadModule("@fesmu/contract/fesmu/enum/v1/user.enum_pb");
    const { HALL_ACCESS, PURCHASE_ACCESS } = await vite.ssrLoadModule("/src/shared/config/access.ts");
    for (const [roles, permissions, halls, purchases] of [
        [[UserRole.STUDENT], [], false, false],
        [[UserRole.STUDENT], ["halls.post"], true, false],
        [[UserRole.STUDENT], ["purchase.view_all"], false, true],
        [[UserRole.STUDENT, UserRole.STAFF], [], true, true],
        [[UserRole.TEACHER], [], true, true],
        [[UserRole.ADMIN], [], true, true],
    ] as const) {
        useUserProvider.setState({ user: { roles, permissions } });
        const allowed = (rule: typeof HALL_ACCESS) => renderToStaticMarkup(createElement(PermissionGate, rule, "allowed")) === "allowed";
        assert.equal(allowed(HALL_ACCESS), halls);
        assert.equal(allowed(PURCHASE_ACCESS), purchases);
    }
});

test("student search exposes terms and vaccination only with the corresponding page grants", async (t) => {
    const { vite, ROUTE } = await navigationFixture(t);
    const { UserRole } = await vite.ssrLoadModule("@fesmu/contract/fesmu/enum/v1/user.enum_pb");
    const { visibleGroups } = await vite.ssrLoadModule("/src/widgets/layout/sidebar/nav.ts") as typeof SidebarNavigation;
    const { sectionGroups, searchSections } = await vite.ssrLoadModule("/src/widgets/layout/navigation.ts") as typeof Navigation;
    const role = UserRole.STUDENT;
    for (const grant of ["", "schedule_catalog.fetch", "schedule_drafts.post", "schedule_catalog.post", "vaccination.fetch", "vaccination.post"]) {
        const groups = sectionGroups(visibleGroups((...roles) => roles.includes(role),
            (...codes) => codes.includes(grant), [role]), role);
        const search = (query: string) => searchSections(groups, query).flatMap(group => group.items.map(item => item.url));
        assert.deepEqual(search("Учебные годы и праздники"), grant === "schedule_catalog.post" ? [ROUTE.SCHEDULA_TERMS] : [], grant);
        assert.deepEqual(search("Вакцинация"), grant.startsWith("vaccination.") ? [ROUTE.ADMIN.VACCINATION] : [], grant);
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

test("catalog links to the planner require draft or assignment access", async (t) => {
    const { vite, ROUTE } = await navigationFixture(t);
    const { useUserProvider } = await vite.ssrLoadModule("/src/features/provider/user.provider.ts");
    const { UserRole } = await vite.ssrLoadModule("@fesmu/contract/fesmu/enum/v1/user.enum_pb");
    const { SchedulaTerms, SchedulaWorkload } = await vite.ssrLoadModule("/src/widgets/schedula/index.ts");
    for (const grant of ["schedule_drafts.fetch", "schedule_assignments.fetch", "schedule_drafts.post", "schedule_assignments.post"]) {
        useUserProvider.setState({ user: { roles: [UserRole.STUDENT], permissions: ["schedule_catalog.post", grant] } });
        for (const path of [ROUTE.SCHEDULA_TERMS, ROUTE.SCHEDULA_SUBJECTS]) {
            const html = renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: [path] },
                createElement(path === ROUTE.SCHEDULA_TERMS ? SchedulaTerms : SchedulaWorkload)));
            assert.equal(html.includes("К шахматке"), grant.endsWith(".post"), grant);
        }
    }
});

test("viewing vaccination days does not grant editing", async (t) => {
    const { vite, ROUTE } = await navigationFixture(t);
    const { useUserProvider } = await vite.ssrLoadModule("/src/features/provider/user.provider.ts");
    const { UserRole } = await vite.ssrLoadModule("@fesmu/contract/fesmu/enum/v1/user.enum_pb");
    const { default: VaccinationAdmin } = await vite.ssrLoadModule("/src/page/admin/vaccination/VaccinationAdmin.tsx");
    const render = (role: number, permissions: string[]) => {
        useUserProvider.setState({ user: { roles: [role], permissions } });
        return renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: [ROUTE.ADMIN.VACCINATION] }, createElement(VaccinationAdmin)));
    };
    assert.doesNotMatch(render(UserRole.STUDENT, ["vaccination.fetch"]), /Добавить день/);
    assert.match(render(UserRole.STAFF, ["vaccination.post"]), /Добавить день/);
    assert.match(render(UserRole.ADMIN, []), /Добавить день/);
});

test("home picks three role actions after checking permissions, available services and personal classes", async (t) => {
    const { vite, ROUTE } = await navigationFixture(t);
    const { UserRole } = await vite.ssrLoadModule("@fesmu/contract/fesmu/enum/v1/user.enum_pb");
    const { visibleGroups } = await vite.ssrLoadModule("/src/widgets/layout/sidebar/nav.ts") as typeof SidebarNavigation;
    const { sectionGroups, quickActions } = await vite.ssrLoadModule("/src/widgets/layout/navigation.ts") as typeof Navigation;
    const { ADMIN, STAFF, TEACHER, STUDENT } = UserRole;
    for (const role of [STAFF, TEACHER, STUDENT, ADMIN]) {
        const groups = visibleGroups((...roles) => roles.includes(role), () => false, [role]);
        const items = sectionGroups(groups, role).flatMap(group => group.items);
        for (const showCalendar of [true, false]) {
            const urls = quickActions(role, items, showCalendar).map(item => item.url);
            assert.equal(urls.length, 3);
            assert.equal(new Set(urls).size, 3);
            assert.ok(urls.every(url => items.some(item => item.url === url)));
            if (!showCalendar) assert.ok(!urls.includes(ROUTE.SCHEDULA));
        }
        if (role === STUDENT) {
            const saved = [ROUTE.MY.CERTIFICATE, ROUTE.MY_TASKS];
            assert.deepEqual(quickActions(role, items, false, saved).map(item => item.url),
                [ROUTE.MY_TASKS, ROUTE.EXAM_TEST, ROUTE.LIBRARY.CATALOG]);
        }
    }
});

test("with Tasks disabled the student certificate shortcut remains standalone", async (t) => {
    const { vite, ROUTE } = await navigationFixture(t, false);
    const { UserRole } = await vite.ssrLoadModule("@fesmu/contract/fesmu/enum/v1/user.enum_pb");
    const { visibleGroups } = await vite.ssrLoadModule("/src/widgets/layout/sidebar/nav.ts") as typeof SidebarNavigation;
    const { sectionGroups, quickActions, searchSections } = await vite.ssrLoadModule("/src/widgets/layout/navigation.ts") as typeof Navigation;
    const { ADMIN, STAFF, TEACHER, STUDENT } = UserRole;
    const hall = ROUTE.STUDY.SCHEDULE_HALL;
    const { CATALOG, MANUALS } = ROUTE.LIBRARY;
    for (const role of [STAFF, TEACHER, STUDENT, ADMIN]) {
        const sections = sectionGroups(visibleGroups((...roles) => roles.includes(role), () => false, [role]), role);
        const items = sections.flatMap(group => group.items);
        assert.ok(!items.some(item => item.url === ROUTE.MY_TASKS || item.url === ROUTE.TASK_WORK));
        if (role === STUDENT) {
            const matches = searchSections(sections, "Заказать справку");
            assert.deepEqual(matches.flatMap(group => group.items.map(item => item.url)), [ROUTE.MY.CERTIFICATE]);
        }
        const urls = quickActions(role, items, false).map(item => item.url);
        if (role === STAFF) assert.deepEqual(urls, [hall, ROUTE.PURCHASE.V3, MANUALS]);
        if (role === TEACHER) assert.deepEqual(urls, [MANUALS, hall, CATALOG]);
        if (role === STUDENT) assert.deepEqual(urls, [ROUTE.MY.CERTIFICATE, ROUTE.EXAM_TEST, CATALOG]);
        if (role === ADMIN) assert.deepEqual(urls, ["/lk/users?tab=permissions", ROUTE.USER.STUDENTS, ROUTE.USER.EMPLOYEES]);
    }
    const staff = sectionGroups(visibleGroups(() => true, () => true, [STAFF]), STAFF).flatMap(group => group.items);
    assert.deepEqual(quickActions(STAFF, staff, false).map(item => item.url), [hall, ROUTE.SCHEDULA_PLANNER, ROUTE.PURCHASE.V3]);
});

test("custom shortcuts keep their order and use role defaults for inaccessible or duplicate choices", async (t) => {
    const { vite, ROUTE } = await navigationFixture(t);
    const { UserRole } = await vite.ssrLoadModule("@fesmu/contract/fesmu/enum/v1/user.enum_pb");
    const { visibleGroups } = await vite.ssrLoadModule("/src/widgets/layout/sidebar/nav.ts") as typeof SidebarNavigation;
    const { sectionGroups, quickActions } = await vite.ssrLoadModule("/src/widgets/layout/navigation.ts") as typeof Navigation;
    const role = UserRole.STAFF;
    const groups = visibleGroups((...roles) => roles.includes(role), () => false, [role]);
    const items = sectionGroups(groups, role).flatMap(group => group.items);
    const { CATALOG, MANUALS } = ROUTE.LIBRARY;
    const hall = ROUTE.STUDY.SCHEDULE_HALL;
    const urls = (preferred: string[], lessons = false) => quickActions(role, items, lessons, preferred).map(item => item.url);
    assert.deepEqual(urls([CATALOG, MANUALS, hall]), [CATALOG, MANUALS, hall]);
    assert.deepEqual(urls([CATALOG, ROUTE.SCHEDULA_PLANNER, CATALOG]), [CATALOG, hall, ROUTE.MY_TASKS]);
    assert.deepEqual(urls([ROUTE.SCHEDULA, MANUALS, CATALOG]), [MANUALS, CATALOG, hall]);
    assert.deepEqual(urls([ROUTE.SCHEDULA, MANUALS, CATALOG], true), [ROUTE.SCHEDULA, MANUALS, CATALOG]);
    assert.deepEqual(urls([]), quickActions(role, items, false).map(item => item.url));
});
