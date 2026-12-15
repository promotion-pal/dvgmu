import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const base = "http://127.0.0.1:18205";
const path = "/internal/v1/groups";

async function rpc(method, body) {
  const res = await fetch(base + "/contract.service.UserService/" + method, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer dev-mdm-token" },
    body: JSON.stringify(body),
  });
  assert.equal(res.status, 200, method + " returned " + res.status);
  return res.json();
}

async function read(suffix, status = 200) {
  const res = await fetch(base + path + suffix, {
    headers: { Authorization: "Bearer dev-groups-token" },
  });
  assert.equal(res.status, status, suffix + " returned " + res.status);
  if (status === 200) return res.json();
}

assert.equal((await fetch(base + path)).status, 403);
await read("?userUuid=invalid", 400);
await read("/0/members", 400);
const key = randomUUID();
const name = "Деканат " + key;
const { group } = await rpc("UserPermissionGroupSave", { name });
assert.ok(group.id);
try {
  assert.ok((await read("")).groups.some(g => g.id === group.id && g.name === name));
  const { id, success } = await rpc("UserCreate", {
    firstName: "Тест", lastName: "Группы", email: key + "@example.invalid",
  });
  assert.ok(success && id);
  try {
    const { profile } = await rpc("UserFetchByID", { id });
    const uuid = profile.user.uuid;
    assert.ok(uuid);
    for (const assigned of [false, true, false]) {
      await rpc("UserPermissionGroupsSet", { id, groupIds: assigned ? [group.id] : [] });
      assert.deepEqual((await read("?userUuid=" + uuid)).groups, assigned ? [{ id: group.id, name }] : []);
      assert.deepEqual((await read("/" + group.id + "/members")).userUuids, assigned ? [uuid] : []);
    }
  } finally {
    await rpc("UserDelete", { id });
  }
} finally {
  await rpc("UserPermissionGroupDelete", { id: group.id });
}
console.log("MDM OK — доступ, валидация, список групп, выдача и отзыв членства по UUID");
