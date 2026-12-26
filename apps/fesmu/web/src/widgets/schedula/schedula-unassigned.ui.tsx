import { useState } from "react";
import { ConnectError } from "@connectrpc/connect";
import type { UnassignedVisibilityRow as Row } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { toast } from "sonner";
import { CommonFilterMultiSelect, CommonPagination } from "@/shared/components/filter";
import { CommonServiceError } from "@/shared/components/state";
import { Button } from "@/shared/ui/button";
import { Checkbox } from "@/shared/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { schedulaClient } from "./schedula.api";
import { usePlannerQuery } from "./schedula-planner.fn";
import { facultyLabel, setVisibility, visibilityChanges, visibilityRows, type VisibilityFilter } from "./schedula-unassigned.utils";
import { dateLabel, eventTypes, timeLabel } from "./schedula.utils";

type Props = { termId: string; termName: string; semester: number };
const all: VisibilityFilter = { faculties: [], courses: [], groups: [], search: "" };
const compare = new Intl.Collator("ru", { numeric: true }).compare;
const options = (values: string[]) => [...new Set(values)].sort(compare).map(value => ({ value, label: value }));
const pageSize = 25;

export function SchedulaUnassigned(props: Props) {
    const [open, setOpen] = useState(false);
    return <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>
            <Button type="button" variant="outline">Отображение пар</Button>
        </DialogTrigger>
        {open && <VisibilityForm {...props} onClose={() => setOpen(false)} />}
    </Dialog>;
}

