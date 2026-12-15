import { readFileSync } from "node:fs";
import "./salaria/slips.test.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { accounts, chairs, people } from "./people.mjs";

const groups = JSON.parse(readFileSync(new URL("./groups.json", import.meta.url)));
const users = people(new Date("2026-09-01T00:00:00Z"));
const byLogin = new Map(users.map(u => [u.login, u]));

test("вход доступен всем сотрудникам и студентам всех программ со связанным профилем", () => {
    const logins = accounts(users);
    assert.equal(logins.length, users.filter(u => u.department).length + 15);
    assert.ok(users.filter(u => u.department).every(u => u.object_guid && u.roles.includes(2)));
    assert.deepEqual(logins.filter(u => u.login.startsWith("student-")).map(u => u.login),
        ["10101-1", "10101-2", "10102-1", "10503-11", "10601-1", "20101-1", "30101-1", "40101-1",
            "55101-1", "56301-1", "57101-1", "60101-1", "62101-1", "64101-1", "71101-1"].map(id => "student-" + id));
    assert.equal(new Set(logins.map(u => u.object_guid)).size, logins.length);
    assert.equal(new Set(users.map(u => u.uuid)).size, users.length);
    assert.equal(byLogin.size, users.length);
    for (const login of ["nolink", "payroll-manager", "head-it", "monitor", "testing-2"]) {
        assert.equal(byLogin.has(login), false);
    }
    for (const u of logins) {
        assert.equal(byLogin.get(u.login).object_guid, u.object_guid);
    }
    assert.deepEqual(byLogin.get("admin").roles, [4, 2]);
    assert.deepEqual(users.filter(u => u.roles.includes(4)).map(u => u.login), ["admin"]);
    for (const right of ["schedule_drafts.post", "schedule_publication.post"]) {
        assert.deepEqual(users.filter(u => u.permissions?.includes(right)).map(u => u.login), ["office-1", "office-2"]);
    }
    assert.equal(byLogin.get("rector").uuid, "00000000-0000-4000-8000-000000000007");
    assert.equal(byLogin.get("accounting").uuid, "00000000-0000-4000-8000-000000000010");
});

test("каждая кафедра имеет заведующего и преподавателей", () => {
    const contract = readFileSync(new URL("../../services/mdm/api/contract/mdm/enum/user.enum.proto", import.meta.url), "utf8");
    const codes = Array.from(contract.matchAll(/USER_EMPLOYEE_DEPARTMENT_KAFEDRA_\w+\s*=\s*(\d+);/g), m => Number(m[1]));
    assert.ok(codes.length >= 68);
    assert.deepEqual(chairs, codes.filter(id => id < 106 || id > 127));
    assert.equal(chairs.length, 46);
    assert.equal(users.filter(u => u.position === 82).length, chairs.length);
    assert.equal(users.filter(u => u.roles.includes(3)).length, chairs.length * 2);
    assert.ok(byLogin.has("chair-11"));
    assert.ok(!byLogin.has("chair-118"));
    for (const id of chairs) {
        const staff = users.filter(u => u.department === id);
        assert.equal(staff.filter(u => u.position === 82).length, 1);
        assert.ok(staff.filter(u => u.roles.includes(3)).length >= 2);
    }
    for (const login of ["office-1", "office-2"]) {
        assert.ok(byLogin.get(login).permissions.includes("schedule_drafts.post"));
    }
});

test("состав групп и курсов совпадает с реестром association и dormitory", () => {
    const students = users.filter(u => u.book);
    assert.equal(students.length, 3092);
    assert.equal(new Set(students.map(u => u.group)).size, 284);
    assert.equal(new Set(students.map(u => u.book)).size, students.length);
    assert.equal(new Set(users.map(u => u.last_name + u.first_name + u.patronymic)).size, users.length);
    const courses = [0, 0, 0, 0, 0, 0];
    const counts = {};
    for (const u of students) {
        const course = Number(u.group[2]);
        assert.match(u.book, /^[0-9]{7}$/);
        assert.equal(Number(u.book.slice(2, 4)), 27 - course);
        courses[course - 1]++;
        const key = u.group + "-" + u.book.slice(0, 2);
        counts[key] = (counts[key] ?? 0) + 1;
    }
    assert.deepEqual(courses, [730, 696, 515, 461, 390, 300]);
    assert.deepEqual(Object.entries(counts).sort().map(([key, n]) => [...key.split("-"), n]), groups);
});

test("профили Campus охватывают все программы и разделяют полномочия", () => {
    const students = users.filter(u => u.book && u.object_guid);
    assert.deepEqual(new Set(students.map(u => u.book.slice(0, 2))), new Set(groups.map(g => g[1])));
    assert.ok(students.every(u => u.permissions.includes("dormitory.register")));
    assert.ok(byLogin.get("student-10101-2").dormitory);
    assert.equal(byLogin.get("dean-60").department, 54);
    assert.deepEqual(byLogin.get("dean-60").permissions, ["deanery.post", "certificate.post"]);
    assert.deepEqual(byLogin.get("approval").permissions, ["test.results_approve"]);
    assert.deepEqual(byLogin.get("clinic").permissions, ["clinic.content_manage"]);
    assert.deepEqual(byLogin.get("warden").permissions, [
        "dormitory.view", "dormitory.manage", "dormitory.edit", "dormitory.generate_docs",
    ]);
});
