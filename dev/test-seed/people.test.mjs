import { readFileSync } from "node:fs";
import "./salaria/slips.test.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { dispatchers, executors, permissionGroups } from "./access.mjs";
import { accounts, chairs, people } from "./people.mjs";

const groups = JSON.parse(readFileSync(new URL("./groups.json", import.meta.url)));
const users = people(new Date("2026-09-01T00:00:00Z"));
const byLogin = new Map(users.map(u => [u.login, u]));

const rights = new Map(permissionGroups.map(g => [g.name, g.permissions]));
const effective = user => [...user.permissions, ...user.permissionGroups.flatMap(name => rights.get(name))];

test("полномочия выданы группами без личных назначений и пересечений у пользователя", () => {
    assert.equal(rights.size, permissionGroups.length);
    assert.deepEqual(new Set(users.flatMap(u => u.permissionGroups)), new Set(rights.keys()));
    for (const user of users) {
        assert.deepEqual(user.permissions, [], user.login);
        assert.equal(new Set(user.permissionGroups).size, user.permissionGroups.length, user.login);
        const permissions = effective(user);
        assert.equal(new Set(permissions).size, permissions.length, user.login);
    }
    const members = name => users.filter(u => u.permissionGroups.includes(name)).map(u => u.login);
    assert.deepEqual(members(dispatchers), ["admin", "task-dispatch"]);
    assert.deepEqual(members(executors), ["admin", "task-executor"]);
    assert.deepEqual(members("Инвентарь: ответственные за учёт"), ["inventory", "facilities"]);
    assert.deepEqual(effective(byLogin.get("inventory")), ["purchase.lot_acceptance", "purchase.lot_inventory", "inventory.post"]);
    assert.deepEqual(effective(byLogin.get("facilities")), ["infrastructure.post", "halls.post", "computer_classes.post", "inventory.post"]);
    assert.deepEqual(effective(byLogin.get("staff2")), []);
});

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
    assert.deepEqual(byLogin.get("admin-review").roles, [2]);
    assert.deepEqual(byLogin.get("admin-review").permissionGroups, []);
    assert.deepEqual(users.filter(u => u.roles.includes(4)).map(u => u.login), ["admin"]);
    for (const right of ["schedule_drafts.post", "schedule_publication.post"]) {
        assert.deepEqual(users.filter(u => effective(u).includes(right)).map(u => u.login), ["office-1", "office-2"]);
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
    assert.equal(users.filter(u => u.roles.includes(3)).length, chairs.length * 2 + 27);
    assert.ok(byLogin.has("chair-11"));
    assert.ok(!byLogin.has("chair-118"));
    for (const id of chairs) {
        const staff = users.filter(u => u.department === id);
        assert.equal(staff.filter(u => u.position === 82).length, 1);
        const count = { 32: 5, 35: 10, 39: 4, 40: 5, 41: 6, 42: 5, 44: 4, 45: 4 }[id] ?? 2;
        assert.deepEqual(staff.filter(u => u.roles.includes(3)).map(u => u.login),
            Array.from({ length: count }, (_, i) => "teacher-" + id + "-" + (i + 1)));
    }
    for (const user of users.filter(u => u.position === 82)) {
        assert.deepEqual(effective(user), ["schedule_assignments.post", "schedule_transfer_review.post"]);
    }
    for (const user of users.filter(u => u.roles.includes(3))) {
        assert.deepEqual(effective(user), ["test.current_manage"]);
    }
    for (const login of ["office-1", "office-2"]) {
        assert.deepEqual(effective(byLogin.get(login)).sort(), [
            "schedule.post", "schedule_catalog.post", "schedule_changes.post", "schedule_drafts.post",
            "schedule_publication.post", "schedule_reports.fetch",
        ]);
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
    for (const user of users.filter(u => u.book)) {
        assert.deepEqual(effective(user), user.object_guid ? ["dormitory.register"] : [], user.login);
    }
    for (const login of ["dean", "dean-20", "dean-30", "dean-40", "dean-71"]) {
        assert.deepEqual(effective(byLogin.get(login)), ["deanery.post", "certificate.post", "schedule_transfer_review.post", "schedule_feedback.fetch"]);
    }
    assert.deepEqual(effective(byLogin.get("testing")), [
        "test.exam_manage", "test.results_approve", "tests.post", "exam_tests.post", "schedule_testing.fetch",
    ]);
    assert.ok(byLogin.get("student-10101-2").dormitory);
    assert.equal(byLogin.get("dean-60").department, 54);
    assert.deepEqual(effective(byLogin.get("dean-60")), ["deanery.post", "certificate.post"]);
    assert.deepEqual(effective(byLogin.get("approval")), ["test.results_approve"]);
    assert.deepEqual(effective(byLogin.get("clinic")), ["clinic.content_manage"]);
    assert.deepEqual(effective(byLogin.get("warden")), [
        "dormitory.view", "dormitory.manage", "dormitory.edit", "dormitory.generate_docs",
    ]);
});
