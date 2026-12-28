// Render only temporary copies with synthetic settings and no Docker daemon.
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { basename, join } = require("node:path");

const root = mkdtempSync(join(tmpdir(), "notification-compose-"));
const source = join(__dirname, "../..");
const env = { PATH: process.env.PATH, DOCKER_HOST: "unix:///nonexistent/no-socket" };
const service = "services/notification";
const production = "dvgmu_apps_notification_api";
const stage = "dvgmu_apps_3_0_notification_api";

function render(dir, stand, settings, ...args) {
  const cwd = join(root, dir);
  mkdirSync(cwd, { recursive: true });
  copyFileSync(join(source, dir, "docker-compose.yml"), join(cwd, "docker-compose.yml"));
  if (dir === service) copyFileSync(join(source, dir, "compose.ca.yml"), join(cwd, "compose.ca.yml"));
  writeFileSync(join(cwd, ".env"), (stand ? "STAND=3_0\n" : "") + settings);
  const output = execFileSync(
    stand ? "./stand.sh" : "docker",
    [stand ? basename(dir) : "compose", ...args, "config", "--format", "json"],
    { cwd: stand ? root : cwd, env, encoding: "utf8", stdio: "pipe" },
  );
  return JSON.parse(output.slice(output.indexOf("{")));
}

try {
  copyFileSync(join(source, "stand.sh"), join(root, "stand.sh"));
  const credentials = "INBOX_DB_PASSWORD=test\nINBOX_READER_TOKEN=test\nMAX_ENABLED=true\n";
  const config = credentials + "APP_DOMAIN=stage.invalid\nNOTIFICATION_CA_FILE=/test.pem\n";
  const base = render(service, false, credentials);
  const stand = render(service, true, config, "-f", "docker-compose.yml", "-f", "compose.ca.yml");
  for (const [result, project, container, router] of [
    [base, "notification", production, "fesmu-max"],
    [stand, "dvgmu_apps_3_0_notification", stage, "fesmu-max-3_0"],
  ]) {
    assert.equal(result.name, project);
    assert.equal(result.volumes["inbox-pgdata"].name, project + "_inbox-pgdata");
    assert.equal(result.networks["inbox-private"].name, project + "_inbox-private");
    assert.deepEqual(Object.keys(result.services.inbox_db.networks), ["inbox-private"]);
    assert(!result.services[production]);
    const api = result.services.notification_api;
    assert.equal(api.container_name, container);
    assert.equal(api.labels["traefik.http.routers." + router + ".service"], router);
    assert.equal(api.labels["traefik.http.services." + router + ".loadbalancer.server.port"], "4000");
    console.log(project, container, router);
  }
  const rule = stand.services.notification_api.labels["traefik.http.routers.fesmu-max-3_0.rule"];
  assert.match(rule, /Host\(`stage\.invalid`\)/);
  assert.equal(stand.services.notification_api.volumes[0].source, "/test.pem");
  assert.throws(() => render(service, true, credentials), /APP_DOMAIN/);
  assert.throws(
    () => render(service, true, config + "COMPOSE_PROJECT_NAME=notification\n"),
    /COMPOSE_PROJECT_NAME/,
  );

  for (const [dir, key, required] of [
    ["apps/fesmu", "core_api", ""],
    [
      "services/schedula",
      "schedula_api",
      "POSTGRES_PASSWORD=test\nPACKAGE_FACILITIES=test\nFACILITIES_INTERNAL_TOKEN=test\n" +
        "PACKAGE_MDM=test\nSCHEDULA_INTERNAL_TOKEN=test\n",
    ],
    ["services/tasks", "dvgmu_tasks_api", "TASKS_POSTGRES_PASSWORD=test\n"],
  ]) {
    for (const extra of ["", "PACKAGE_NOTIFICATION=http://" + production + ":4000\n"]) {
      const client = render(dir, true, required + extra).services[key];
      assert.equal(client.environment.PACKAGE_NOTIFICATION, "http://" + stage + ":4000");
    }
    const disabled = render(dir, true, required + "PACKAGE_NOTIFICATION=\n").services[key];
    assert.equal(disabled.environment.PACKAGE_NOTIFICATION, "");
    console.log(key, "→", stage);
  }
} finally {
  rmSync(root, { recursive: true });
}
