import test from "node:test";
import assert from "node:assert/strict";
import { compare } from "./compare.mjs";

const actor = "00000000-0000-4000-8000-000000000001";
const soon = "2027-01-01T00:00:00.000000Z";
const later = "2027-01-01T00:00:00.000001Z";
const direct = [actor, "executor", "7", "direct", null];
const group = [actor, "executor", "7", "group:2", null];
const before = { service: "tasks", db: "tasks", at: "2026-12-01T10:00:00Z", grants: [direct] };
const after = { ...before, at: "2026-12-01T10:10:00Z", grants: [group] };

test("замена и дублирование источника сохраняют право", () => {
    assert.deepEqual(compare(before, after), []);
    const overlap = { ...after, grants: [group, direct] };
    assert.deepEqual(compare(before, overlap), []);
    assert.deepEqual(compare(before, overlap, before), []);
});

test("моделирование отзыва выявляет потерю и сокращение срока до фактического удаления", () => {
    const simulated = grants => compare(before, { ...after, grants }, before);
    assert.deepEqual(simulated([direct]), [["removed", actor, "executor", "7"]]);
    assert.deepEqual(simulated([direct, [...group.slice(0, 4), soon]]), [["expiry", actor, "executor", "7"]]);
    assert.throws(() => simulated([group]));
    assert.throws(() => compare({ ...before, grants: [group] }, after, after));
    assert.throws(() => compare(before, { ...after, grants: [direct] }, { ...before, grants: [direct, direct] }));
    assert.throws(() => compare({ ...before, grants: [] }, { ...after, grants: [direct] }, before));
});

test("выявляет расширение срока при нескольких совпадающих основаниях", () => {
    const first = [...direct.slice(0, 4), soon];
    const second = [...group.slice(0, 4), later];
    const timed = { ...before, grants: [first] };
    assert.deepEqual(compare(timed, { ...after, grants: [second, first] }), [["expiry", actor, "executor", "7"]]);
    assert.deepEqual(compare(timed, after), [["expiry", actor, "executor", "7"]]);
});

test("назначение в другом подразделении Salaria не заменяет исходное", () => {
    const service = "salaria/audit";
    const original = { ...before, service, grants: [[actor, "audit", "it", "direct", null]] };
    const changed = { ...after, service, grants: [[actor, "audit", "nursing", "group:2", null]] };
    assert.deepEqual(compare(original, changed), [["removed", actor, "audit", "it"], ["added", actor, "audit", "nursing"]]);
    assert.throws(() => compare(original, { ...changed, service: "salaria/monitor" }));
    assert.throws(() => compare(original, after));
});

test("не сравнивает разные БД, неверно упорядоченные или повреждённые снимки", () => {
    assert.throws(() => compare(before, { ...after, db: "other" }));
    assert.throws(() => compare(after, before));
    assert.throws(() => compare(before, { ...after, grants: [[actor, "executor", "7", "direct", "invalid"]] }));
});
