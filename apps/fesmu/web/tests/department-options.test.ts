import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type * as config from "../src/shared/config/departments.ts";
import type * as planner from "../src/widgets/schedula/schedula-planner.utils.ts";
import { matchesDepartment } from "../src/shared/components/department/department-filter.ts";
import { createSchedulaServer } from "./schedula-vite.ts";

const vite = await createSchedulaServer();
const { DEPARTMENT_FILTER_OPTIONS, DEPARTMENT_LABEL, DEPARTMENT_OPTIONS, TEACHING_DEPARTMENT_OPTIONS, teachingDepartmentChoices } =
    await vite.ssrLoadModule("/src/shared/config/departments.ts") as typeof config;
const { departments } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-planner.utils.ts") as typeof planner;

test("фильтр сотрудников и заявок различает все коды, создание оставляет один на название", async () => {
    const { DepartmentFilter } = await vite.ssrLoadModule("/src/shared/components/department/department-picker.tsx");
    const values = DEPARTMENT_FILTER_OPTIONS.map(d => d.value).sort((a, b) => a - b);
    assert.deepEqual(values, Object.keys(DEPARTMENT_LABEL).map(Number).filter(Boolean));
    assert.equal(new Set(DEPARTMENT_FILTER_OPTIONS.map(d => d.label)).size, values.length);
    assert.equal(new Set(DEPARTMENT_OPTIONS.map(d => d.label)).size, DEPARTMENT_OPTIONS.length);
    assert.equal(matchesDepartment([118], 11), false);
    assert.equal(matchesDepartment([118], 118), true);
    for (const { value, legacy, label } of DEPARTMENT_FILTER_OPTIONS) {
        assert.equal(DEPARTMENT_OPTIONS.some(d => d.value === value), !legacy);
        if (!legacy) continue;
        assert.ok(label.includes(`код MDM ${value}`));
        const markup = renderToStaticMarkup(createElement(DepartmentFilter, { value, onChange() {} }));
        assert.ok(markup.includes(`код MDM ${value}`));
    }
});

test("прежняя кафедра доступна только при точном допуске и сохраняется в форме и закреплении PLX", async () => {
    const { PlxDepartmentMappings } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-plx-departments.ui.tsx");
    const { SchedulaSelect } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-select.ui.tsx");
    for (const [current, saved] of [[11, 118], [32, 112], [35, 117]]) {
        const allowed = departments.filter(d => [saved].includes(d.value));
        assert.deepEqual(allowed.map(d => d.value), [saved]);
        assert.ok(TEACHING_DEPARTMENT_OPTIONS.some(d => d.value === current));
        assert.ok(!teachingDepartmentChoices().some(d => d.value === saved));
        const choices = teachingDepartmentChoices(saved);
        assert.equal(choices.length, TEACHING_DEPARTMENT_OPTIONS.length + 1);
        const select = renderToStaticMarkup(createElement(SchedulaSelect, {
            name: "department", label: "Кафедра", options: choices, value: saved,
        }));
        assert.ok(select.includes(`код MDM ${saved}`));
        assert.ok(select.includes(`value="${saved}"`));
        const html = renderToStaticMarkup(createElement(PlxDepartmentMappings, {
            mappings: [{ revision: 1, name: "Кафедра", departmentId: saved }], onSaved() {},
        }));
        assert.ok(html.includes(`код MDM ${saved}`));
    }
});

test("фильтры назначений и циклов показывают прежний код только в списке доступных кафедр", async () => {
    const { SchedulaDepartment } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-department.ui.tsx");
    const { SchedulaCycles } = await vite.ssrLoadModule("/src/widgets/schedula/schedula-cycles.ui.tsx");
    for (const [component, prop] of [[SchedulaDepartment, "departments"], [SchedulaCycles, "allowed"]] as const) {
        const render = (allowed: number[]) => renderToStaticMarkup(createElement(component, {
            departmentId: 118, [prop]: allowed, params: new URLSearchParams(), update() {},
        }));
        assert.match(render([35, 118]), /aria-label="Кафедра: Кафедра общей и клинической хирургии \(код MDM 118\)"/);
        assert.doesNotMatch(render([35, 11]), /aria-label="Кафедра: Кафедра общей и клинической хирургии/);
    }
});
