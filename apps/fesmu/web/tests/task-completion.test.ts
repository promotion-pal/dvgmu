import assert from "node:assert/strict";
import test from "node:test";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { taskCompletion } from "../src/page/tasks/task-completion.ts";

test("после передачи на следующий этап исполнитель покидает карточку", () => {
  const time = timestampFromDate(new Date());
  assert.deepEqual(taskCompletion({}), { handedOff: true, message: "Заявка передана на следующий этап." });
  assert.equal(taskCompletion({ completedAt: time }).handedOff, false);
  assert.equal(taskCompletion({ reviewDueAt: time }).handedOff, false);
});
