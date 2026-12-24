import assert from "node:assert/strict";
import test from "node:test";
import { collectHighlights, type Loader } from "../src/widgets/overview/highlights.ts";

const item = (title: string, urgent = false): Loader => async () => ({ title, detail: title, urgent });

test("empty or unsupported favorites never request a planner summary", async () => {
    let calls = 0;
    const sources = new Map<string, Loader>([
        ["planner", async () => { calls++; return { title: "Rooms", detail: "Review" }; }],
    ]);
    for (const favorites of [[], ["unsupported"]]) {
        assert.deepEqual(await collectHighlights(favorites, sources), { items: [], failed: [] });
    }
    assert.equal(calls, 0);
});

test("empty and failed favorites do not pull in updates from other sections", async () => {
    const sources = new Map<string, Loader>([
        ["blank", async () => undefined],
        ["error", async () => { throw new Error("offline"); }],
        ["planner", item("Rooms", true)],
    ]);
    assert.deepEqual(await collectHighlights(["blank", "error"], sources), { items: [], failed: ["error"] });
});

test("favorite updates preserve links, prioritize urgent items and keep remaining sections available", async () => {
    const sources = new Map<string, Loader>([
        ["room", async () => ({ title: "Rooms", detail: "Review", to: "/planner?tab=rooms" })],
        ["books", item("Read")], ["review", item("Approve", true)], ["extra", item("Extra")],
    ]);
    const result = await collectHighlights(["room", "books", "room", "extra", "review"], sources);
    assert.deepEqual(result.items.map(x => x.source), ["review", "room", "books", "extra"]);
    assert.equal(result.items[1].to, "/planner?tab=rooms");
});

test("quiet sections remain accessible after actionable items and publications", async () => {
    const sources = new Map<string, Loader>([
        ["tasks", async () => ({ title: "No tasks", detail: "", summaryOnly: true })],
        ["books", item("New titles")],
        ["tests", item("Open test", true)],
    ]);
    const result = await collectHighlights(["tasks", "books", "tests"], sources);
    assert.deepEqual(result.items.map(x => x.source), ["tests", "books", "tasks"]);
});
