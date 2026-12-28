import assert from "node:assert/strict";
import test, { after } from "node:test";
import { createServer } from "vite";

const vite = await createServer({
    configFile: new URL("../vite.config.ts", import.meta.url).pathname,
    server: { middlewareMode: true },
    appType: "custom",
});
const utilsPath = new URL("../src/widgets/schedula/schedula-education-grid.utils.ts", import.meta.url).pathname;
const { educationFlows, educationPeriod, educationCells } = await vite.ssrLoadModule(utilsPath);
after(() => vite.close());

const workload = (id, group, dateTo) => ({
    id,
    termId: "autumn",
    subjectId: "exam",
    type: 2,
    semester: 1,
    dateFrom: "2026-09-01",
    dateTo,
    audiences: [{ group, course: 1 }],
});
const lesson = (date) => ({
    id: "exam",
    status: 1,
    details: {
        termId: "autumn",
        subjectId: "exam",
        type: 2,
        date,
        startMinute: 510,
        durationMinutes: 100,
        audiences: ["10101", "20101"].map(group => ({ group, course: 1 })),
    },
});

test("general grid filters each group's events by its own semester period", () => {
    const groups = ["10101", "20101"];
    const items = [
        workload("plan-a", groups[0], "2026-12-20"),
        workload("plan-b", groups[1], "2027-01-10"),
    ];
    const inPeriod = educationPeriod(items, educationFlows(items));

    const lastSharedDay = educationCells([lesson("2026-12-20")], groups, inPeriod)[0];
    assert.equal(lastSharedDay[0].width, 2);
    assert.deepEqual(lastSharedDay[0].lessons[0].audiences.map(a => a.group), groups);

    const afterFirstPeriod = educationCells([lesson("2026-12-21")], groups, inPeriod)[0];
    assert.deepEqual(afterFirstPeriod.map(cell => cell.lessons.length), [0, 1]);
    assert.deepEqual(afterFirstPeriod[1].lessons[0].audiences.map(a => a.group), [groups[1]]);
});
