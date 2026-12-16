import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import type * as AccessUtils from "../src/widgets/role-admin/role-admin.utils.ts";
import type * as Permissions from "../src/shared/config/permissions.ts";
import type * as PermissionGroupAdmin from "../src/widgets/user-permission-group-admin/user-permission-group-admin.fn.ts";

test("single-action switches and group toggles grant only the supported permission", async (t) => {
    const vite = await createServer({
        root: fileURLToPath(new URL("../", import.meta.url)),
        optimizeDeps: { noDiscovery: true },
        server: { middlewareMode: true, ws: false },
    });
    t.after(() => vite.close());
    const { PermissionAction, PermissionSection } = await vite.ssrLoadModule("/src/shared/config/permissions.ts") as typeof Permissions;
    const { toggleSectionAction, toggleSections } = await vite.ssrLoadModule(
        "/src/widgets/user-permission-group-admin/user-permission-group-admin.fn.ts",
    ) as typeof PermissionGroupAdmin;

    for (const [section, prefix] of [
        [PermissionSection.SCHEDULE_DRAFTS, "schedule_drafts"],
        [PermissionSection.SCHEDULE_CATALOG, "schedule_catalog"],
    ] as const) {
        const existing = ["halls.post", `${prefix}.fetch`];
        assert.deepEqual(toggleSectionAction(existing, section, PermissionAction.POST, true), ["halls.post", `${prefix}.post`]);
        assert.deepEqual(toggleSectionAction(["halls.post", `${prefix}.post`], section, PermissionAction.POST, false), ["halls.post"]);
    }

    const reports = PermissionSection.SCHEDULE_REPORTS;
    assert.deepEqual(toggleSectionAction(["schedule_reports.post"], reports, PermissionAction.FETCH, true), ["schedule_reports.fetch"]);
    assert.deepEqual(toggleSectionAction(["schedule_reports.fetch"], reports, PermissionAction.FETCH, false), []);

    const educationSections = [
        PermissionSection.HALLS, PermissionSection.SCHEDULE_DRAFTS, PermissionSection.SCHEDULE_CATALOG, PermissionSection.SCHEDULE,
    ];
    const enabled = toggleSections(["halls.fetch", "inventory.post"], educationSections, true);
    assert.deepEqual(enabled, ["halls.post", "inventory.post", "schedule.fetch", "schedule_catalog.post", "schedule_drafts.post"]);
    assert.deepEqual(toggleSections(enabled, educationSections, false), ["inventory.post"]);

    const mixed = [PermissionSection.SCHEDULE_DRAFTS, reports, PermissionSection.SCHEDULE];
    const existing = ["inventory.post", "schedule.post", "schedule_drafts.fetch", "schedule_reports.post"];
    const expected = ["inventory.post", "schedule.fetch", "schedule.post", "schedule_drafts.post", "schedule_reports.fetch"];
    assert.deepEqual(toggleSections(existing, mixed, true), expected);
    assert.deepEqual(toggleSections(existing, mixed, false), ["inventory.post"]);
});

test("изменение открывает просмотр и при снятии сохраняет просмотр", async (t) => {
    const vite = await createServer({
        root: fileURLToPath(new URL("../", import.meta.url)),
        optimizeDeps: { noDiscovery: true },
        server: { middlewareMode: true, ws: false },
    });
    t.after(() => vite.close());
    const { SECTIONS, PermissionAction, PermissionSection, hasSingleSectionAction, perm } = await vite.ssrLoadModule(
        "/src/shared/config/permissions.ts",
    ) as typeof Permissions;
    const { sectionIsOpen, groupLabels, groupSearchText, toggleSectionAction } = await vite.ssrLoadModule(
        "/src/widgets/user-permission-group-admin/user-permission-group-admin.fn.ts",
    ) as typeof PermissionGroupAdmin;
    for (const { key } of SECTIONS.filter(({ key }) => !hasSingleSectionAction(key))) {
        const post = perm(key, PermissionAction.POST);
        const fetch = perm(key, PermissionAction.FETCH);
        const codes = [post];
        assert.equal(sectionIsOpen(codes, key), true, post);
        assert.deepEqual(codes, [post]);
        assert.deepEqual(toggleSectionAction(codes, key, PermissionAction.POST, false), [fetch]);
        assert.deepEqual(toggleSectionAction(codes, key, PermissionAction.FETCH, false), []);
        assert.deepEqual(toggleSectionAction([], key, PermissionAction.POST, true), [fetch, post]);
        assert.deepEqual(toggleSectionAction([fetch, post], key, PermissionAction.POST, false), [fetch]);
    }
    assert.equal(sectionIsOpen(["halls.fetch"], PermissionSection.HALLS), false);
    assert.equal(sectionIsOpen(["halls.post"], PermissionSection.HALLS), true);
    assert.equal(sectionIsOpen(["schedule_reports.fetch"], PermissionSection.SCHEDULE_REPORTS), true);

    assert.deepEqual(groupLabels(["halls.fetch", "schedule_drafts.fetch"]), []);
    assert.deepEqual(groupLabels(["certificate.post"]), ["Справки: изменение"]);
    assert.deepEqual(groupLabels(["certificate.post", "certificate.fetch"]), ["Справки: изменение"]);
    assert.ok(groupSearchText({ name: "Операторы", description: "", permissions: ["certificate.post"] }).includes("certificate.fetch"));

    const { permissionSources, portalPermissions } = await vite.ssrLoadModule(
        "/src/widgets/role-admin/role-admin.utils.ts",
    ) as typeof AccessUtils;
    const { timestampFromMs } = await import("@bufbuild/protobuf/wkt");
    const groups = [{ name: "Деканат", permissions: ["certificate.post"] }, { name: "Архив", permissions: ["certificate.fetch"] }];
    const exceptions = [{ permission: "certificate.fetch", expiresAt: timestampFromMs(1000) }];
    const active = permissionSources(groups, exceptions, false, 999);
    assert.deepEqual(active.find((p) => p.code === "certificate.fetch")?.sources, ["Деканат", "Архив", "Исключение (certificate.fetch)"]);
    assert.deepEqual(active.find((p) => p.code === "certificate.post")?.sources, ["Деканат"]);
    assert.deepEqual(permissionSources([], exceptions, false, 1000), []);
    assert.deepEqual(permissionSources(groups, exceptions, true, 1000).find((p) => p.code === "certificate.fetch")?.sources,
        ["Деканат", "Архив", "Роль администратора"]);
    assert.equal(new Set(portalPermissions.map((p) => p.code)).size, portalPermissions.length);
    assert.ok(portalPermissions.every((p) => p.label));
    assert.ok(!portalPermissions.some((p) => ["halls.fetch", "schedule_reports.post"].includes(p.code)));
});
