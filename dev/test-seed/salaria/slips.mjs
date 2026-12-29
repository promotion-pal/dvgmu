import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const contract = readFileSync(new URL("../../../services/mdm/api/contract/mdm/enum/user.enum.proto", import.meta.url), "utf8");
export const departments = new Map(Array.from(contract.matchAll(/\/\/ ([^\r\n]+)\s+USER_EMPLOYEE_DEPARTMENT_\w+\s*=\s*(\d+);/g),
    ([, name, id]) => [Number(id), name]));
const salaries = { 1: 165000, 59: 100000, 66: 95000, 74: 68000, 82: 85000, 120: 78000, 138: 52000, 144: 125000 };

const historyMonths = new Map([
    ["office-1", 36], ["teacher-35-1", 36],
    ["teacher-42-1", 2], ["teacher-35-2", 3],
]);

function category(position) {
    if ([74, 82, 138].includes(position)) return "pps";
    if ([1, 59, 66, 120, 144].includes(position)) return "aup";
    if ([18, 94].includes(position)) return "technical";
    return "support";
}

function slip(employee, salary, bonus, formed, settled) {
    const add = salary + bonus;
    const take = Math.round(add * 13 / 10000) * 100;
    const advance = Math.round(salary * 0.4);
    const payments = [{ id: "advance", label: "За первую половину месяца", amount: advance }];
    if (settled) payments.push({ id: "balance", label: "Зарплата за месяц", amount: add - take - advance });
    const paid = settled ? add - take : advance;
    return {
        employee, formed, salary, add, take, paid, due: add - take - paid, before: 0, after: 0,
        earnings: [
            { id: "salary", label: "Должностной оклад", amount: salary },
            { id: "bonus", label: "Стимулирующая выплата", amount: bonus },
        ],
        deductions: [{ id: "tax", label: "НДФЛ", amount: take }],
        payments,
    };
}

export function payroll(users) {
    const employees = [];
    const events = [];
    for (const user of users) {
        const { login, uuid, department, position, title } = user;
        if (!department || login === "staff" || login === "staff2") continue;
        const label = departments.get(department);
        if (!label || !title) throw Error("Нет подразделения или должности для " + login);
        const unit = department === 17 ? "nursing" : department === 70 ? "it" : "mdm-" + department;
        const name = [user.last_name, user.first_name, user.patronymic].filter(Boolean).join(" ");
        const months = historyMonths.get(login) ?? 11;
        employees.push({ login, title, months, owner: uuid, name, person: login, unit, department: label, category: category(position) });

        const seed = createHash("sha256").update("payroll/" + uuid).digest();
        const salary = ((salaries[position] ?? 46000) + seed[0] * 40) * 100;
        for (let offset = months - 1; offset >= 0; offset--) {
            const period = new Date(Date.UTC(2026, 10 - offset, 1)).toISOString().slice(0, 7);
            const settled = offset > 0;
            const received = new Date(Date.UTC(2026, 11 - offset, settled ? 10 : 5)).toISOString().slice(0, 10);
            const id = login + "-" + period;
            const rate = offset < 11 ? seed[11 - offset] : createHash("sha256").update(id).digest()[0];
            const bonus = (1500 + rate * 35) * 100;
            events.push({
                Key: id, Person: login, Assignment: "main", Unit: unit, Approved: true, Kind: "publish",
                Document: {
                    id, version: 1, period, job: title, department: label, received,
                    slip: slip(name, salary, bonus, received, settled),
                },
            });
        }
    }
    return { events, employees };
}
