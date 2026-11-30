import { useMemo, useState, type ComponentProps } from "react";
import type { WorkloadItem } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { Input } from "@/shared/ui/input";
import { SchedulaPlacement } from "./schedula-placement.ui";
import { dateLabel } from "./schedula.utils";
import { useUserProvider } from "@/features/provider/user.provider";
import { incompatible, restoreLectureRows, workloadGroups, workloadRemaining, type SavedRow } from "./schedula-lecture.utils";

type Props = Omit<ComponentProps<typeof SchedulaPlacement>, "item" | "additional"> & {
    choices: WorkloadItem[];
    plannerEntry: string;
    termId: string;
    subjectId: string;
};

export function SchedulaLecture({ choices, plannerEntry, termId, subjectId, ...props }: Props) {
    const user = useUserProvider(state => state.user?.uuid);
    const key = JSON.stringify(["schedula-lecture", user, plannerEntry, termId, subjectId]);
    const [saved, setSaved] = useState<SavedRow[]>(() => {
        try {
            const rows = JSON.parse(sessionStorage.getItem(key) ?? "[]");
            return Array.isArray(rows) ? rows.filter(row => row && typeof row.id === "string" && typeof row.groups === "string") : [];
        } catch { return []; }
    });
    const onSelect = (rows: WorkloadItem[]) => {
        const snapshot = rows.map(row => ({ id: row.id, revision: row.revision, groups: workloadGroups(row) }));
        setSaved(snapshot);
        try { sessionStorage.setItem(key, JSON.stringify(snapshot)); } catch { /* Selection remains available on this page. */ }
    };
    const [query, setQuery] = useState("");
    const { selected, notices } = useMemo(() => restoreLectureRows(choices, saved), [choices, saved]);
    const first = selected[0];
    const additional = useMemo(() => selected.slice(1), [selected]);
    const instructor = (row: WorkloadItem) => props.catalog.instructors.find(i => i.id === row.instructorId)?.name ?? row.instructorId;
    const label = (row: WorkloadItem) => `${workloadGroups(row)} · ${instructor(row)}`;
    const visible = choices.filter(row => selected.includes(row) || label(row).toLowerCase().includes(query.trim().toLowerCase()));
    const item = first && { ...first,
        dateFrom: selected.map(r => r.dateFrom).sort().at(-1)!,
        dateTo: selected.map(r => r.dateTo).sort()[0],
        audiences: selected.flatMap(r => r.audiences),
        equipment: [...new Set(selected.flatMap(r => r.equipment))],
    };
    return <div className="min-w-0 space-y-3">
        <fieldset disabled={props.busy} className="space-y-2 rounded-lg border p-3">
            <legend className="px-1 font-semibold">Группы на эту пару</legend>
            <Input aria-label="Поиск по группе или преподавателю" placeholder="Группа или преподаватель" value={query} onChange={e => setQuery(e.target.value)} />
            <div className="max-h-52 space-y-1 overflow-auto">{visible.map(row => {
                const checked = selected.includes(row);
                const reason = checked ? "" : incompatible(row, selected);
                return <label key={row.id} className="flex items-start gap-2 py-1 text-sm">
                    <input type="checkbox" checked={checked} disabled={!!reason} className="mt-1"
                        onChange={e => onSelect(e.target.checked ? [...selected, row] : selected.filter(other => other.id !== row.id))} />
                    <span>{label(row)}<span className="block text-xs text-muted-foreground">
                        По {row.hoursPerClass} ак. ч. · Остаток {workloadRemaining(row)} · {dateLabel(row.dateFrom, true)} – {dateLabel(row.dateTo, true)} {reason && `· ${reason}`} {workloadRemaining(row) < row.hoursPerClass && "· Недостаточно часов"}
                    </span></span>
                </label>;
            })}</div>
            {notices.length > 0 && <div role="status" className="text-sm">{notices.map(note => <p key={note}>{note}</p>)}</div>}
            {!visible.length && <p className="text-sm">Подходящих строк нагрузки нет.</p>}
            {!selected.length && <p className="text-sm text-muted-foreground">Выберите строки нагрузки, чтобы проверить время и аудитории.</p>}
        </fieldset>
        {item && <SchedulaPlacement key={JSON.stringify(selected.map(row => row.id))} {...props} filters={undefined} item={item} additional={additional} />}
    </div>;
}
