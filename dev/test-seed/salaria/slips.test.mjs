import assert from "node:assert/strict";
import test from "node:test";
import { people } from "../people.mjs";
import { payroll } from "./slips.mjs";

const users = people();
const { employees, events } = payroll(users);

test("личные листки всех сотрудников и преподавателей дополняют два профиля Salaria", () => {
    const expected = users.filter(u => u.department && !["staff", "staff2"].includes(u.login));
    assert.deepEqual(employees.map(e => e.owner).sort(), expected.map(u => u.uuid).sort());
    assert.equal(new Set(events.map(e => e.Document.id)).size, events.length);
    assert.equal(events.length, (employees.length - 4) * 11 + 2 * 36 + 2 + 3);
    const byLogin = new Map(expected.map(u => [u.login, u]));
    for (const employee of employees) {
        const user = byLogin.get(employee.login);
        const documents = events.filter(e => e.Person === employee.person && e.Unit === employee.unit);
        const months = { "office-1": 36, "teacher-35-1": 36, "teacher-42-1": 2, "teacher-35-2": 3 }[employee.login] ?? 11;
        assert.equal(employee.months, months);
        assert.equal(new Set(documents.map(e => e.Document.period)).size, months);
        assert.equal(documents[0].Document.period, { 36: "2023-12", 11: "2026-01", 3: "2026-09", 2: "2026-10" }[months]);
        assert.equal(documents.at(-1).Document.period, "2026-11");
        assert.equal(documents[0].Document.job, user.title);
        assert.equal(documents[0].Document.department, employee.department);
        assert.equal(documents[0].Document.slip.employee, [user.last_name, user.first_name, user.patronymic].filter(Boolean).join(" "));
    }
    assert.equal(employees.find(e => e.login === "teacher-42-1").department, "Кафедра химии");
    assert.equal(employees.find(e => e.login === "teacher-17-1").unit, "nursing");
});

test("начисления воспроизводимы, меняются по месяцам и сходятся с выплатами", () => {
    const teacher = users.find(u => u.login === "teacher-35-1");
    const monthly = events.filter(e => e.Person === teacher.login);
    assert.deepEqual(payroll([teacher]).events, monthly);
    assert.ok(new Set(monthly.map(e => e.Document.slip.add)).size > 1);
    const sum = rows => rows.reduce((total, row) => total + row.amount, 0);
    for (const { Document: { period, slip } } of events) {
        assert.equal(slip.formed, new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5)), period === "2026-11" ? 5 : 10)).toISOString().slice(0, 10));
        assert.equal(slip.add, sum(slip.earnings));
        assert.equal(slip.take, sum(slip.deductions));
        assert.equal(slip.paid, sum(slip.payments));
        assert.equal(slip.due, slip.add - slip.take - slip.paid);
        assert.ok(period === "2026-11" ? slip.due > 0 : slip.due === 0);
    }
});
