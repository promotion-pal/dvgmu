import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import type * as Facilities from "../src/widgets/facilities/facilities.api.ts";
import { create } from "@bufbuild/protobuf";
import type * as Contract from "@fesmu/contract/facilities/service/room.service_pb";

test("a previous Facilities cannot silently accept or clear a room profile", async t => {
    const vite = await createServer({
        root: fileURLToPath(new URL("../", import.meta.url)), ssr: { noExternal: ["@fesmu/contract"] },
        optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, ws: false },
    });
    t.after(() => vite.close());
    const { saveRoom } = await vite.ssrLoadModule("/src/widgets/facilities/facilities.api.ts") as typeof Facilities;
    const { RoomSchema, RoomRecordSchema } = await vite.ssrLoadModule("@fesmu/contract/facilities/service/room.service_pb") as typeof Contract;
    const methods: string[] = [];
    t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
        const url = input instanceof Request ? input.url : String(input);
        const method = url.split("/").at(-1)!;
        methods.push(method);
        if (method === "RoomSave") return Response.json({ room: { id: "test-201" } });
        return Response.json({ code: "unimplemented", message: "procedure is not exposed" }, { status: 404 });
    });
    const room = create(RoomSchema, { id: "test-201", profile: { bookable: false } });
    const record = create(RoomRecordSchema, { room, revision: 1n });
    const empty = create(RoomSchema, { id: room.id, profile: {} });
    const placement = { siteId: "test-campus", roomNumber: "201", address: "", floor: 2 };
    await assert.rejects(saveRoom(room, placement), /Карточка не сохранена/);
    await assert.rejects(saveRoom(empty, placement, record), /Карточка не сохранена/);
    assert.equal(await saveRoom(empty, placement), true);
    assert.deepEqual(methods, ["RoomProfileSave", "RoomProfileSave", "RoomSave"]);
});
