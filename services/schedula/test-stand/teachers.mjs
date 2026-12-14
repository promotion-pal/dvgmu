import assert from "node:assert/strict";

const teachingPositions = new Set([7, 74, 76, 82, 83, 138, 145, 171]);

export function teachers(rows, departments, person) {
    const profiles = new Map();
    const counts = new Map();
    const keys = new Set();
    for (const row of rows.toSorted((a, b) => Number(a.source_row) - Number(b.source_row))) {
        const department = Number(row.department);
        const position = Number(row.position);
        if (!departments.includes(department) || !teachingPositions.has(position)) continue;
        const status = Number(row.status);
        const { source_key } = row;
        assert.ok(source_key && !keys.has(source_key) && row.status && Number.isInteger(status),
            `Проверьте назначение в строке ${row.source_row}`);
        keys.add(source_key);
        // В кадровом CSV после отчества встречаются пометки о ставке и совместительстве.
        const [last_name, first_name, patronymic = ""] = row.full_name.trim().split(/\s+/u);
        assert.ok(first_name, `Проверьте ФИО в строке ${row.source_row}`);
        const key = `${last_name} ${first_name} ${patronymic}`.toLowerCase();
        if (!profiles.has(key)) {
            const n = (counts.get(department) ?? 0) + 1;
            counts.set(department, n);
            profiles.set(key, person(`teacher-${department}-${n}`, 3, {
                last_name, first_name, patronymic, department, position, status, appointments: [],
            }));
        }
        profiles.get(key).appointments.push({ department, position, status, source_key });
    }
    return [...profiles.values()];
}
