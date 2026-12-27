// Run from the repository root with dev/docker-compose.yml running.
// Only the demo auth and MDM services are shared. All writes use ephemeral databases.
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const { setTimeout: sleep } = require("node:timers/promises");
const users = require("../adfs-mock/users.json");
const prefix = "roles-" + randomUUID().slice(0, 10);
const containers = [];
function docker(...args) {
  return execFileSync("docker", args, { encoding: "utf8" }).trim();
}
function run(name, image, port, env, ...args) {
  const id = docker(
    "run",
    "--rm",
    "-d",
    "--network",
    "fesmu_local_default",
    "--name",
    prefix + name,
    ...(port ? ["-p", "127.0.0.1::" + port] : ["--tmpfs", "/var/lib/postgresql/data"]),
    ...Object.entries(env).flatMap(([k, v]) => ["-e", k + "=" + v]),
    image,
    ...args,
  );
  containers.push(id);
  if (!port) return id;
  return "http://" + docker("port", id, port + "/tcp");
}
async function login(username) {
  const url = "http://127.0.0.1:18201";
  const r = await fetch(url + "/login", {
    method: "POST",
    redirect: "manual",
    body: new URLSearchParams({
      username,
      password: users.find((u) => u.login === username).password,
    }),
  });
  const cookie = r.headers
    .getSetCookie()
    .map((x) => x.split(";")[0])
    .join("; ");
  const me = await fetch(url + "/api/v1/auth/me", { headers: { cookie } });
  assert(me.ok, username + " login failed");
  const { uuid, roles } = await me.json();
  assert.match(uuid, /^[0-9a-f-]{36}$/);
  console.log(username, roles);
  return { cookie, uuid };
}
async function main() {
  const [student, staff, admin] = await Promise.all(
    ["demo-student-1", "staff", "admin"].map(login),
  );
  const pass = randomUUID(),
    read = randomUUID(),
    write = randomUUID();
  const pg = run("pg", "postgres:17", null, { POSTGRES_PASSWORD: pass });
  for (let i = 0; i < 30; i++) {
    await sleep(500);
    if (
      docker("exec", pg, "sh", "-c", "pg_isready -h 127.0.0.1 -U postgres || true").includes(
        "accepting",
      )
    )
      break;
  }
  function sql(q) {
    return docker("exec", pg, "psql", "-XAt", "-U", "postgres", "-v", "ON_ERROR_STOP=1", "-c", q);
  }
  sql("CREATE DATABASE inbox");
  const inbox = run("alerts", "fesmu_local-notification", 4000, {
    GRPC_PORT: 4000,
    NOTIFICATION_DSN: "postgres://postgres:" + pass + "@" + prefix + "pg/inbox?sslmode=disable",
    INBOX_READER_TOKEN: read,
    INBOX_TASKS_TOKEN: write,
  });
  const tasks = run(
    "tasks",
    "fesmu_local-tasks",
    4052,
    {
      DB_HOST: prefix + "pg",
      DB_PORT: 5432,
      DB_USER: "postgres",
      DB_PASSWORD: pass,
      DB_SSLMODE: "disable",
      DB_NAME: "postgres",
      GRPC_HOST: "0.0.0.0",
      GRPC_PORT: 4052,
      TASKS_AUTH_JWKS_URL: "http://auth:4000/.well-known/jwks.json",
      TASKS_MDM_URL: "http://mdm:4000",
      PACKAGE_NOTIFICATION: "http://" + prefix + "alerts:4000",
      INBOX_TASKS_TOKEN: write,
    },
    "./tasks",
    "--config=config/local.yaml",
  );
  for (let i = 0; i < 30; i++) {
    await sleep(500);
    if (sql("select to_regprocedure('queue_task_alert()') is not null") === "t") break;
  }
  sql(`INSERT INTO directions(code,name) VALUES ('pilot','Проверка');
 INSERT INTO queues(code,name,direction_id) SELECT 'pilot','Пилот',id FROM directions WHERE code='pilot';
 INSERT INTO queue_view_access VALUES('pilot','${admin.uuid}');
 INSERT INTO queue_assign_access VALUES('pilot','${admin.uuid}');
 INSERT INTO direction_access SELECT id,'assigner','${admin.uuid}' FROM directions WHERE code='pilot';
 INSERT INTO direction_access SELECT id,'executor','${admin.uuid}' FROM directions WHERE code='pilot';
 INSERT INTO direction_access SELECT id,'executor','${staff.uuid}' FROM directions WHERE code='pilot';
 INSERT INTO statuses(code,name,terminal) VALUES ('pilot-new','Новая',false),('pilot-work','В работе',false),('pilot-wait','Уточнение',false),('pilot-done','Готово',true);
 INSERT INTO priorities(code,name) VALUES ('pilot','Обычная');`);
  function setup(code, name, privateMode = false) {
    return sql(`DO $$
 DECLARE s bigint; n bigint:=(SELECT id FROM statuses WHERE code='pilot-new');
 w bigint:=(SELECT id FROM statuses WHERE code='pilot-work');
 q bigint:=(SELECT id FROM statuses WHERE code='pilot-wait');
 f bigint:=(SELECT id FROM statuses WHERE code='pilot-done');
 BEGIN
 INSERT INTO services(direction_id,code,name,description,confidential)
 SELECT id,'${code}','${name}','Проверка',${privateMode} FROM directions WHERE code='pilot' RETURNING id INTO s;
 INSERT INTO service_settings(service_id,initial_status_id,default_priority_id) SELECT s,n,id FROM priorities WHERE code='pilot';
 INSERT INTO service_form_versions(service_id,version,schema) VALUES(s,1,'{"fields":[]}');
 INSERT INTO service_routes VALUES(s,1,'[{"queue_id":"pilot","active":true}]');
 INSERT INTO service_start_transitions VALUES(s,n,w);
 INSERT INTO service_clarification_transitions VALUES(s,w,q);
 INSERT INTO service_complete_transitions VALUES(s,w,f);
 IF '${code}'='hr' THEN INSERT INTO service_result_dispute_settings VALUES(s,w,1440);
 ELSE INSERT INTO service_result_review_settings VALUES(s,q,60,CASE WHEN '${code}'='review' THEN '${admin.uuid}'::uuid END); END IF;
 END $$; SELECT id FROM services WHERE code='${code}'`)
      .split("\n")
      .at(-1);
  }
  async function rpc(user, method, body, deny = false) {
    const r = await fetch(tasks + "/tasks.service.TaskService/" + method, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: user.cookie },
      body: JSON.stringify(body),
    });
    const data = await r.json();
    if (deny) {
      assert(
        ["permission_denied", "not_found", "failed_precondition"].includes(data.code),
        method + " " + r.status + " " + data.code,
      );
      return;
    }
    assert(r.ok, method + " " + r.status + " " + JSON.stringify(data));
    return data;
  }
  async function feed(user) {
    const r = await fetch(inbox + "/contract.notification.service.InboxService/InboxFetch", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + read,
        "X-Inbox-User": user.uuid,
      },
      body: '{"limit":100}',
    });
    assert(r.ok);
    return (await r.json()).items || [];
  }
  async function flow(code, name, author) {
    const executor = author === staff ? admin : staff;
    const outsider = author === staff ? student : admin;
    const serviceId = setup(code, name, code === "private");
    const request = {
      serviceId,
      title: name,
      description: "Тест",
      formVersion: 1,
      idempotencyKey: randomUUID(),
      extraFields: {},
      expectedConfidential: code === "private",
      expectedQueueCode: "pilot",
    };
    const { task } = await rpc(author, "CreateTask", request);
    const { uuid, number } = task;
    assert(uuid && number);
    const registry = { workspace: 3, search: number };
    if (code === "review") {
      await rpc(admin, "ListTaskWorkspace", registry, true);
      sql("INSERT INTO direction_access SELECT id,'registry_reader','" + admin.uuid + "' FROM directions WHERE code='pilot'");
      await rpc(admin, "ListTaskWorkspace", { ...registry, exportRows: true }, true);
      sql("INSERT INTO direction_access SELECT id,'registry_export','" + admin.uuid + "' FROM directions WHERE code='pilot'");
    }
    await rpc(staff, "ListTaskWorkspace", registry, true);
    for (const exportRows of [false, true]) {
      const result = await rpc(admin, "ListTaskWorkspace", { ...registry, exportRows });
      assert.equal(result.total ?? 0, code === "private" ? 0 : 1);
      assert.equal(result.unassigned ?? 0, code === "private" ? 0 : 1);
    }
    const dispatch = (search = number) => rpc(admin, "ListTaskWorkspace", { workspace: 1, search });
    const waiting = await dispatch();
    assert.equal(waiting.total, 1);
    assert.equal(waiting.rows[0].task.uuid, uuid);
    await rpc(staff, "ListTaskWorkspace", { workspace: 1 }, true);
    if (code === "private") {
      assert(waiting.rows[0].task.assignmentOnly);
      assert(!waiting.rows[0].applicant && !waiting.rows[0].task.sla && !waiting.rows[0].task.serviceName);
    }
    const counts = user => rpc(user, "GetMyTaskAccess", { includeCounts: true });
    assert((await counts(author)).activeCount > 0);
    assert.equal((await counts(admin)).activeCount, 0);
    assert.equal((await rpc(author, "CreateTask", request)).task.uuid, uuid);
    let version = task.version || "1";
    const items = async (u) => (await feed(u)).filter((x) => x.targetId === uuid);
    const wait = async (u, kind) => {
      for (let i = 0; i < 32; i++) {
        const list = await items(u);
        const m = list.find((x) => x.kind === "INBOX_KIND_TASK_" + kind);
        if (m) {
          assert(m.text.includes(number));
          console.log(code, m.text);
          return m;
        }
        await sleep(250);
      }
      throw Error(code + " missing " + kind + JSON.stringify(await items(u)));
    };
    if (code === "private") {
      await sleep(2500);
      for (const u of [staff, student, admin]) assert.equal((await items(u)).length, 0);
      console.log(code, "excluded");
      return;
    }
    await wait(author, "REGISTERED");
    await rpc(outsider, "GetMyTask", { uuid }, true);
    async function step(user, method, params = {}) {
      const x = await rpc(user, method, { uuid, expectedVersion: version, ...params });
      version = x.version;
      return x;
    }
    const roster = await rpc(admin, "ListEligibleAssignees", { uuid });
    const candidate = roster.assignees.find(x => x.userUuid === executor.uuid);
    assert(candidate);
    const previousVersion = version;
    await step(admin, "AssignTask", { assigneeUuid: executor.uuid });
    const assigned = await rpc(admin, "ListTaskWorkspace", { ...registry, state: "open" });
    assert.equal(assigned.inProgress, 1);
    assert.equal(assigned.rows[0].task.assigneeUuid, executor.uuid);
    const updated = await rpc(admin, "ListEligibleAssignees", { uuid });
    assert.equal(updated.assignees.find(x => x.userUuid === executor.uuid).openTasks, (candidate.openTasks || 0) + 1);
    await assert.rejects(() => rpc(admin, "AssignTask", { uuid, assigneeUuid: executor.uuid, expectedVersion: previousVersion }), /aborted/);
    assert.equal((await dispatch()).total ?? 0, 0);
    assert((await counts(executor)).assignedCount > 0);
    await wait(executor, "ASSIGNED");
    await wait(author, "DELEGATED");
    async function checkGroup(workGroup) {
      const result = await rpc(executor, "ListAssignedTasks", { workGroup });
      assert(result.groupCounts[workGroup] > 0);
      assert(result.tasks.some(t => t.uuid === uuid && t.workGroup === workGroup));
    }
    await checkGroup("new");
    await step(executor, "StartTask");
    await checkGroup("working");
    await step(executor, "RequestTaskClarification", { question: "Уточните дату" });
    await checkGroup("waiting");
    await wait(author, "CLARIFICATION");
    const mine = (completed, search) => rpc(author, "ListMyTasks", { completed, search });
    assert.equal((await mine(false, number)).tasks[0].action, "APPLICANT_ACTION_REPLY");
    assert.equal((await mine(true, number)).tasks?.length ?? 0, 0);
    assert.equal((await mine(false, "%_")).tasks?.length ?? 0, 0);
    const { clarifications } = await rpc(author, "ListTaskClarifications", { uuid });
    await step(author, "AnswerTaskClarification", {
      clarificationId: clarifications[0].id,
      answer: "Завтра",
    });
    await wait(executor, "ANSWERED");
    const first = await step(executor, "CompleteTask", { result: "Подготовлено" });
    const archive = (user, participation) => rpc(user, "ListTaskWorkspace", { workspace: 2, search: number, participation });
    const done = await archive(executor, "done");
    assert.equal(done.rows[0].task.uuid, uuid);
    assert(done.rows[0].assignedToMe);
    assert.equal((await archive(admin, "review")).total ?? 0, 0);
    const m = await wait(author, "RESULT");
    assert(m.text.includes("Владивосток"));
    if (code === "review") {
      await checkGroup("review");
      assert.equal((await counts(admin)).reviewCount, 1);
      assert.equal((await counts(author)).reviewCount ?? 0, 0);
      await wait(admin, "REVIEW");
      await rpc(author, "DecideTaskResult", { uuid, expectedVersion: version, decision: 1 }, true);
      await step(admin, "DecideTaskResult", { decision: 1 });
      assert.equal((await archive(admin, "review")).rows[0].myAction, "result_accepted");
      assert.equal((await mine(true, name)).tasks[0].resultExcerpt, "Подготовлено");
      assert.equal((await items(admin)).length, 1);
      return;
    }
    if (code === "hr") {
      await step(author, "DisputeTaskResult", { reason: "Нужна правка" });
      await wait(executor, "DISPUTED");
    } else {
      await rpc(admin, "DecideTaskResult", { uuid, expectedVersion: version, decision: 1 }, true);
      await step(author, "DecideTaskResult", { decision: 2, reason: "Исправьте" });
      await wait(executor, "RETURNED");
    }
    await checkGroup("returned");
    const next = await step(executor, "CompleteTask", { result: "Исправлено" });
    assert(
      Date.parse(next.reviewDueAt || next.disputeDueAt) >
        Date.parse(first.reviewDueAt || first.disputeDueAt),
    );
    await sleep(3000);
    assert.equal(
      (await items(author)).filter((x) => x.kind === "INBOX_KIND_TASK_RESULT").length,
      2,
    );
    if (code === "hr") {
      sql("UPDATE tasks SET dispute_due_at=now()-interval '1 minute' WHERE uuid='" + uuid + "'");
      await rpc(
        author,
        "DisputeTaskResult",
        { uuid, expectedVersion: version, reason: "Поздно" },
        true,
      );
    }
    if (code === "rector") {
      sql(
        "UPDATE task_result_reviews SET due_at=now()-interval '1 minute' WHERE task_id=(SELECT id FROM tasks WHERE uuid='" +
          uuid +
          "')",
      );
      await rpc(
        author,
        "DecideTaskResult",
        { uuid, expectedVersion: version, decision: 2, reason: "Поздно" },
        true,
      );
      docker("restart", "-t", "2", containers.at(-1));
      await wait(author, "AUTO_CLOSED");
    }
    assert.equal((await items(outsider)).length, 0);
    assert.equal((await items(executor)).length, 3);
    assert.equal(
      (await items(author)).filter((x) => x.kind === "INBOX_KIND_TASK_REGISTERED").length,
      1,
    );
  }
  await flow("review", "Проверка результата", student);
  await flow("hr", "Кадровая справка", staff);
  await flow("private", "Конфиденциальное обращение", student);
  await flow("rector", "Письмо ректору", student);
}
main()
  .catch((e) => {
    console.error(e.cmd ? "Docker operation failed" : e);
    process.exitCode = 1;
  })
  .finally(() => {
    if (containers.length) docker("stop", "-t", "2", ...containers.reverse());
  });
