import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

test("Schedula resolves valid week dates and copies only public calendar filters", async () => {
    const vite = await createServer({
        root: fileURLToPath(new URL("../", import.meta.url)),
        configFile: false,
        optimizeDeps: { noDiscovery: true },
        server: { middlewareMode: true, ws: false },
    });
    try {
        const { scheduleDate, scheduleWeek, publicScheduleParams } = await vite.ssrLoadModule("/src/widgets/schedula/schedula.utils.ts");
        assert.equal(scheduleDate("2026-02-29"), undefined);
        assert.equal(scheduleDate("2028-02-29"), "2028-02-29");
        assert.equal(scheduleDate("0000-01-01"), undefined);
        assert.deepEqual(scheduleWeek("2027-01-01"), { from: "2026-12-28", to: "2027-01-03" });

        const params = publicScheduleParams(
            "?from=2026-01-01&group=401&subject=anatomy&layout=list&teacher=private&subgroup=2&view=mine&back=private&x=unknown",
            "2026-12-28",
            "2027-01-03",
        );
        assert.deepEqual(Object.fromEntries(params), {
            from: "2026-12-28", to: "2027-01-03", group: "401", subject: "anatomy", layout: "list",
        });
    } finally {
        await vite.close();
    }
});

test("returning from a course restores the complete grid selection, including after reload", async () => {
    const vite = await createServer({
        root: fileURLToPath(new URL("../", import.meta.url)),
        configFile: false,
        optimizeDeps: { noDiscovery: true },
        server: { middlewareMode: true, ws: false },
    });
    try {
        const { calendarViewParams } = await vite.ssrLoadModule("/src/widgets/schedula/schedula.utils.ts");
        const grid = new URLSearchParams({
            view: "all", from: "2026-12-01", to: "2026-12-07", group: "301", subgroup: "1",
            course: "3", teacher: "lecturer", subject: "anatomy", site: "main", room: "101", layout: "grid",
        });
        const groups = calendarViewParams(grid.toString(), "all", "groups");
        assert.equal(groups.has("teacher"), false);
        assert.equal(groups.has("group"), false);
        groups.set("course", "4");
        groups.set("from", "2026-12-03");
        const restored = calendarViewParams(groups.toString(), "groups", "all");
        assert.deepEqual(Object.fromEntries(restored), Object.fromEntries(grid));
    } finally {
        await vite.close();
    }
});
