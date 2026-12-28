import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const here = fileURLToPath(new URL(".", import.meta.url));
export const root = fileURLToPath(new URL("../../../", import.meta.url));
export const term = { id: "ld-2026", name: "2026/27", academicYear: 2026, dateFrom: "2026-09-01", dateTo: "2027-08-31" };
export const url = "http://127.0.0.1:18500/lk/schedula";

export function compose(args, input) {
    return execFileSync("docker", ["compose", "-p", "schedula_test", "-f", "dev/docker-compose.yml",
        "-f", "services/schedula/test-stand/compose.yml", ...args], { cwd: root, input, encoding: "utf8",
        stdio: ["pipe", "pipe", "inherit"], maxBuffer: 8 * 1024 * 1024 });
}

export function sql(database, input) {
    const mdm = database === "mdm";
    return compose(["exec", "-T", mdm ? "postgres" : "schedula-db", "psql", "-XqAt", "-v", "ON_ERROR_STOP=1",
        "-U", mdm ? "postgres" : "schedula", "-d", database], input);
}

export async function connect(login) {
    const users = JSON.parse(readFileSync(here + ".local/users.json", "utf8"));
    const { password } = users.find(user => user.login === login);
    const auth = await fetch("http://127.0.0.1:18401/login", {
        method: "POST", redirect: "manual", body: new URLSearchParams({ username: login, password, return: url }),
    });
    if (auth.status !== 302 || auth.headers.get("location") !== url) throw new Error(`Ошибка входа ${login} (${auth.status})`);
    const cookie = auth.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
    return async (method, body = {}, service = "schedula.service.SchedulaService") => {
        const response = await fetch(`http://127.0.0.1:18400/contract.${service}/${method}`, {
            method: "POST", headers: { "Content-Type": "application/json", cookie }, body: JSON.stringify(body),
        });
        if (!response.ok) throw new Error(`${login}, ${method} (${response.status}): ${await response.text()}`);
        return response.json();
    };
}
