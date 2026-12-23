import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";

function services(...args) {
    const plan = execFileSync("make", ["-n", "up", "PANEL=0", ...args], {
        cwd: new URL("../", import.meta.url),
        env: { PATH: process.env.PATH, TMPDIR: process.env.TMPDIR },
        encoding: "utf8",
    });
    return plan.match(/^for s in (.+); do/m)[1].split(/\s+/);
}

test("Полный запуск включает зависимости расписания и помещений до портала", () => {
    const required = ["mdm", "facilities", "schedula", "fesmu"];
    assert.deepEqual(services().filter(name => required.includes(name)), required);
});

test("Выборочный запуск сохраняет заданный список сервисов", () => {
    assert.deepEqual(services("SERVICES=auth fesmu"), ["auth", "fesmu"]);
});
