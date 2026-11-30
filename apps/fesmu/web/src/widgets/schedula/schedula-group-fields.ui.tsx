import { useState } from "react";
import type { StudentGroupOption } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { Input } from "@/shared/ui/input";

interface Props {
    groups: StudentGroupOption[];
    initial: { group: string; subgroup: string; course: number };
    suffix: string;
}

const labelStyle = "grid min-w-0 gap-1 text-sm font-medium";
const selectStyle = "h-9 w-full min-w-0 rounded-md border bg-background px-2 text-sm disabled:opacity-50";

export function SchedulaGroupFields({ groups, initial, suffix }: Props) {
    const [group, setGroup] = useState(initial.group);
    const [subgroup, setSubgroup] = useState(initial.subgroup);
    const [course, setCourse] = useState(String(initial.course));
    const selectedGroup = groups.find((option) => option.group === group);
    const subgroups = selectedGroup?.subgroups ?? [];

    return <>
        <label className={labelStyle}>
            Группа
            <select name={`group${suffix}`} className={selectStyle} value={group} required onChange={(event) => {
                const value = event.target.value;
                const courses = groups.find((option) => option.group === value)?.courses;
                setGroup(value);
                setSubgroup("");
                setCourse(courses?.length === 1 ? String(courses[0]) : "");
            }}>
                <option value="">{groups.length ? "Выберите группу" : "Нет действующих групп"}</option>
                {group && !selectedGroup && <option value={group}>{group}</option>}
                {groups.map((option) => <option key={option.group} value={option.group}>{option.group}</option>)}
            </select>
        </label>
        <label className={labelStyle}>
            Подгруппа
            <select name={`subgroup${suffix}`} className={selectStyle} value={subgroup}
                disabled={!group} onChange={(event) => setSubgroup(event.target.value)}>
                <option value="">Вся группа</option>
                {subgroup && !subgroups.includes(subgroup) && <option value={subgroup}>{subgroup}</option>}
                {subgroups.map((option) => <option key={option} value={option}>{option}</option>)}
            </select>
        </label>
        <label className={labelStyle}>
            Курс
            <Input type="number" name={`course${suffix}`} min={1} max={6} value={course} required onChange={(event) => setCourse(event.target.value)} />
        </label>
    </>;
}
