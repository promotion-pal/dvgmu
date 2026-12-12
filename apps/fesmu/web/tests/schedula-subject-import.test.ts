import assert from "node:assert/strict";
import test from "node:test";
import {
    sourceDepartmentKey, subjectImportCandidates, suggestSourceDepartments,
    type SubjectImportSource,
} from "../src/widgets/schedula/schedula-subject-import.utils.ts";

const source = (changes: Partial<SubjectImportSource> = {}): SubjectImportSource => ({
    source: "План!A5", plan: "310501-1-2026.plx", code: "Б1.О.1", name: "Практикум", department: "11-ЛОР", departmentCode: "11",
    faculty: "Лечебный факультет", program: "31.05.01 Лечебное дело", ...changes,
});

test("учебный код кафедры сопоставляется по проверенному названию, а совпадающий код MDM не используется напрямую", () => {
    const options = [
        { value: 11, label: "Кафедра общей и клинической хирургии" },
        { value: 12, label: "Кафедра оториноларингологии" },
    ];
    const row = source({ department: "11 — ЛОР" });
    assert.equal(sourceDepartmentKey(row), "11-лор");
    const suggestions = suggestSourceDepartments([row, source({ department: "12-НЕИЗВЕСТНАЯ", departmentCode: "12" })], options);
    assert.deepEqual(suggestions.map(item => item.candidates.map(candidate => candidate.value)), [[12], []]);
});

test("два одинаковых названия кафедры с разными кодами MDM остаются на ручном выборе", () => {
    const options = [
        { value: 5, label: "Кафедра госпитальной терапии (код MDM 5)" },
        { value: 110, label: "Кафедра госпитальной терапии (код MDM 110)" },
    ];
    const [suggestion] = suggestSourceDepartments([source({ department: "2-ГТ", departmentCode: "2" })], options);
    assert.deepEqual(suggestion.candidates.map(candidate => candidate.value), [5, 110]);
});

test("повтор дисциплины в разных планах сохраняет источники и создаёт одну запись каталога", () => {
    const first = source({ name: "  УЧЕБНЫЙ  практикум  " });
    const second = source({ source: "План!A99", plan: "310502-1-2026.plx", code: "Б1.О.9", name: "Учебный практикум" });
    const departments = new Map([[sourceDepartmentKey(first), 12]]);
    const rows = subjectImportCandidates([first, second], [], departments, new Map());
    assert.equal(rows.length, 1);
    assert.equal(rows[0].status, "new");
    assert.deepEqual(rows[0].sources, [first, second]);
    assert.equal(rows[0].key, "учебный практикум");
    const sameBlock = source({ name: "Клинический практикум" });
    assert.equal(subjectImportCandidates([first, sameBlock], [], departments, new Map()).length, 2);
});

test("существующая дисциплина никогда не становится строкой добавления при расхождении кафедры", () => {
    const row = source();
    const departments = new Map([[sourceDepartmentKey(row), 12]]);
    const already = subjectImportCandidates([row], [{ id: "current", name: "ПРАКТИКУМ", departmentId: 12 }], departments, new Map());
    assert.equal(already[0].status, "exists");
    assert.equal(already[0].current[0].id, "current");
    for (const departmentId of [0, 11]) {
        const conflict = subjectImportCandidates([row], [{ id: "current", name: "Практикум", departmentId }], departments, new Map([["практикум", 12]]));
        assert.equal(conflict[0].status, "conflict");
    }
});

test("разные кафедры для новой дисциплины требуют подтверждённого выбора по исходным строкам", () => {
    const first = source();
    const second = source({ source: "План!A99", department: "24-Ф", departmentCode: "24" });
    const departments = new Map([[sourceDepartmentKey(first), 12], [sourceDepartmentKey(second), 41]]);
    const conflict = subjectImportCandidates([first, second], [], departments, new Map());
    assert.equal(conflict[0].status, "conflict");
    assert.deepEqual(conflict[0].departmentChoices, [12, 41]);
    const confirmed = subjectImportCandidates([first, second], [], departments, new Map([["практикум", 41]]));
    assert.equal(confirmed[0].status, "new");
    assert.equal(confirmed[0].departmentId, 41);
    departments.delete(sourceDepartmentKey(first));
    const unresolved = subjectImportCandidates([first, second], [], departments, new Map([["практикум", 41]]));
    assert.equal(unresolved[0].status, "unmapped");
});
