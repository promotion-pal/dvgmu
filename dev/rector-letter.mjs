import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const accounts = JSON.parse(readFileSync(new URL("./adfs-mock/users.json", import.meta.url)));
const code = "qa-rector-letter";
const name = "Открытое письмо ректору";
const recipient = "Приёмная ректора";
const portal = "http://localhost:18300";

async function session(login) {
  const account = accounts.find((a) => a.login === login);
  const res = await fetch("http://localhost:18201/login", {
    method: "POST",
    redirect: "manual",
    body: new URLSearchParams({
      username: login,
      password: account.password,
      return: portal + "/",
    }),
  });
  const cookie = res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  assert(cookie.includes("fesmu_at="), login);
  return async (method, body = {}, expected = 200) => {
    const response = await fetch("http://localhost:18200/tasks.service." + method, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie },
      body: JSON.stringify(body),
    });
    const data = await response.json();
    assert.equal(response.status, expected, method + " " + (data.message ?? response.status));
    return data;
  };
}
async function identity(login) {
  const adObjectId = accounts.find((a) => a.login === login).object_guid;
  const response = await fetch(
    "http://localhost:18205/contract.service.UserService/UserFetchByADObjectID",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer dev-mdm-token" },
      body: JSON.stringify({ adObjectId }),
    },
  );
  return (await response.json()).user.uuid;
}

const admin = await session("admin");
const author = await session("demo-student-1");
const dispatcher = await identity("admin");
const executor = await identity("staff");
async function ensure(type, plural, entry) {
  const list = await admin(type + "Service/List" + plural, { pageSize: 100 });
  const found = list[plural.toLowerCase()]?.find((item) => item.code === entry.code);
  if (found) {
    assert.equal(found.name, entry.name);
    return found;
  }
  return (await admin(type + "Service/Create" + type, entry))[type.toLowerCase()];
}
const { id: directionId } = await ensure("Direction", "Directions", {
  code,
  name: "Письма ректору",
});
await ensure("Queue", "Queues", { code, name: recipient });
for (const [role, userUuid] of [
  [1, dispatcher],
  [2, executor],
]) {
  const access = await admin("DirectionAccessService/ListDirectionAccess", { directionId, role });
  if (!access.userUuids?.includes(userUuid))
    await admin("DirectionAccessService/GrantDirectionAccess", { directionId, role, userUuid });
  const queue = await admin("QueueAccessService/ListQueueViewAccess", { queueCode: code });
  if (!queue.userUuids?.includes(userUuid))
    await admin("QueueAccessService/GrantQueueViewAccess", { queueCode: code, userUuid });
}
const status = async (suffix, name, terminal = false) =>
  (await ensure("Status", "Statuses", { code: code + "-" + suffix, name, terminal })).id;
