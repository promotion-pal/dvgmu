import assert from "node:assert/strict";
import test from "node:test";
import { create } from "@bufbuild/protobuf";
import { StatusSchema } from "@fesmu/contract/tasks/entity/status_pb";
import { disputeReturnStatuses } from "../src/page/tasks/service-transition-settings.ts";

test("после оспаривания можно сразу завершить заявку или сначала взять её в работу", () => {
  const statuses = [1n, 2n, 3n, 5n].map((id) => create(StatusSchema, { id, active: true, terminal: id === 3n }));
  const start = { fromStatusId: 1n, toStatusId: 2n };
  const complete = { fromStatusId: 2n, toStatusId: 3n };
  assert.deepEqual(disputeReturnStatuses(statuses, { start, complete }).map(s => s.id), [1n, 2n]);
  assert.deepEqual(disputeReturnStatuses(statuses, { start: { ...start, toStatusId: 5n }, complete }).map(s => s.id), [2n]);
  assert.deepEqual(disputeReturnStatuses(statuses, { start }), []);
  statuses[2].active = false;
  assert.deepEqual(disputeReturnStatuses(statuses, { start, complete }), []);
});