function VisibilityForm({ termId, termName, semester, onClose }: Props & { onClose: () => void }) {
    const [attempt, setAttempt] = useState(0);
    const query = usePlannerQuery(schedulaClient.unassignedVisibilityFetch, { termId, semester }, attempt);
    const rows = query?.version === attempt ? query.data?.rows ?? [] : [];
    const [filter, setFilter] = useState(all);
    const [page, setPage] = useState(1);
    const [changed, setChanged] = useState(new Set<Row>());
    const [review, setReview] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const list = review ? rows.filter(row => changed.has(row)) : visibilityRows(rows, filter);
    const pageRows = list.slice((page - 1) * pageSize, page * pageSize);
    const needsReview = changed.size > 1 || changed.size === 1 && !pageRows.some(row => changed.has(row));
    const visible = (row: Row) => row.visible !== changed.has(row);
    const checked = list.filter(visible).length;
    const show = [...changed].filter(visible).length;
    const updateFilter = (values: Partial<VisibilityFilter>) => {
        setFilter({ ...filter, ...values });
        setPage(1);
    };
    const reload = () => {
        setAttempt(attempt + 1);
        setError("");
        setReview(false);
        setChanged(new Set());
        updateFilter(all);
    };
    const save = async () => {
        if (busy || !changed.size) return;
        if (!review && needsReview) {
            setReview(true);
            setPage(1);
            return;
        }
        setBusy(true);
        setError("");
        try {
            const { updated } = await schedulaClient.unassignedVisibilityUpdate({ termId, semester, changes: visibilityChanges(changed) });
            toast.success("Отображение пар сохранено", { description: `Изменено строк: ${updated}` });
            onClose();
        } catch (cause) {
            setError(ConnectError.from(cause).rawMessage);
        } finally {
            setBusy(false);
        }
    };
    return <DialogContent data-schedula className="max-h-[90dvh] gap-3 overflow-y-auto sm:max-w-2xl" showCloseButton={!busy}
        onEscapeKeyDown={event => { if (busy) event.preventDefault(); }}
        onPointerDownOutside={event => { if (busy) event.preventDefault(); }}>
        <DialogHeader>
            <DialogTitle>{review ? "Подтвердите изменения" : "Пары без назначения аудитории и преподавателей"}</DialogTitle>
            <DialogDescription>{termName}{semester > 0 && ` · ${semester}-й семестр`}</DialogDescription>
        </DialogHeader>
        {query?.error ? <CommonServiceError service="schedula" hint={query.error} onRetry={reload} /> :
            query?.version !== attempt ? <p role="status">Загружаем пары…</p> :
            !rows.length ? <p role="status">В этом периоде нет пар с датой и временем без назначений.</p> : <>
            {review ? <p role="status">Изменения по всем фильтрам. Пар: {new Set(list.map(row => row.eventId)).size} · Групп: {new Set(list.map(row => row.group)).size}</p> : <>
                <p>Отметьте пары для личного расписания студентов. Снимите отметку, чтобы скрыть пару. После изменения пары или назначения ресурсов показ прекращается.</p>
                <div className="portal-filters grid gap-2 sm:grid-cols-3">
                    <CommonFilterMultiSelect compact wrap label="Факультет" allLabel="Все факультеты" values={filter.faculties}
                        options={options(rows.map(facultyLabel))} onChange={faculties => updateFilter({ faculties })} />
                    <CommonFilterMultiSelect compact wrap label="Курс" allLabel="Все курсы" values={filter.courses}
                        options={options(rows.map(row => String(row.course)))} onChange={courses => updateFilter({ courses })} />
                    <CommonFilterMultiSelect compact wrap label="Группа" allLabel="Все группы" values={filter.groups}
                        options={options(rows.map(row => row.group))} onChange={groups => updateFilter({ groups })} />
                </div>
                <div className="flex items-center gap-2">
                    <Input type="search" aria-label="Поиск занятий" placeholder="Дисциплина, вид занятия или дата" value={filter.search}
                        onChange={event => updateFilter({ search: event.target.value })} />
                    <Button type="button" variant="ghost" onClick={() => updateFilter(all)}>Сбросить фильтры</Button>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="flex min-h-11 items-center gap-2 px-2 font-medium">
                        <Checkbox className="data-[state=indeterminate]:[&_svg]:hidden data-[state=indeterminate]:after:block data-[state=indeterminate]:after:mx-auto data-[state=indeterminate]:after:h-0.5 data-[state=indeterminate]:after:w-2.5 data-[state=indeterminate]:after:bg-current"
                            checked={checked > 0 && (checked === list.length || "indeterminate")} disabled={!list.length || busy}
                            onCheckedChange={value => setChanged(setVisibility(changed, list, value === true))} />
                        Показывать все найденные пары
                    </label>
                    <span aria-live="polite">Отмечено строк: {checked} из {list.length}</span>
                </div>
            </>}
            {!list.length ? <p role="status">По этим фильтрам пары не найдены.</p> :
                <div key={JSON.stringify([page, filter, review])} className="max-h-[30dvh] divide-y overflow-y-auto rounded-md border">
                    {pageRows.map(row =>
                        <label key={JSON.stringify([row.eventId, row.group])} className="flex items-center gap-2 p-2">
                            {review ? <strong className="w-20 shrink-0">{visible(row) ? "Показать" : "Скрыть"}</strong> :
                                <Checkbox disabled={busy} checked={visible(row)} onCheckedChange={value => setChanged(setVisibility(changed, [row], value === true))} />}
                            <span className="grid min-w-0 gap-0.5 wrap-anywhere">
                                <strong>{row.subjectName} · {eventTypes[row.type]}</strong>
                                <span className="text-muted-foreground">{dateLabel(row.date)} · {timeLabel(row.startMinute)} · Группа {row.group}{row.subgroupLabel && ` · Подгр. ${row.subgroupLabel}`}</span>
                            </span>
                        </label>)}
                </div>}
            {list.length > pageSize && <CommonPagination page={page} pageSize={pageSize} pageCount={Math.ceil(list.length / pageSize)}
                total={list.length} onPageChange={setPage} />}
            {error && <div role="alert" className="text-destructive">{error}{" "}
                <Button type="button" variant="outline" onClick={reload}>Загрузить заново</Button>
            </div>}
            <DialogFooter className="sm:items-center">
                <span className="mr-auto" aria-live="polite">Показать: {show} · Скрыть: {changed.size - show}</span>
                <Button type="button" variant="outline" disabled={busy} onClick={review ? () => { setReview(false); setPage(1); } : onClose}>
                    {review ? "Назад" : "Закрыть"}
                </Button>
                <Button type="button" disabled={busy || !changed.size} onClick={() => void save()}>
                    {busy ? "Сохраняем…" : review ? "Подтвердить" : needsReview ? "Проверить изменения" : "Сохранить"}
                </Button>
            </DialogFooter>
        </>}
    </DialogContent>;
}
