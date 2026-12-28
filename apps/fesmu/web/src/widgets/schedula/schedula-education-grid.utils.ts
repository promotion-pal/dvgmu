import type { Audience, Event } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import type { WorkloadItem } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { groupBlocks, type AudienceFilter, type EducationBlock } from "./schedula-education-blocks.utils";

const programs = new Map([
    ["10", "Лечебное дело"], ["20", "Педиатрия"], ["30", "Стоматология"], ["40", "Фармация"], ["11", "Медицинская биохимия"],
]);

export function subjectColor(id: string) {
    let hue = 0;
    for (const c of id) hue = (hue * 31 + c.charCodeAt(0)) % 360;
    return { "--subject-hue": hue } as React.CSSProperties;
}

export type EducationFlow = { id: string; course: number; faculty: string; number: number; groups: string[] };

const compare = new Intl.Collator("ru", { numeric: true }).compare;
const programOrder = [...programs.values()];

export function educationGroup(group: string, course: number) {
    const code = /^(\d{2})[1-6](\d{2})$/.exec(group);
    const number = code?.[1] === "10" && course <= 3 && Number(code[2]) > 10 ? 2 : 1;
    return { faculty: programs.get(code?.[1] ?? ""), number };
}

export function educationFlows(items: WorkloadItem[]) {
    const known = new Map<string, string>();
    for (const item of items) {
        if (item.facultyName) for (const a of item.audiences) known.set(a.group, item.facultyName);
    }
    const flows = new Map<string, EducationFlow>();
    for (const item of items) for (const { group, course } of item.audiences) {
        const { faculty: program, number } = educationGroup(group, course);
        const faculty = program ?? known.get(group) ?? "Без факультета";
        const id = JSON.stringify([faculty, course, number]);
        const flow = flows.get(id) ?? { id, course, faculty, number, groups: [] };
        if (!flow.groups.includes(group)) flow.groups.push(group);
        flows.set(id, flow);
    }
    for (const flow of flows.values()) flow.groups.sort(compare);
    return [...flows.values()].sort((a, b) => a.course - b.course ||
        programOrder.indexOf(a.faculty) - programOrder.indexOf(b.faculty) || compare(a.faculty, b.faculty) || a.number - b.number);
}

export function inFlow(flow: EducationFlow, a: Audience) {
    return flow.course === a.course && flow.groups.includes(a.group);
}

export function educationPeriod(items: WorkloadItem[], flows: EducationFlow[]): AudienceFilter {
    const periods = new Map<string, { course: number; plan?: WorkloadItem; manual: WorkloadItem[] }>();
    for (const flow of flows) for (const group of flow.groups) periods.set(group, { course: flow.course, manual: [] });
    for (const item of items) for (const a of item.audiences) {
        const period = periods.get(a.group);
        if (!period || period.course !== a.course) continue;
        if (item.semester) period.plan = item;
        else period.manual.push(item);
    }
    return (a, event) => {
        const d = event.details!;
        const period = periods.get(a.group);
        if (!period || a.course && a.course !== period.course) return false;
        const includes = (row: WorkloadItem) => (!d.termId || row.termId === d.termId) && row.dateFrom <= d.date && d.date <= row.dateTo;
        if (period.plan && includes(period.plan)) return true;
        return period.manual.some(row => (!period.plan || row.subjectId === d.subjectId && row.type === d.type) && includes(row));
    };
}

export function visibleFlows(flows: EducationFlow[], members: WorkloadItem[], both: boolean) {
    const audiences = members.flatMap(row => row.audiences);
    const selected = flows.filter(flow => audiences.some(a => inFlow(flow, a)));
    if (!selected.length) return flows.slice(0, 1);
    return both ? flows.filter(f => selected.some(s => s.course === f.course && s.faculty === f.faculty)) : selected;
}

export const educationStarts = [510, 640, 770, 885, 995];
export function educationRow(start: number) {
    return [9 * 60 + 45, 11 * 60 + 45, 14 * 60 + 15, 16 * 60 + 20].filter(boundary => start >= boundary).length;
}

export function educationCells(events: Event[], groups: string[], inPeriod?: AudienceFilter) {
    const rows = educationStarts.map(() => groups.map(() => [] as EducationBlock[]));
    const blocks = groupBlocks(events, groups, inPeriod).flat().sort((a, b) => a.first.details!.startMinute! - b.first.details!.startMinute!);
    for (const block of blocks) {
        const start = block.first.details!.startMinute!;
        const row = educationRow(start);
        groups.forEach((group, col) => {
            if (block.audiences.some(a => a.group === group)) rows[row][col].push(block);
        });
    }
    const taken = rows.map(row => row.map(() => false));
    return rows.map((row, r) => row.flatMap((lessons, col) => {
        if (taken[r][col]) return [];
        const same = (i: number, j: number) => !taken[i][j] && lessons.length === rows[i][j].length &&
            lessons.every((block, index) => block === rows[i][j][index]);
        let width = 1, height = 1;
        if (lessons.length) {
            while (col + width < groups.length && same(r, col + width)) width++;
            const end = Math.max(...lessons.map(({ first }) => first.details!.startMinute! + first.details!.durationMinutes));
            while (r + height < rows.length && educationStarts[r + height] + 45 <= end &&
                rows[r + height].slice(col, col + width).every(cell => !cell.length)) height++;
            for (let i = r; i < r + height; i++) taken[i].fill(true, col, col + width);
        }
        return [{ col, width, height, lessons }];
    }));
}
