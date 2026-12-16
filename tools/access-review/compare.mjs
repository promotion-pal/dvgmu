import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const services = new Set(["mdm", "tasks", "salaria/analytics", "salaria/audit", "salaria/monitor", "salaria/payslip_question"]);
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/;
const timestamp = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/;

function effective(snapshot, simulate = []) {
    if (!Array.isArray(snapshot.grants)) throw Error("Нет списка назначений");
    const rights = new Map();
    const skip = new Set(simulate.map(row => JSON.stringify(row)));
    for (const row of snapshot.grants) {
        const [actor, permission, scope, source, expires] = row;
        if (!Array.isArray(row) || row.length !== 5 || !uuid.test(actor) ||
            typeof permission !== "string" || !permission || typeof source !== "string" || !source ||
            (scope !== null && typeof scope !== "string") ||
            (expires !== null && (!timestamp.test(expires) || !Number.isFinite(Date.parse(expires))))) {
            throw Error("Некорректная строка снимка");
        }
        if (source === "direct" && skip.delete(JSON.stringify(row))) continue;
        const key = JSON.stringify([actor, permission, scope]);
        const current = rights.get(key);
        if (current === undefined || (current !== null && (expires === null || expires > current))) rights.set(key, expires);
    }
    if (skip.size) throw Error("В партии есть отсутствующие или непрямые назначения");
    return rights;
}

export function compare(before, after, batch) {
    if (!services.has(before.service) || !before.db || before.service !== after.service || before.db !== after.db ||
        !(Date.parse(before.at) < Date.parse(after.at))) throw Error("Несовместимые снимки или неверный порядок");
    if (batch !== undefined && (batch.service !== before.service || batch.db !== before.db ||
        !Array.isArray(batch.grants) || !batch.grants.length)) throw Error("Неверная партия");
    const start = effective(before);
    if (batch) {
        const original = new Set(before.grants.map(row => JSON.stringify(row)));
        for (const row of batch.grants) {
            if (!original.delete(JSON.stringify(row))) throw Error("В партии неточная копия или повтор назначения");
        }
    }
    const end = effective(after, batch?.grants);
    const changes = [];
    for (const key of new Set([...start.keys(), ...end.keys()])) {
        if (start.get(key) === end.get(key)) continue;
        const kind = !start.has(key) ? "added" : !end.has(key) ? "removed" : "expiry";
        changes.push([kind, ...JSON.parse(key)]);
    }
    return changes;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const [before, after, batch, ...extra] = process.argv.slice(2);
    const read = path => JSON.parse(readFileSync(path, "utf8"));
    try {
        if (!after || extra.length) throw Error("Неверные параметры");
        const changes = compare(read(before), read(after), batch ? read(batch) : undefined);
        console.log(JSON.stringify(changes));
        if (changes.length) process.exitCode = 1;
    } catch {
        // Не выводим содержимое повреждённого отчёта, включая фрагменты ошибок JSON.parse.
        console.error("Сверка невозможна. Проверьте два снимка, их порядок и файл партии.");
        process.exitCode = 2;
    }
}
