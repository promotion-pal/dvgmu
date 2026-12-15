import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import test from "node:test";

const cwd = new URL("../../", import.meta.url);

test("Campus не использует настройки соседних стендов", () => {
    const env = {
        ...process.env,
        TASKS_FACILITIES_URL: "https://example.invalid",
        TASKS_FACILITIES_READ_TOKEN: "other",
        SCHEDULA_PUBLIC_ARCHIVE_TERMS: "other",
        SCHEDULA_LECTURE_HALL_IDS: "other",
        VITE_SALARIA_DEMO: "1",
    };
    const config = JSON.parse(execFileSync("docker", [
        "compose", "-p", "fesmu_campus", "-f", "dev/docker-compose.yml", "-f", "dev/campus-stand/compose.yml", "config", "--format", "json",
    ], { cwd, env, encoding: "utf8" }));
    const { tasks, web, schedula } = config.services;
    assert.equal(tasks.environment.TASKS_FACILITIES_URL, "");
    assert.equal(tasks.environment.TASKS_FACILITIES_READ_TOKEN, "");
    assert.equal(schedula.environment.SCHEDULA_PUBLIC_ARCHIVE_TERMS, "");
    assert.equal(schedula.environment.SCHEDULA_LECTURE_HALL_IDS, "");
    assert.equal(web.build.args.VITE_SALARIA_DEMO, "0");
    assert.ok(Object.values(config.volumes).every(volume => volume.name.startsWith("fesmu_campus_")));
    const published = Object.values(config.services).flatMap(service => service.ports ?? []);
    assert.deepEqual(published.map(port => port.host_ip + ":" + port.published).sort(),
        ["127.0.0.1:18600", "127.0.0.1:18601", "127.0.0.1:18700"]);
});

test("Campus отклоняет сетевой контекст до обращения к Compose", () => {
    const result = spawnSync(process.execPath, ["dev/campus-stand/stand.mjs", "seed"], {
        cwd, encoding: "utf8", timeout: 5000,
        env: { ...process.env, DOCKER_CONTEXT: "", DOCKER_HOST: "tcp://127.0.0.1:1" },
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /нужен локальный Docker/);
});
