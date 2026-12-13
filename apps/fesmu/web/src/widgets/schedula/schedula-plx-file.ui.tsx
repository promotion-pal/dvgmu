import { useState, type ChangeEvent, type FormEvent } from "react";
import type { Term } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { RadioGroup, RadioGroupItem } from "./schedula-radio-group.ui";
import { dateLabel } from "./schedula.utils";
import { readPlxFile, type PlxHours, type PlxPlan, type PlxSemester } from "./schedula-plx.utils";

export type PlxDraft = {
    fileName: string;
    plan: PlxPlan;
    semester: PlxSemester;
    hours: PlxHours[];
};

function termOverlaps(semester: PlxSemester, term: Term) {
    return semester.dateFrom <= term.dateTo && term.dateFrom <= (semester.dateTo ?? semester.lastCalendarDate);
}

export function PlxFileForm({ term, facultyName, onSelect, onClose }: {
    term: Term; facultyName: string; onSelect: (draft: PlxDraft) => void; onClose: () => void;
}) {
    const [file, setFile] = useState<{ name: string; plan: PlxPlan }>();
    const [semesterId, setSemesterId] = useState(0);
    const [options, setOptions] = useState<Record<string, string>>({});
    const [error, setError] = useState("");
    const [busy, setBusy] = useState(false);
    const semester = file?.plan.semesters.find(item => item.semester === semesterId);
    const selectedHours = semester ? [...semester.required, ...semester.optional.flatMap(subject =>
        subject.variants.find(variant => variant.code === options[subject.code])?.hours ?? [])] : [];
    async function read(event: ChangeEvent<HTMLInputElement>) {
        const selected = event.target.files?.[0];
        setFile(undefined);
        setSemesterId(0);
        setOptions({});
        setError("");
        if (!selected) return;
        setBusy(true);
        try {
            const plan = await readPlxFile(selected);
            setFile({ name: selected.name, plan });
            if (!plan.semesters.some(item => termOverlaps(item, term))) setError("Даты PLX не пересекаются с выбранным семестром Schedula. Проверьте период.");
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : "Не удалось прочитать файл PLX.");
        } finally {
            setBusy(false);
        }
    }

    function select(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (file && semester && termOverlaps(semester, term) && selectedHours.length) {
            onSelect({ fileName: file.name, plan: file.plan, semester, hours: selectedHours });
        }
    }

    return <form onSubmit={select} className="space-y-4">
        <h3 className="font-semibold">Импорт учебного плана</h3>
        <label className="grid gap-1 text-sm">
            Файл учебного плана <Input type="file" accept=".plx" onChange={read} disabled={busy} />
        </label>
        {busy && <p role="status">Читаем учебный план…</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {file && <div className="space-y-3">
            <p className="text-sm">{file.plan.programCode} {file.plan.program} · {file.plan.course}-й курс · набор {file.plan.cohort} · {file.plan.academicYear}</p>
            <p className="text-sm">Факультет в PLX: {file.plan.faculty}. Факультет в Schedula: {facultyName}.</p>
            {file.plan.groupCount !== undefined && <p className="text-sm">Групп по плану: {file.plan.groupCount}. Состав групп потребуется подтвердить.</p>}
            <fieldset className="space-y-1">
                <legend className="text-sm font-medium">Семестр файла</legend>
                <RadioGroup aria-label="Семестр файла" name="semester" value={String(semesterId)}
                    onValueChange={value => { setSemesterId(Number(value)); setOptions({}); }}>
                    {file.plan.semesters.map(item => <label key={item.semester} className="flex items-start gap-2 text-sm">
                        <RadioGroupItem value={String(item.semester)} className="mt-0.5" disabled={!termOverlaps(item, term)} />
                        {item.semester}-й семестр · {dateLabel(item.dateFrom)} — {item.dateTo ? dateLabel(item.dateTo) : "дата окончания не задана"}
                    </label>)}
                </RadioGroup>
            </fieldset>
            {semester?.optional.map(subject => <label key={subject.code} className="grid gap-1 text-sm">
                {subject.name} · вариант нагрузки
                <select className="h-9 rounded-md border bg-background px-2" value={options[subject.code] ?? ""}
                    onChange={event => setOptions(previous => ({ ...previous, [subject.code]: event.target.value }))}>
                    <option value="">Не загружать</option>
                    {subject.variants.map(item => <option value={item.code} key={item.code}>{item.name}</option>)}
                </select>
            </label>)}
            {semester && <p className="text-sm">К переносу {selectedHours.length} строк на {selectedHours.reduce((sum, item) => sum + item.plannedHours, 0)} ак. ч. на группу.</p>}
            {!!semester?.assessments.length && <details className="text-sm">
                <summary>Формы контроля и часы на контроль из PLX</summary>
                <ul className="mt-2 list-disc space-y-1 pl-5">
                    {semester.assessments.map((entry, index) => <li key={index}>{entry.subject} · {entry.kind}{entry.kind === "Часы на контроль" ? ` · ${entry.count} ак. ч.` : ""}</li>)}
                </ul>
            </details>}
        </div>}
        <div className="flex flex-wrap gap-2">
            <Button disabled={busy || !selectedHours.length}>Выбрать группы и дисциплины</Button>
            <Button type="button" variant="outline" onClick={onClose}>Отмена</Button>
        </div>
    </form>;
}
