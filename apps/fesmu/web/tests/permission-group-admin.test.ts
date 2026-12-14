import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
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
