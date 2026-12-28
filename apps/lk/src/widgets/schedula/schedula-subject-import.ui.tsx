import { useMemo, useState, type FormEvent } from "react";
import { Code, ConnectError } from "@connectrpc/connect";
import type { Subject } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import { CatalogProjection } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { teachingDepartmentLabel, TEACHING_DEPARTMENT_OPTIONS } from "@/widgets/schedula/shared/config/departments";
import { Button } from "@/widgets/schedula/shared/ui/button";
import { Checkbox } from "@/widgets/schedula/shared/ui/checkbox";
import { Input } from "@/widgets/schedula/shared/ui/input";
import { schedulaClient } from "./schedula.api";
import { SchedulaSelect } from "./schedula-select.ui";
import {
    subjectImportCandidates, subjectImportName, suggestSourceDepartments,
    type SubjectImportCandidate, type SubjectImportSource,
} from "./schedula-subject-import.utils";

const statuses = [
    { value: "all", label: "Все" },
    { value: "new", label: "К добавлению" },
    { value: "review", label: "Требуют сверки" },
    { value: "exists", label: "Уже в каталоге" },
] as const;
type Filter = typeof statuses[number]["value"];

const departmentOptions = [{ value: 0, label: "Требуется сверка" }, ...TEACHING_DEPARTMENT_OPTIONS];
const requiresReview = (row: SubjectImportCandidate) => row.status === "unmapped" || row.status === "conflict";
const rowCount = 40;
const maxFileSize = 700 * 1024;

