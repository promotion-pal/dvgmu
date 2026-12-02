import { useEffect, useMemo, useState, type ComponentProps } from "react";
import { createPortal } from "react-dom";
import { ConnectError } from "@connectrpc/connect";
import type { WorkloadItem } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { Input } from "@/shared/ui/input";
import { schedulaClient } from "./schedula.api";
import { SchedulaPlacement } from "./schedula-placement.ui";
import { dateLabel } from "./schedula.utils";
import { useUserProvider } from "@/features/provider/user.provider";
import { incompatible, restoreLectureRows, workloadGroups, workloadRemaining, type SavedRow } from "./schedula-lecture.utils";
import { WorkloadCompleteBadge } from "./schedula-workload-status.ui";

type Props = Omit<ComponentProps<typeof SchedulaPlacement>, "item" | "additional" | "preview"> & {
    choices: WorkloadItem[];
    groupsHost: HTMLDivElement | null;
    plannerEntry: string;
    lecture: WorkloadItem;
};

export function SchedulaLecture({ choices, groupsHost, plannerEntry, lecture, ...props }: Props) {
    const user = useUserProvider(state => state.user?.uuid);
    const { termId, subjectId, instructorId } = lecture;
    const key = JSON.stringify(["schedula-lecture", user, plannerEntry, termId, subjectId, instructorId]);
    const [saved, setSaved] = useState<SavedRow[]>(() => {
        try {
            const stored = sessionStorage.getItem(key);
            const previousKey = JSON.stringify(["schedula-lecture", user, plannerEntry, termId, subjectId]);
            const rows = JSON.parse(stored ?? sessionStorage.getItem(previousKey) ?? "[]");
            return Array.isArray(rows) ? rows.filter(row => row && typeof row.id === "string" && typeof row.groups === "string" &&
                (stored !== null || choices.some(item => item.id === row.id))) : [];
        } catch { return []; }
    });
    const onSelect = (rows: WorkloadItem[]) => {
        const snapshot = rows.map(row => ({ id: row.id, revision: row.revision, groups: workloadGroups(row) }));
        setSaved(snapshot);
        try { sessionStorage.setItem(key, JSON.stringify(snapshot)); } catch { /* Selection remains available on this page. */ }
    };
    const [query, setQuery] = useState("");
    const [placementView, setPlacementView] = useState<URLSearchParams>();
    const date = placementView?.get("date");
    const [attendance, setAttendance] = useState<{ date: string; rows?: Map<string, WorkloadItem>; error?: string }>();
    useEffect(() => {
        if (!date) return;
        const controller = new AbortController();
        schedulaClient.workloadFetch({ termId, lecture: { subjectId, instructorId, date, includeAllPeriods: true } }, { signal: controller.signal }).then(
            ({ items }) => { if (!controller.signal.aborted) setAttendance({ date, rows: new Map(items.map(row => [row.id, row])) }); },
            (error: unknown) => { if (!controller.signal.aborted) setAttendance({ date, error: ConnectError.from(error).rawMessage }); },
        );
        return () => controller.abort();
    }, [termId, subjectId, instructorId, date]);
    const current = attendance?.date === date ? attendance : undefined;
    const count = (row: WorkloadItem, index: number) => {
        const counted = current?.rows?.get(row.id);
        if (counted?.revision !== row.revision) return 0;
        return counted.audienceAttendance[index] ?? (row.audiences.length === 1 ? counted.expectedAttendance : 0);
    };
    const { selected, notices } = useMemo(() => restoreLectureRows(choices, saved), [choices, saved]);
    const first = selected[0];
    const additional = useMemo(() => selected.slice(1), [selected]);
    const visible = choices.filter(row => selected.includes(row) || workloadGroups(row).toLowerCase().includes(query.trim().toLowerCase()));
    const counts = selected.flatMap(row => row.audiences.map((_, index) => count(row, index)));
    const total = counts.reduce((sum, value) => sum + value, 0);
    const unknown = counts.some(value => value === 0);
    const totalLabel = selected.length && !current && date ? "уточняем численность…" :
        unknown ? (total ? `${total} чел. + группы без данных` : "численность неизвестна") : `${total} чел.`;
    const item = first ? { ...first,
        dateFrom: selected.map(r => r.dateFrom).sort().at(-1)!,
        dateTo: selected.map(r => r.dateTo).sort()[0],
        audiences: selected.flatMap(r => r.audiences),
        equipment: [...new Set(selected.flatMap(r => r.equipment))],
    } : date && (date < lecture.dateFrom || date > lecture.dateTo)
        ? choices.find(row => row.dateFrom <= date && date <= row.dateTo) ?? lecture : lecture;
    return <>
        {groupsHost && createPortal(<fieldset aria-label="Группы лекции" disabled={props.busy} className="min-w-0 space-y-2">
            <div role="status" className="text-sm">
                <p className="font-semibold">Всего выбрано: {totalLabel}</p>
                {date && <p className="text-xs text-muted-foreground">Численность на {dateLabel(date, true)}</p>}
                {current?.error && <p className="text-xs text-destructive">{current.error}</p>}
            </div>
            <Input aria-label="Поиск по группе" placeholder="Поиск по группе" value={query} onChange={e => setQuery(e.target.value)} />
            <ul className="space-y-1">{visible.map(row => {
                const checked = selected.includes(row);
                const remaining = workloadRemaining(row);
                const reason = checked || remaining === 0 ? "" : remaining < row.hoursPerClass ? "Недостаточно часов" : incompatible(row, selected);
                return <li key={row.id} className={remaining === 0 ? "rounded-md bg-emerald-50 dark:bg-emerald-950/60" : undefined}>
                    <label className="flex items-start gap-2 px-2 py-1 text-sm">
                        <input type="checkbox" checked={checked} disabled={!checked && (remaining === 0 || !!reason)} className="mt-1"
                            onChange={e => onSelect(e.target.checked ? [...selected, row] : selected.filter(other => other.id !== row.id))} />
                        <span className="min-w-0">
                            {row.audiences.map((audience, index) => {
                                const size = count(row, index);
                                return <span key={JSON.stringify([audience.group, audience.subgroup])} className="block">
                                    {row.coursePlanId && `${row.facultyName} · ${audience.course} курс${row.senior ? " (старший)" : ""} · `}{audience.group}{audience.subgroup && ` / ${audience.subgroup}`} · {size ? `${size} чел.` : !current && date ? "…" : "Нет данных о численности"}
                                </span>;
                            })}
                            <span className="block text-xs text-muted-foreground">
                                По {row.hoursPerClass} ак. ч. · Остаток {remaining} ак. ч.{reason && ` · ${reason}`}
                            </span>
                            {remaining === 0 && <WorkloadCompleteBadge />}
                        </span>
                    </label>
                </li>;
            })}</ul>
            {notices.length > 0 && <div role="status" className="text-sm">{notices.map(note => <p key={note}>{note}</p>)}</div>}
            {!visible.length && <p className="text-sm">Подходящих строк нагрузки нет.</p>}
        </fieldset>, groupsHost)}
        <SchedulaPlacement key={JSON.stringify([item.id, selected.map(row => row.id)])} {...props} initialView={placementView}
            onViewChange={setPlacementView} filters={undefined} item={item} additional={additional} preview={!first} />
    </>;
}
