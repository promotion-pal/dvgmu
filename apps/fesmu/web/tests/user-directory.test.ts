import assert from "node:assert/strict";
import test from "node:test";
import { filterDirectory } from "../src/widgets/user/directory-filter.ts";

const users = [
    { firstName: "Анна", lastName: "Ким", email: "ann@domain.test", roles: [2, 3], status: 1, phone: "8345" },
    { firstName: "Анна", lastName: "Ким", email: "kim@domain.test", roles: [3], status: 2 },
    { firstName: "Иван", lastName: "Иванов", patronymic: "Иванович", email: "", roles: [], status: 0 },
];

test("directory filters combine the selected role and status with name, email or phone", () => {
    assert.deepEqual(filterDirectory(users, "  КИМ анна  ", "1", "3"), [users[0]]);
    assert.deepEqual(filterDirectory(users, "ANN@", undefined, "2"), [users[0]]);
    assert.deepEqual(filterDirectory(users, "345", "1"), [users[0]]);
    assert.deepEqual(filterDirectory(users, "Ким", "2", "2"), []);
    assert.deepEqual(filterDirectory(users, "", undefined, "3"), users.slice(0, 2));
});

test("no role and unspecified status are distinct from unrestricted directory filters", () => {
    assert.deepEqual(filterDirectory(users, "Иванович", undefined, "none"), [users[2]]);
    assert.deepEqual(filterDirectory(users, "", "0"), [users[2]]);
    assert.deepEqual(filterDirectory(users, "", "2", "none"), []);
    assert.equal(filterDirectory(users, "  "), users);
});