export function SchedulaSubjectImport({ subjects, onClose, onSaved }: {
    subjects: Subject[];
    onClose: () => void;
    onSaved: () => void;
}) {
    const [file, setFile] = useState<File>();
    const [previewRows, setPreviewRows] = useState<{
        sources: SubjectImportSource[];
        departments: ReturnType<typeof suggestSourceDepartments>;
    }>();
    const [sourceDepartments, setSourceDepartments] = useState<Map<string, number>>(new Map());
    const [overrides, setOverrides] = useState<Map<string, number>>(new Map());
    const [excluded, setExcluded] = useState<Set<string>>(new Set());
    const [completed, setCompleted] = useState<Set<string>>(new Set());
    const [catalog, setCatalog] = useState<Subject[]>();
    const [showDepartments, setShowDepartments] = useState(false);
    const [filter, setFilter] = useState<Filter>("all");
    const [search, setSearch] = useState("");
    const [visibleCount, setVisibleCount] = useState(rowCount);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [result, setResult] = useState("");

    const departmentRows = previewRows?.departments ?? [];
    const candidates = useMemo(() => !previewRows ? [] : subjectImportCandidates(previewRows.sources, catalog ?? subjects, sourceDepartments, overrides)
        .map(row => row.status === "new" && completed.has(row.key) ? { ...row, status: "exists" as const } : row),
    [previewRows, catalog, subjects, sourceDepartments, overrides, completed]);
    const pending = candidates.filter(row => row.status === "new");
    const selected = pending.filter(row => !excluded.has(row.key));
    const needsReview = candidates.filter(requiresReview).length;
    const departmentReview = departmentRows.filter(row => !sourceDepartments.get(row.key)).length;
    const query = subjectImportName(search);
    const visible = candidates.filter(row => (filter === "all" || (filter === "review" ? requiresReview(row) : row.status === filter)) &&
        (!query || row.key.includes(query) || row.sources.some(source => subjectImportName(`${source.plan} ${source.code} ${source.department} ${source.faculty} ${source.program}`).includes(query))));

    function chooseFile(next?: File) {
        setFile(next);
        setPreviewRows(undefined);
        setCatalog(undefined);
        setResult("");
        setError("");
    }

    async function preview(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (!file || busy) return;
        setError("");
        setResult("");
        setPreviewRows(undefined);
        if (!file.name.toLocaleLowerCase("ru").endsWith(".xlsx") || file.size === 0 || file.size > maxFileSize) {
            setError("Выберите непустую карту дисциплин в формате XLSX размером до 700 КБ.");
            return;
        }
        setBusy(true);
        try {
            const response = await schedulaClient.subjectImportPreview({ fileName: file.name, content: new Uint8Array(await file.arrayBuffer()) });
            if (!response.subjects.length) {
                setError("В карте дисциплин нет строк для загрузки.");
                return;
            }
            const departments = suggestSourceDepartments(response.subjects, TEACHING_DEPARTMENT_OPTIONS);
            const mapping = new Map(departments.flatMap(row => row.candidates.length === 1 ? [[row.key, row.candidates[0].value] as const] : []));
            setSourceDepartments(mapping);
            setOverrides(new Map());
            setExcluded(new Set());
            setCompleted(new Set());
            setPreviewRows({ sources: response.subjects, departments });
            setShowDepartments(false);
            setFilter("all");
            setSearch("");
            setVisibleCount(rowCount);
        } catch (cause) {
            setError(ConnectError.from(cause).rawMessage);
        } finally {
            setBusy(false);
        }
    }

    async function save() {
        if (busy || !selected.length) return;
        setBusy(true);
        setError("");
        setResult("");
        try {
            const proposed = selected.map(row => ({ name: row.name, departmentId: row.departmentId }));
            const response = await schedulaClient.catalogSave({ catalog: { subjects: proposed }, subjectsCreateOnly: true });
            setCompleted(previous => new Set([...previous, ...selected.map(row => row.key)]));
            setCatalog(undefined);
            setResult(`Добавлено · ${response.subjectsCreated}. Уже в каталоге · ${response.subjectsUnchanged}.`);
            onSaved();
        } catch (cause) {
            const failure = ConnectError.from(cause);
            setError(failure.rawMessage);
            if (failure.code === Code.Aborted || failure.code === Code.AlreadyExists || failure.code === Code.FailedPrecondition) {
                try {
                    const latest = await schedulaClient.catalogFetch({ projection: CatalogProjection.SUBJECTS, summaryOnly: true });
                    setCatalog(latest.catalog?.subjects);
                    setError(`${failure.rawMessage}. Предпросмотр обновлён по текущему справочнику.`);
                } catch {
                    setError(`${failure.rawMessage}. Откройте карту заново для сверки со справочником.`);
                }
            }
        } finally {
            setBusy(false);
        }
    }

    return <section aria-labelledby="subject-import-title" className="space-y-4">
        <h2 id="subject-import-title" className="text-lg font-semibold">Загрузка карты дисциплин</h2>
        <form onSubmit={preview} className="flex flex-wrap items-end gap-3">
            <label className="grid min-w-0 gap-1 text-sm font-medium">Карта дисциплин XLSX
                <Input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" required disabled={busy}
                    onChange={event => chooseFile(event.target.files?.[0])} />
            </label>
            <Button type="submit" variant="outline" disabled={busy || !file}>Предпросмотр</Button>
            <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>К справочнику</Button>
        </form>
        {busy && <p role="status" className="text-sm text-muted-foreground">Обрабатываем карту дисциплин…</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {result && <p role="status" className="text-sm">{result}</p>}
        {previewRows && <>
            <p className="text-sm">Строк в карте · {previewRows.sources.length}. Дисциплин · {candidates.length}. К добавлению · {selected.length}. Требуют сверки · {needsReview}.</p>
            <div className="space-y-3 rounded-lg border p-3">
                <Button type="button" variant="outline" aria-expanded={showDepartments} onClick={() => setShowDepartments(!showDepartments)} disabled={busy}>
                    Кафедры из файла{departmentReview ? ` · требуют сверки ${departmentReview}` : ""}
                </Button>
                {showDepartments && <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {departmentRows.map(row => <li key={row.key} className="min-w-0">
                        <SchedulaSelect label={row.label} value={sourceDepartments.get(row.key) ?? 0} options={departmentOptions} disabled={busy}
                            onChange={department => setSourceDepartments(previous => new Map(previous).set(row.key, department))} />
                        {row.candidates.length > 1 && <p className="text-xs text-muted-foreground">Возможные коды MDM · {row.candidates.map(item => item.value).join(", ")}</p>}
                    </li>)}
                </ul>}
            </div>
            <div className="flex flex-wrap items-end gap-3">
                <SchedulaSelect label="Статус" value={filter} options={Array.from(statuses)} disabled={busy}
                    onChange={value => { setFilter(value); setVisibleCount(rowCount); }} />
                <label className="grid min-w-0 gap-1 text-sm">Поиск в карте
                    <Input type="search" value={search} disabled={busy} onChange={event => { setSearch(event.target.value); setVisibleCount(rowCount); }} />
                </label>
            </div>
            <ul className="divide-y rounded-lg border">
                {visible.slice(0, visibleCount).map(row => <li key={row.key} className="space-y-2 p-3">
                    <SubjectCandidate row={row} busy={busy} included={!excluded.has(row.key)}
                        changeIncluded={include => setExcluded(previous => {
                            const next = new Set(previous);
                            if (include) next.delete(row.key);
                            else next.add(row.key);
                            return next;
                        })}
                        changeDepartment={department => setOverrides(previous => new Map(previous).set(row.key, department))} />
                </li>)}
                {!visible.length && <li className="p-3 text-sm text-muted-foreground">Дисциплин по этим условиям нет.</li>}
            </ul>
            {visible.length > visibleCount && <Button type="button" variant="outline" disabled={busy} onClick={() => setVisibleCount(value => value + rowCount)}>
                Показать ещё · {visible.length - visibleCount}
            </Button>}
            <div className="sticky bottom-0 z-10 flex flex-wrap items-center gap-3 border-t bg-background py-2">
                <Button type="button" onClick={save} disabled={busy || !selected.length}>Добавить выбранные · {selected.length}</Button>
                {pending.length > 0 && <Button type="button" variant="ghost" disabled={busy} onClick={() => setExcluded(previous => {
                    const next = new Set(previous);
                    for (const row of pending) {
                        if (selected.length) next.add(row.key);
                        else next.delete(row.key);
                    }
                    return next;
                })}>{selected.length ? "Снять выбор со всех" : "Выбрать все новые"}</Button>}
            </div>
        </>}
    </section>;
}

function SubjectCandidate({ row, busy, included, changeIncluded, changeDepartment }: {
    row: SubjectImportCandidate;
    busy: boolean;
    included: boolean;
    changeIncluded: (include: boolean) => void;
    changeDepartment: (department: number) => void;
}) {
    const selectableDepartment = !row.current.length && row.departmentChoices.length > 1 && row.status !== "unmapped";
    const status = row.status === "new" ? "К добавлению"
        : row.status === "exists" ? "Уже в каталоге"
        : row.status === "unmapped" ? "Сопоставьте кафедры из файла"
        : row.current.length ? "Проверьте существующую дисциплину" : "Выберите одну из кафедр";
    return <>
        <div className="flex gap-2">
            {row.status === "new" && <Checkbox checked={included} onCheckedChange={value => changeIncluded(value === true)}
                aria-label={`Добавить «${row.name}»`} disabled={busy} className="mt-0.5" />}
            <div className="min-w-0 grow">
                <h3 className="wrap-anywhere text-sm font-medium">{row.name}</h3>
                <p className="wrap-anywhere text-sm text-muted-foreground">{status}{row.departmentId && ` · ${teachingDepartmentLabel(row.departmentId)}`}</p>
                {row.current.map(current => <p key={current.id} className="wrap-anywhere text-xs text-muted-foreground">
                    {current.name} · {current.departmentId ? teachingDepartmentLabel(current.departmentId) : "Без кафедры"}
                </p>)}
            </div>
        </div>
        {selectableDepartment && <SchedulaSelect label="Кафедра дисциплины" disabled={busy} value={row.departmentId ?? 0}
            options={[departmentOptions[0], ...TEACHING_DEPARTMENT_OPTIONS.filter(department => row.departmentChoices.includes(department.value))]}
            onChange={changeDepartment} />}
        <details>
            <summary className="cursor-pointer text-xs text-muted-foreground">Строки в карте · {row.sources.length}</summary>
            <ul className="space-y-1 py-1 text-xs text-muted-foreground">
                {row.sources.map(source => <li key={source.source} className="wrap-anywhere">
                    {[source.source, source.plan, source.code && `Блок ${source.code}`, source.faculty, source.program, source.department].filter(Boolean).join(" · ")}
                </li>)}
            </ul>
        </details>
    </>;
}
