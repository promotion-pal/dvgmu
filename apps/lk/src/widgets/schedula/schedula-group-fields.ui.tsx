import { useState } from "react";
import type { StudentGroupOption } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { Input } from "@/widgets/schedula/shared/ui/input";
import { SchedulaSelect } from "./schedula-select.ui";

interface Props {
    groups: StudentGroupOption[];
    initial: { group: string; subgroup: string; course: number };
    suffix: string;
    requireSubgroup?: boolean;
    onChange?: () => void;
}

const labelStyle = "grid min-w-0 gap-1 text-sm font-medium";

export function SchedulaGroupFields({ groups, initial, suffix, requireSubgroup, onChange }: Props) {
    const [group, setGroup] = useState(initial.group);
    const [subgroup, setSubgroup] = useState(initial.subgroup);
    const [course, setCourse] = useState(String(initial.course));
    const selectedGroup = groups.find((option) => option.group === group);
    const subgroups = selectedGroup?.subgroups ?? [];

    return <>
        <SchedulaSelect label="Группа" name={`group${suffix}`} value={group || undefined} required
            placeholder={groups.length ? "Выберите группу" : "Нет действующих групп"}
            options={[...(group && !selectedGroup ? [{ value: group, label: group }] : []),
                ...groups.map((option) => ({ value: option.group, label: option.group }))]}
            onChange={(value) => {
                if (group === value) return;
                const courses = groups.find((option) => option.group === value)?.courses;
                setGroup(value);
                setSubgroup("");
                setCourse(courses?.length === 1 ? String(courses[0]) : "");
                onChange?.();
            }} />
        <SchedulaSelect label="Подгруппа" name={`subgroup${suffix}`} value={subgroup || (requireSubgroup ? undefined : "")}
            required={requireSubgroup} disabled={!group} placeholder={group && !subgroups.length ? "Нет подгрупп" : "Выберите подгруппу"}
            onChange={(value) => {
                if (subgroup === value) return;
                setSubgroup(value);
                onChange?.();
            }}
            options={[...(requireSubgroup ? [] : [{ value: "", label: "Вся группа" }]),
                ...(subgroup && !subgroups.includes(subgroup) ? [{ value: subgroup, label: subgroup }] : []),
                ...subgroups.map((option) => ({ value: option, label: option }))]} />
        <label className={labelStyle}>
            Курс
            <Input type="number" name={`course${suffix}`} min={1} max={6} value={course} required onChange={(event) => setCourse(event.target.value)} />
        </label>
    </>;
}
