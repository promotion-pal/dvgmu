import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import type * as Permissions from "../src/shared/config/permissions.ts";
import type * as PermissionGroupAdmin from "../src/widgets/user-permission-group-admin/user-permission-group-admin.fn.ts";

test("management-only switches grant the selected section's permission", async (t) => {
    const vite = await createServer({
        root: fileURLToPath(new URL("../", import.meta.url)),
        optimizeDeps: { noDiscovery: true },
        server: { middlewareMode: true, ws: false },
    });
    t.after(() => vite.close());
    const { PermissionSection } = await vite.ssrLoadModule("/src/shared/config/permissions.ts") as typeof Permissions;
    const { toggleSectionManagement, toggleSections } = await vite.ssrLoadModule(
        "/src/widgets/user-permission-group-admin/user-permission-group-admin.fn.ts",
    ) as typeof PermissionGroupAdmin;

    for (const [section, prefix] of [
        [PermissionSection.SCHEDULE_DRAFTS, "schedule_drafts"],
        [PermissionSection.SCHEDULE_CATALOG, "schedule_catalog"],
    ] as const) {
        const existing = ["halls.post", `${prefix}.fetch`];
        assert.deepEqual(toggleSectionManagement(existing, section, true), ["halls.post", `${prefix}.post`]);
        assert.deepEqual(toggleSectionManagement(["halls.post", `${prefix}.post`], section, false), ["halls.post"]);
    }

    const educationSections = [
        PermissionSection.HALLS, PermissionSection.SCHEDULE_DRAFTS, PermissionSection.SCHEDULE_CATALOG, PermissionSection.SCHEDULE,
    ];
    const enabled = toggleSections(["halls.fetch", "inventory.post"], educationSections, true);
    assert.deepEqual(enabled, ["halls.post", "inventory.post", "schedule.fetch", "schedule_catalog.post", "schedule_drafts.post"]);
    assert.deepEqual(toggleSections(enabled, educationSections, false), ["inventory.post"]);
});
