import { useState } from "react";
import type { WorkloadItem } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { Checkbox } from "@/widgets/schedula/shared/ui/checkbox";
import { Input } from "@/widgets/schedula/shared/ui/input";
import { schedulaClient } from "./schedula.api";
import { dateLabel } from "./schedula.utils";
import { usePlannerQuery } from "./schedula-planner.fn";
import { incompatible, lectureAttendanceLabel, workloadGroups, workloadRemaining } from "./schedula-lecture.utils";
import { WorkloadCompleteBadge } from "./schedula-workload-status.ui";

interface Props {
    lecture: WorkloadItem;
    choices: WorkloadItem[];
    selected: WorkloadItem[];
    onSelect: (rows: WorkloadItem[]) => void;
    date: string;
}

export function SchedulaLecture({ lecture, choices, selected, onSelect, date }: Props) {
    const [query, setQuery] = useState("");
    const attendance = usePlannerQuery(schedulaClient.workloadFetch, {
        termId: lecture.termId, lecture: { subjectId: lecture.subjectId, date, includeAllPeriods: true },
    });
    const countedRows = new Map(attendance?.data?.items.map(row => [row.id, row]));
    const count = (row: WorkloadItem, index: number) => {
        const counted = countedRows.get(row.id);
        if (counted?.revision !== row.revision) return 0;
        return counted.audienceAttendance[index] ?? (row.audiences.length === 1 ? counted.expectedAttendance : 0);
    };
    const outsideFilters = selected.filter(row => !choices.includes(row));
    const search = query.trim().toLowerCase();
    const visible = [...outsideFilters, ...choices.filter(row => !search || selected.includes(row) || workloadGroups(row).toLowerCase().includes(search))];
    const counts = selected.flatMap(row => row.audiences.map((_, index) => count(row, index)));
    const totalLabel = selected.length && !attendance ? "уточняем численность…" : lectureAttendanceLabel(counts);
    return <fieldset aria-label="Группы лекции" className="portal-filters min-w-0 space-y-2 border-x border-b p-2">
        <div role="status" className="text-sm">
            <p className="font-semibold">Всего выбрано: {totalLabel}</p>
            <p className="text-xs text-muted-foreground">Численность на {dateLabel(date, true)}</p>
            {attendance?.error && <p className="text-xs text-destructive">{attendance.error}</p>}
        </div>
        <Input type="search" aria-label="Поиск по группе" placeholder="Поиск по группе" value={query} onChange={e => setQuery(e.target.value)} />
        <ul className="space-y-1">{visible.map(row => {
            const checked = selected.includes(row);
            const remaining = workloadRemaining(row);
            const reason = checked || remaining === 0 ? "" : remaining < row.hoursPerClass ? "Недостаточно часов" : incompatible(row, selected);
            return <li key={row.id} className={remaining === 0 ? "rounded-md bg-emerald-50 dark:bg-emerald-950/60" : undefined}>
                <label className="flex items-start gap-2 px-2 py-1 text-sm">
                    <Checkbox checked={checked} disabled={!checked && (remaining === 0 || !!reason)} className="mt-1"
                        onCheckedChange={next => onSelect(next ? [...selected, row] : selected.filter(other => other.id !== row.id))} />
                    <span className="min-w-0">
                        {row.audiences.map((audience, index) => {
                            const size = count(row, index);
                            return <span key={JSON.stringify([audience.group, audience.subgroup])} className="block">
                                {row.coursePlanId && `${row.facultyName} · ${audience.course} курс · `}{audience.group}{audience.subgroup && ` / ${audience.subgroup}`} · {size ? `${size} чел.` : !attendance ? "…" : "Нет данных о численности"}
                            </span>;
                        })}
                        <span className="block text-xs text-muted-foreground">
                            По {row.hoursPerClass} ак. ч. · Остаток {remaining} ак. ч.{reason && ` · ${reason}`}
                        </span>
                        {outsideFilters.includes(row) && <small>В потоке · вне выбранных фильтров</small>}
                        {remaining === 0 && <WorkloadCompleteBadge />}
                    </span>
                </label>
            </li>;
        })}</ul>
        {!visible.length && <p className="text-sm">Подходящих строк нагрузки нет.</p>}
    </fieldset>;
}
