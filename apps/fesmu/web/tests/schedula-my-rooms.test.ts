import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import type { TeachingRoom } from "@fesmu/contract/schedula/service/schedula.service_pb";
import type * as Model from "../src/widgets/schedula/my-rooms.model.ts";

test("head selection keeps hidden edits and sends only the current department's changes", async t => {
    const vite = await createServer({
        root: fileURLToPath(new URL("../", import.meta.url)), optimizeDeps: { noDiscovery: true },
        server: { middlewareMode: true, ws: false },
    });
    t.after(() => vite.close());
    const { roomRows, filterRooms, selectionChanges } = await vite.ssrLoadModule("/src/widgets/schedula/my-rooms.model.ts") as typeof Model;
    const rooms = [
        { id: "a", number: "201", name: "Лаборатория", site: "Корпус 1", address: "Учебная", departmentIds: [43], capacity: 0, revision: 42n },
        { id: "b", number: "201", name: "Аудитория", site: "Корпус 2", address: "Садовая", departmentIds: [5, 43], capacity: 50, revision: 43n },
    ] as TeachingRoom[];
    const edits = new Map([["a", { assigned: true, capacity: "25" }], ["b", { assigned: false, capacity: "50" }]]);
    const rows = roomRows(rooms, 5, edits);
    assert.equal(rows[0].labels.length, 2);
    assert.equal(rows[1].labels.length, 1);
    assert.equal(filterRooms(rows, "лабоРАТ №201", "", "mine")[0].room.id, "a");
    assert.equal(filterRooms(rows, "гигиены", "", "shared").length, 1);
    assert.equal(filterRooms(rows, "201", rows[1].site, "all")[0].room.id, "b");
    assert.equal(filterRooms(rows, "", "", "free").length, 0);
    const freeRoom = { ...rooms[0], departmentIds: [] };
    const selectedFree = filterRooms(roomRows([freeRoom], 5, edits), "201", "", "free");
    assert.equal(selectedFree.length, 1, "keep a newly checked room visible to edit its capacity");
    assert.equal(selectedFree[0].choice.capacity, "25");
    const savedRoom = { ...freeRoom, departmentIds: [5], capacity: 25 };
    assert.equal(filterRooms(roomRows([savedRoom], 5, new Map()), "", "", "free").length, 0);
    assert.deepEqual(selectionChanges(rooms, 5, edits).changes, [
        { roomId: "a", assigned: true, capacity: 25, expectedRevision: 42n },
        { roomId: "b", assigned: false, capacity: undefined, expectedRevision: 43n },
    ]);
    for (const capacity of ["0", "-2", "1.5", "2147483648"]) {
        edits.set("a", { assigned: true, capacity });
        assert.ok(selectionChanges(rooms, 5, edits).invalid.has("a"));
    }
    edits.set("a", { assigned: false, capacity: "10" });
    edits.set("b", { assigned: true, capacity: "50" });
    assert.equal(selectionChanges(rooms, 5, edits).changes.length, 0);
});
