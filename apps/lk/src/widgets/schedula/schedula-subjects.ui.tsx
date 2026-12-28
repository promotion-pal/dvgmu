import { useEffect, useRef, useState, type FormEvent } from "react";
import { ConnectError } from "@connectrpc/connect";
import type { Subject } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import { PlusIcon, UploadIcon } from "lucide-react";
import { toast } from "sonner";
import { useCan } from "@/widgets/schedula/schedula-access";
import { CommonFilterSelect } from "@/widgets/schedula/shared/components/filter";
import { CommonControlState } from "@/widgets/schedula/shared/components/state";
import { TEACHING_DEPARTMENT_OPTIONS, teachingDepartmentChoices } from "@/widgets/schedula/shared/config/departments";
import { PermissionSection } from "./schedula-access";
import { Button } from "@/widgets/schedula/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/widgets/schedula/shared/ui/dialog";
import { Input } from "@/widgets/schedula/shared/ui/input";
import { schedulaClient } from "./schedula.api";
import { departments } from "./schedula-planner.utils";
import { SchedulaSelect } from "./schedula-select.ui";
import { SchedulaSubjectImport } from "./schedula-subject-import.ui";
import { subjectDisplayName, subjectImportName } from "./schedula-subject-import.utils";

const departmentNames = new Map<number, string>(departments.map(({ value, label }) => [value, label]));

export function SchedulaSubjects({ subjects, onSaved }: { subjects: Subject[]; onSaved: () => void }) {
    const canEdit = useCan(PermissionSection.SCHEDULE_CATALOG);
    const [department, setDepartment] = useState<string>();
    const [search, setSearch] = useState("");
    const [editor, setEditor] = useState<Subject | "new">();
    const [importing, setImporting] = useState(false);
    const [deleting, setDeleting] = useState<Subject>();
    const [deleteError, setDeleteError] = useState("");
    const [busy, setBusy] = useState(false);
    const searchRef = useRef<HTMLInputElement>(null);
    const deleteTrigger = useRef<HTMLButtonElement>(null);
    const query = subjectImportName(search);
    const visible = subjects.filter((subject) => (department === undefined || subject.departmentId === Number(department)) &&
        (!query || subjectImportName(subject.name).includes(query)))
        .sort((a, b) => a.name.localeCompare(b.name, "ru") || a.id.localeCompare(b.id));

    const remove = async () => {
        if (!canEdit || !deleting || busy) return;
        setBusy(true);
        setDeleteError("");
        try {
            await schedulaClient.subjectDelete({
                subjectId: deleting.id, expectedName: deleting.name, expectedDepartmentId: deleting.departmentId,
            });
            toast.success("Дисциплина удалена");
            deleteTrigger.current = null;
            setDeleting(undefined);
            onSaved();
        } catch (cause) {
            setDeleteError(ConnectError.from(cause).rawMessage);
        } finally {
            setBusy(false);
        }
    };

    if (editor && canEdit) return <SubjectForm key={editor === "new" ? "new" : `edit-${editor.id}`} subject={editor === "new" ? undefined : editor}
        defaultDepartment={TEACHING_DEPARTMENT_OPTIONS.find(d => d.value === Number(department))?.value} busy={busy} setBusy={setBusy}
        onClose={() => setEditor(undefined)} onSaved={() => { setEditor(undefined); onSaved(); }} />;
    if (importing && canEdit) return <SchedulaSubjectImport subjects={subjects} onSaved={onSaved} onClose={() => setImporting(false)} />;

    return <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="portal-filters grid w-full min-w-0 gap-3 @xl/page:w-auto @xl/page:grid-cols-[repeat(2,minmax(0,18rem))] @xl/page:items-end">
                <label className="grid gap-1 text-xs font-medium text-muted-foreground">Поиск дисциплин
                    <Input ref={searchRef} type="search" placeholder="Название дисциплины" value={search} onChange={(event) => setSearch(event.target.value)} />
                </label>
                <CommonFilterSelect label="Кафедра" searchable value={department} onChange={setDepartment} allLabel="Все кафедры"
                    options={[{ value: "0", label: "Без кафедры" }, ...departments.map(({ value, label }) => ({ value: String(value), label }))]} />
            </div>
            {canEdit && <div className="flex flex-wrap gap-2">
                <Button variant="outline" disabled={busy} onClick={() => setImporting(true)}><UploadIcon />Загрузить карту дисциплин</Button>
                <Button disabled={busy} onClick={() => setEditor("new")}><PlusIcon />Добавить дисциплину</Button>
            </div>}
        </div>
        <CommonControlState isLoading={false} isError={false} isEmpty={!visible.length}
            empty={<p className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground">
                {subjects.length ? "По выбранным условиям дисциплин нет." : "Дисциплин пока нет."}
            </p>}>
            <ul className="divide-y rounded-xl border bg-card">
                {visible.map((subject) => <li key={subject.id} className="grid gap-2 px-3 py-2 text-sm sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                    <div className="grid min-w-0 gap-1">
                        <h2 className="font-semibold wrap-anywhere">{subject.name}</h2>
                        <p className="text-xs text-muted-foreground wrap-anywhere">
                            {subject.departmentId ? departmentNames.get(subject.departmentId) ?? subject.departmentId : "Без кафедры"}
                        </p>
                    </div>
                    {canEdit && <div className="grid grid-cols-2 gap-2">
                        <Button size="sm" variant="outline" disabled={busy}
                            aria-label={`Изменить дисциплину «${subject.name}»`} onClick={() => setEditor(subject)}>Изменить</Button>
                        <Button size="sm" variant="outline" disabled={busy} aria-label={`Удалить дисциплину «${subject.name}»`}
                            onClick={event => {
                                deleteTrigger.current = event.currentTarget;
                                setDeleteError("");
                                setDeleting(subject);
                            }}>Удалить</Button>
                    </div>}
                </li>)}
            </ul>
        </CommonControlState>
        <Dialog open={canEdit && !!deleting} onOpenChange={open => { if (!open && !busy) setDeleting(undefined); }}>
            <DialogContent data-schedula showCloseButton={false} onCloseAutoFocus={event => {
                event.preventDefault();
                (deleteTrigger.current?.isConnected ? deleteTrigger.current : searchRef.current)?.focus();
            }}>
                <DialogHeader>
                    <DialogTitle>Удалить дисциплину?</DialogTitle>
                    <DialogDescription className="wrap-anywhere">«{deleting?.name}» будет удалена из справочника.</DialogDescription>
                </DialogHeader>
                {deleteError && <p role="alert" className="text-sm text-destructive">{deleteError}</p>}
                <DialogFooter>
                    <Button variant="outline" disabled={busy} onClick={() => setDeleting(undefined)}>Отмена</Button>
                    <Button variant="destructive" disabled={busy} onClick={() => void remove()}>{busy ? "Удаляем…" : "Подтвердить удаление"}</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    </section>;
}

