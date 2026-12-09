import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { create, type MessageInitShape } from "@bufbuild/protobuf";
import type { ChangeOptionsFetchResponseSchema } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { createServer } from "vite";

test("transfer alternatives keep the attempted start or room and preserve gaps in availability", async (t) => {
    const vite = await createServer({ root: fileURLToPath(new URL("../", import.meta.url)), server: { middlewareMode: true, ws: false }, optimizeDeps: { noDiscovery: true } });
    t.after(() => vite.close());
    const { transferAlternatives } = await vite.ssrLoadModule("/src/widgets/schedula/schedula.utils.ts");
    const contracts = await vite.ssrLoadModule("@fesmu/contract/schedula/service/schedula.service_pb") as {
        ChangeOptionsFetchResponseSchema: typeof ChangeOptionsFetchResponseSchema;
    };
    const options = (data: MessageInitShape<typeof ChangeOptionsFetchResponseSchema>) => create(contracts.ChangeOptionsFetchResponseSchema, data);
    const requested = { id: "requested" };
    const alternate = { id: "alternate" };
    const remote = { id: "remote", remote: true };
    const result = transferAlternatives(options({
        rooms: [requested, alternate, remote],
        slots: [
            { startMinute: 480, roomIds: [requested.id] },
            { startMinute: 485, roomIds: [requested.id] },
            { startMinute: 490, roomIds: [alternate.id] },
            { startMinute: 495, roomIds: [requested.id] },
            { startMinute: 500, roomIds: [requested.id, alternate.id, remote.id] },
            { startMinute: 505, roomIds: [requested.id] },
        ],
    }), 500, requested.id, false);
    assert.deepEqual(result.rooms.map(({ id }: { id: string }) => id), [alternate.id]);
    assert.deepEqual(result.starts, [[480, 485], [495, 495], [505, 505]]);

    const departmentOptions = options({ slots: [{ startMinute: 480 }, { startMinute: 485 }, { startMinute: 500 }] });
    assert.deepEqual(transferAlternatives(departmentOptions, 500, requested.id, true), { rooms: [], starts: [[480, 485]] });
    assert.deepEqual(transferAlternatives(options({}), 500, requested.id, false), { rooms: [], starts: [] });
});