const statusId = await status("review", "На рассмотрении");
const clarificationStatusId = await status("waiting", "Ожидает уточнения");
const closeStatusId = await status("answered", "Ответ направлен", true);
const { priorities } = await admin("PriorityService/ListPriorities", { pageSize: 100 });
const defaultPriorityId = priorities.find((p) => p.name === "Обычный").id;
const { services } = await admin("CatalogService/ListServices", { directionId, pageSize: 100 });
let serviceId = services?.find((s) => s.code === code)?.id;
if (!serviceId) {
  ({ serviceId } = await admin("CatalogService/SaveServiceConfiguration", {
    service: {
      code,
      name,
      directionId,
      description: "Укажите тему в заголовке, а текст письма — в описании.",
      active: true,
      applicantRole: "all",
      requiredRoute: true,
      descriptionRequired: true,
    },
    settings: { initialStatusId: statusId, defaultPriorityId },
    form: {
      fields: [
        {
          code: "files",
          name: "Вложения",
          type: "FORM_FIELD_TYPE_ATTACHMENT",
          required: false,
          attachment: {
            allowedMimeTypes: ["application/pdf", "image/png", "image/jpeg"],
            maxFiles: 3,
            maxFileSizeBytes: "5242880",
          },
        },
      ],
    },
  }));
}
const { version: formVersion } = await author("ServiceFormService/GetServiceForm", { serviceId });
const create = {
  serviceId,
  formVersion,
  title: "О режиме работы библиотеки",
  description: "Просим продлить работу читального зала в период сессии.",
  idempotencyKey: crypto.randomUUID(),
  expectedConfidential: false,
  expectedQueueCode: code,
};
const workflow = await admin("ServiceRoutesService/GetServiceWorkflow", { serviceId });
if (!workflow.stages?.length) {
  const denied = await author("TaskService/CreateTask", create, 400);
  assert.equal(denied.message, "required route unavailable");
  await admin("ServiceRoutesService/UpdateServiceWorkflow", {
    serviceId,
    expectedVersion: workflow.version,
    stages: [
      {
        code: "review",
        name: "Рассмотрение письма",
        queueCode: code,
        statusId,
        executorUuids: [executor],
        actions: [
          {
            code: "clarify",
            name: "Запросить уточнение",
            requiresComment: true,
            clarificationStatusId,
          },
          { code: "answer", name: "Направить ответ", requiresComment: true, closeStatusId },
        ],
      },
    ],
  });
}
const preview = await author("TaskService/PreviewTaskRecipient", { serviceId });
assert.equal(preview.queueName, recipient);
console.log(portal + "/lk/tasks/admin/services/" + serviceId, preview.queueName);
if (process.argv.includes("--check")) {
  const staff = await session("staff");
  const stranger = await session("demo-department-head");
  const invalid = await author(
    "TaskService/CreateTask",
    { ...create, description: "", idempotencyKey: crypto.randomUUID() },
    400,
  );
  assert.equal(invalid.message, "task description required");
  const file = {
    name: "Зал.png",
    content:
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  };
  const files = process.argv.includes("--without-files") ? [] : [file];
  const input = files.length ? { ...create, extraFields: { files } } : create;
  const { task } = await author("TaskService/CreateTask", input);
  const { uuid, number } = task;
  console.log(number, uuid);
  const retry = await author("TaskService/CreateTask", input);
  assert.equal(retry.task.uuid, uuid);
  assert.equal(retry.task.number, number);
  const assigned = await admin("TaskService/AssignTask", {
    uuid,
    expectedVersion: task.version,
    assigneeUuid: executor,
  });
  const act = (expectedVersion, actionCode, comment) =>
    staff("TaskService/ExecuteTaskWorkflowAction", { uuid, expectedVersion, actionCode, comment });
  const question = "Уточните, пожалуйста, какой зал и до какого времени нужен.";
  const waiting = await act(assigned.version, "clarify", question);
  const { clarifications } = await author("TaskService/ListTaskClarifications", { uuid });
  assert.equal(clarifications[0].question, question);
  const answered = await author("TaskService/AnswerTaskClarification", {
    uuid,
    expectedVersion: waiting.version,
    clarificationId: clarifications[0].id,
    answer: "Зал № 2 главного корпуса, до 20:00 по будням.",
  });
  const result =
    "С 21 декабря читальный зал № 2 будет открыт по будням до 20:00. Благодарим за предложение!";
  await act(answered.version, "answer", result);
  const card = await author("TaskService/GetMyTask", { uuid });
  assert.ok(number && Date.parse(card.task.createdAt));
  assert.equal(card.task.number, number);
  assert.equal(card.statusName, "Ответ направлен");
  assert.equal(card.task.result, result);
  assert.deepEqual(card.task.extraFields?.files ?? [], files);
  for (const method of ["GetMyTask", "GetAssignedTask", "GetQueueTask"]) {
    const denied = await stranger(
      "TaskService/" + method,
      method === "GetQueueTask" ? { uuid, queueCode: code } : { uuid },
      method === "GetQueueTask" ? 403 : 404,
    );
    assert.equal(denied.code, method === "GetQueueTask" ? "permission_denied" : "not_found");
    assert(!denied.task);
  }
  console.log("OK", portal + "/lk/tasks/my/" + uuid);
}