function SubjectForm({ subject, defaultDepartment, busy, setBusy, onClose, onSaved }: {
    subject?: Subject; defaultDepartment?: number; busy: boolean;
    setBusy: (busy: boolean) => void; onClose: () => void; onSaved: () => void;
}) {
    const [error, setError] = useState("");
    const [department, setDepartment] = useState(subject ? subject.departmentId || undefined : defaultDepartment);
    const nameRef = useRef<HTMLInputElement>(null);
    useEffect(() => { nameRef.current?.focus(); }, []);
    const submit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (busy) return;
        const data = new FormData(event.currentTarget);
        const name = subjectDisplayName(String(data.get("name") ?? ""));
        const departmentId = Number(data.get("department"));
        setBusy(true);
        setError("");
        try {
            const response = await schedulaClient.catalogSave({
                catalog: { subjects: [subject ? {
                    id: subject.id, name, departmentId, expectedName: subject.name, expectedDepartmentId: subject.departmentId,
                } : { name, departmentId }] },
                subjectsCreateOnly: !subject,
            });
            if (!subject && response.subjectsUnchanged) {
                setError("Дисциплина с таким названием уже есть в справочнике.");
                return;
            }
            toast.success("Дисциплина сохранена");
            onSaved();
        } catch (cause) {
            setError(ConnectError.from(cause).rawMessage);
        } finally {
            setBusy(false);
        }
    };
    return <form onSubmit={submit} aria-labelledby="schedula-subject-title" className="max-w-4xl space-y-4">
        <h2 id="schedula-subject-title" className="text-lg font-semibold">{subject ? "Изменить дисциплину" : "Новая дисциплина"}</h2>
        <fieldset disabled={busy} className="grid min-w-0 gap-4 rounded-xl border bg-card p-4 sm:grid-cols-2">
            <label className="grid min-w-0 gap-1 text-sm font-medium">Название<Input ref={nameRef} name="name" defaultValue={subject?.name} required /></label>
            <SchedulaSelect label="Кафедра" name="department" options={teachingDepartmentChoices(subject?.departmentId)} value={department} onChange={setDepartment}
                required disabled={busy} placeholder="Выберите кафедру" />
            {subject && !!department && department !== subject.departmentId && <p role="status" className="text-sm text-muted-foreground sm:col-span-2">
                Все занятия дисциплины, включая прошедшие опубликованные пары, вернутся в черновики новой кафедры. Преподавателей и аудитории потребуется назначить заново.
            </p>}
        </fieldset>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy}>{busy ? "Сохраняем…" : "Сохранить"}</Button>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>Отмена</Button>
        </div>
    </form>;
}
