import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ConnectError } from "@connectrpc/connect";
import type { Term } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import { EventType } from "@fesmu/contract/schedula/enum/schedule.enum_pb";
import type { CatalogFetchResponse, WorkloadItem } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { SchedulaPlacement } from "./schedula-placement.ui";
import { schedulaClient } from "./schedula.api";
import { dateLabel, eventTypes } from "./schedula.utils";

const selectStyle = "h-9 w-full min-w-0 rounded-md border bg-background px-2 text-sm";
const maxHours = 2147483647;

function Field({ label, children }: { label: string; children: ReactNode }) {
    return <label className="grid min-w-0 gap-1 text-sm font-medium">{label}{children}</label>;
}

function classCount(hours: number, perClass: number) {
    const full = Math.floor(hours / perClass);
    const remainder = hours % perClass;
    return `Полных пар: ${full}` + (remainder ? ` · ещё ${remainder} ак. ч. на неполную пару` : "");
}

interface RegistryProps {
    catalog: CatalogFetchResponse;
    termId: string;
    initialDate?: string;
    selectedRowId?: string | null;
    onPlaced: () => void;
    onTermChange: (id: string) => void;
    onClose: () => void;
}

export function SchedulaWorkload({ catalog, termId, initialDate, selectedRowId, onPlaced, onTermChange, onClose }: RegistryProps) {
    const terms = catalog.catalog?.terms ?? [];
    const term = terms.find((item) => item.id === termId);
    const [editor, setEditor] = useState<WorkloadItem | "new">();
    const [placement, setPlacement] = useState<WorkloadItem>();
    const [notice, setNotice] = useState("");
    const [busy, setBusy] = useState(false);
    const [version, setVersion] = useState(0);
    const [state, setState] = useState<{ version: number; items?: WorkloadItem[]; error?: string }>();
    const reload = () => setVersion((value) => value + 1);
    useEffect(() => {
        if (!term) return;
        const controller = new AbortController();
        schedulaClient.workloadFetch({ termId: term.id }, { signal: controller.signal }).then(
            ({ items }) => { if (!controller.signal.aborted) setState({ version, items }); },
            (cause: unknown) => { if (!controller.signal.aborted) setState({ version, error: ConnectError.from(cause).rawMessage }); },
        );
        return () => controller.abort();
    }, [term, version]);

    const visibleItems = selectedRowId ? state?.items?.filter((item) => item.id === selectedRowId) : state?.items;
    return <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-4xl">
            <DialogHeader><DialogTitle>{placement ? "Разместить занятия" : editor === "new" ? "Новая позиция нагрузки" : editor ? "Изменить нагрузку" : "Реестр нагрузки"}</DialogTitle></DialogHeader>
            {placement ? <SchedulaPlacement item={placement} catalog={catalog} initialDate={initialDate} busy={busy} setBusy={setBusy}
                onBack={() => { setPlacement(undefined); reload(); }} onSaved={(count) => {
                    setPlacement(undefined); setNotice(count === 1 ? "Пара сохранена в черновиках." : `Сохранено черновиков: ${count}.`); reload(); onPlaced();
                }} /> : editor && term ? <WorkloadForm initial={editor === "new" ? undefined : editor} term={term} catalog={catalog} busy={busy}
                setBusy={setBusy} onBack={() => { setEditor(undefined); reload(); }} /> : <>
                {notice && <p role="status">{notice}</p>}
                {terms.length > 0 && <Field label="Семестр"><select className={selectStyle} value={termId} onChange={(e) => onTermChange(e.target.value)}>
                    {terms.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select></Field>}
                {selectedRowId && <Button variant="outline" size="sm" className="w-fit" onClick={() => onTermChange(termId)}>Все позиции семестра</Button>}
                {!term ? <p>Добавьте семестр в справочники.</p> : <>
                    {!catalog.catalog?.subjects.length ? <p>Добавьте дисциплину в справочники.</p> :
                        !catalog.instructors.length ? <p>В справочнике нет действующих преподавателей.</p> :
                            <Button className="w-fit" onClick={() => setEditor("new")}>Добавить позицию</Button>}
                    {state?.version !== version ? <p role="status">Загружаем нагрузку…</p> :
                        state.error ? <div role="alert"><p>{state.error}</p><Button variant="outline" onClick={reload}>Повторить</Button></div> :
                            !visibleItems?.length ? <p className="text-muted-foreground">{selectedRowId ? "Позиция не найдена в этом семестре." : "В этом семестре пока нет позиций нагрузки."}</p> :
                                <ul className="space-y-2">{visibleItems.map((item) => {
                                    const remaining = item.plannedHours - item.draftHours - item.publishedHours;
                                    return <li key={item.id} className="rounded-lg border p-3">
                                    <div className="flex flex-wrap items-start justify-between gap-2">
                                        <div><h3 className="font-semibold">{catalog.catalog?.subjects.find((s) => s.id === item.subjectId)?.name ?? item.subjectId}</h3>
                                            <p className="text-sm">{eventTypes[item.type]} · {catalog.instructors.find((t) => t.id === item.instructorId)?.name ?? item.instructorId}</p></div>
                                        <div className="flex flex-wrap gap-2">
                                            <Button size="sm" disabled={remaining < item.hoursPerClass} onClick={() => { setNotice(""); setPlacement(item); }}>Разместить</Button>
                                            <Button variant="outline" size="sm" onClick={() => setEditor(item)}>Изменить</Button>
                                        </div>
                                    </div>
                                    <p className="mt-2 text-sm">{item.audiences.map((a) => a.subgroup ? `${a.group} (подгр. ${a.subgroup})` : a.group).join(", ")} · {dateLabel(item.dateFrom)} – {dateLabel(item.dateTo)}</p>
                                    <p className="text-sm">План {item.plannedHours} ак. ч. · По {item.hoursPerClass} ак. ч. за пару · {item.durationMinutes} мин</p>
                                    <p className="text-sm">В черновиках {item.draftHours} ак. ч. · Опубликовано {item.publishedHours} ак. ч.</p>
                                    <p className="mt-1 text-sm font-medium">Остаток {remaining} ак. ч. · {classCount(remaining, item.hoursPerClass)}</p>
                                </li>; })}</ul>}
                </>}
            </>}
        </DialogContent>
    </Dialog>;
}

interface FormProps {
    catalog: CatalogFetchResponse;
    term: Term;
    initial?: WorkloadItem;
    busy: boolean;
    setBusy: (busy: boolean) => void;
    onBack: () => void;
}

function WorkloadForm({ catalog, term, initial, busy, setBusy, onBack }: FormProps) {
    const [groups, setGroups] = useState(() => initial?.audiences.map((a, key) => ({ ...a, key })) ?? [{ key: 0, group: "", subgroup: "", course: 1 }]);
    // Keep the same creation ID when a save succeeds but its response is lost.
    const [positionId] = useState(() => initial?.id ?? crypto.randomUUID());
    const nextKey = useRef(groups.length);
    const [plan, setPlan] = useState(initial?.plannedHours.toString() ?? "");
    const [perClass, setPerClass] = useState(initial?.hoursPerClass.toString() ?? "2");
    const [from, setFrom] = useState(initial?.dateFrom ?? term.dateFrom);
    const [error, setError] = useState("");
    const submit = async (e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        if (busy) return;
        const data = new FormData(e.currentTarget);
        const text = (name: string) => String(data.get(name) ?? "").trim();
        setBusy(true);
        setError("");
        try {
            await schedulaClient.workloadSave({ item: {
                id: positionId, revision: initial?.revision, termId: term.id,
                subjectId: text("subject"), instructorId: text("instructor"), type: Number(text("type")) as EventType,
                dateFrom: from, dateTo: text("until"), plannedHours: Number(plan), hoursPerClass: Number(perClass),
                durationMinutes: Number(text("duration")), equipment: text("equipment").split(",").map((s) => s.trim()).filter(Boolean),
                audiences: groups.map(({ key }) => ({ group: text("group-" + key), subgroup: text("subgroup-" + key), course: Number(text("course-" + key)) })),
            } });
            onBack();
        } catch (cause) {
            setError(ConnectError.from(cause).rawMessage);
        } finally {
            setBusy(false);
        }
    };

    return <form onSubmit={submit} className="space-y-4">
        <p className="text-sm text-muted-foreground">{term.name}</p>
        <fieldset disabled={busy} className="grid min-w-0 gap-3 sm:grid-cols-2">
            <Field label="Дисциплина"><select name="subject" className={selectStyle} defaultValue={initial?.subjectId ?? ""} required>
                <option value="">Выберите дисциплину</option>{catalog.catalog?.subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select></Field>
            <Field label="Вид занятия"><select name="type" className={selectStyle} defaultValue={initial?.type ?? EventType.LECTURE}>
                {Object.entries(eventTypes).slice(1).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
            </select></Field>
            <Field label="Преподаватель"><select name="instructor" className={selectStyle} defaultValue={initial?.instructorId ?? ""} required>
                <option value="">Выберите преподавателя</option>{catalog.instructors.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select></Field>
            <Field label="Оборудование через запятую"><Input name="equipment" defaultValue={initial?.equipment.join(", ")} /></Field>
            <Field label="Начало периода"><Input type="date" min={term.dateFrom} max={term.dateTo} required value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
            <Field label="Конец периода"><Input type="date" name="until" min={from || term.dateFrom} max={term.dateTo} required defaultValue={initial?.dateTo ?? term.dateTo} /></Field>
        </fieldset>
        <fieldset disabled={busy} className="space-y-2">
            <legend className="mb-1 font-medium">Группы на занятии</legend>
            {groups.map((a) => <div key={a.key} className="grid gap-2 rounded-md border p-2 sm:grid-cols-[2fr_2fr_1fr_auto] sm:items-end">
                <Field label="Группа"><Input name={"group-" + a.key} defaultValue={a.group} required /></Field>
                <Field label="Подгруппа"><Input name={"subgroup-" + a.key} defaultValue={a.subgroup} placeholder="Вся группа" /></Field>
                <Field label="Курс"><Input type="number" name={"course-" + a.key} min={1} max={6} defaultValue={a.course} required /></Field>
                {groups.length > 1 && <Button type="button" variant="ghost" onClick={() => setGroups(groups.filter((g) => g.key !== a.key))}>Убрать</Button>}
            </div>)}
            <Button type="button" variant="outline" size="sm" disabled={groups.length >= 50} onClick={() => setGroups([...groups, { key: nextKey.current++, group: "", subgroup: "", course: 1 }])}>Добавить группу</Button>
        </fieldset>
        <fieldset disabled={busy} className="grid min-w-0 gap-3 sm:grid-cols-3">
            <Field label="План, ак. ч."><Input type="number" required min={1} max={maxHours} value={plan} onChange={(e) => setPlan(e.target.value)} /></Field>
            <Field label="За пару, ак. ч."><Input type="number" required min={1} max={maxHours} value={perClass} onChange={(e) => setPerClass(e.target.value)} /></Field>
            <Field label="Длительность, мин"><Input type="number" required name="duration" min={1} max={1440} defaultValue={initial?.durationMinutes ?? 90} /></Field>
        </fieldset>
        {Number(plan) > 0 && Number(perClass) > 0 && <p aria-live="polite" className="text-sm">{classCount(Number(plan), Number(perClass))}</p>}
        {error && <p role="alert" className="text-destructive">{error}</p>}
        <div className="flex flex-wrap gap-2"><Button disabled={busy} type="submit">Сохранить</Button>
            <Button disabled={busy} type="button" variant="outline" onClick={onBack}>К реестру</Button></div>
    </form>;
}
