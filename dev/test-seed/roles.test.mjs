import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("переключение доступно только в демонстрационной сессии admin", { skip: !process.env.TEST_ROLE_ORIGIN }, async t => {
    const origin = process.env.TEST_ROLE_ORIGIN;
    const users = JSON.parse(readFileSync(new URL("./generated/users.json", import.meta.url)));
    const gateway = "http://127.0.0.1:28371";
    const path = "/api/v1/auth/test-roles";
    const cookies = response => response.headers.getSetCookie().map(s => s.split(";")[0]).join("; ");
    const scope = response => response.headers.getSetCookie().filter(s => !s.startsWith("test_role="))
        .map(s => [s.split("=")[0], ...s.split("; ").filter(attr => /^(Domain|Path)=/i.test(attr))]).sort();
    let loginScope;
    const call = (cookie, login, source = origin) => fetch(gateway + path, {
        method: "POST", headers: { origin: source, cookie, "X-Test-Role": login },
    });
    async function login(username) {
        const { password } = users.find(u => u.login === username);
        const response = await fetch(gateway + "/login", {
            method: "POST", body: new URLSearchParams({ username, password }), redirect: "manual",
        });
        assert.equal(response.status, 302);
        loginScope = scope(response);
        return cookies(response);
    }
    const logout = cookie => fetch(gateway + "/api/v1/auth/logout", { method: "POST", headers: { cookie } });
    assert.equal((await call("", "list")).status, 403);
    const student = await login("student-10101-1");
    t.after(() => logout(student));
    assert.equal((await call(student, "list")).status, 204);
    assert.equal((await call(student, "admin")).status, 403);
    let session = await login("admin");
    t.after(() => logout(session));
    assert.equal((await call(session, "staff", "https://example.org")).status, 403);
    assert.equal((await call(session, "unknown")).status, 400);
    for (const login of ["student-10101-1", "office-1", "teacher-35-1", "admin"]) {
        const switched = await call(session, login);
        assert.equal(switched.status, 204);
        assert.deepEqual(scope(switched), loginScope);
        session = cookies(switched);
        const result = await call(session, "list");
        assert.equal(result.status, 200);
        const data = await result.json();
        assert.equal(data.current, login);
        assert.equal(data.users.length, users.length);
        for (const user of data.users) assert.deepEqual(Object.keys(user).sort(), ["login", "name", "role"]);
    }
});
