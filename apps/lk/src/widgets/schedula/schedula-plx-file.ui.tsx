import { useState, type ChangeEvent, type FormEvent } from "react";
import { EventType } from "@fesmu/contract/schedula/enum/schedule.enum_pb";
import type { Term } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import { Button } from "@/widgets/schedula/shared/ui/button";
import { Input } from "@/widgets/schedula/shared/ui/input";
import { RadioGroup, RadioGroupItem } from "./schedula-radio-group.ui";
import { dateLabel } from "./schedula.utils";
import { availablePlxSemesters, plxSemesterHours } from "./schedula-plx-plan.utils";
import { readPlxFile, type PlxHours, type PlxPlan, type PlxSemester } from "./schedula-plx.utils";

export type PlxDraft = {
    fileName: string;
    plan: PlxPlan;
    semester: PlxSemester;
    hours: PlxHours[];
};

export function PlxFileForm({ term, facultyName, cycleFromCourse, onSelect, onClose }: {
    term: Term; facultyName: string; cycleFromCourse: number; onSelect: (drafts: PlxDraft[]) => void; onClose: () => void;
}) {
    const [file, setFile] = useState<{ name: string; plan: PlxPlan }>();
    const [semesterId, setSemesterId] = useState(0);
    const [options, setOptions] = useState<Record<string, string>>({});
    const [error, setError] = useState("");
    const [busy, setBusy] = useState(false);
    const available = file ? availablePlxSemesters(file.plan, term) : [];
    const both = available.length === 2 && !!term.academicYear;
    const selected = available.filter(item => semesterId === item.semester || (both && semesterId === 0));
    const drafts = file ? selected.map(semester => ({
        fileName: file.name, plan: file.plan, semester, hours: plxSemesterHours(semester, options),
    })) : [];
    const ready = drafts.length > 0 && drafts.every(draft => draft.hours.length > 0);
    async function read(event: ChangeEvent<HTMLInputElement>) {
        const selected = event.target.files?.[0];
        setFile(undefined);
        setSemesterId(0);
        setOptions({});
        setError("");
        if (!selected) return;
        setBusy(true);
        try {
            const plan = await readPlxFile(selected, cycleFromCourse);
            setFile({ name: selected.name, plan });
            const valid = availablePlxSemesters(plan, term);
            if (!valid.length) setError(term.academicYear ? "Проверьте учебный год и границы семестров в PLX." :
                "Даты PLX не пересекаются с выбранным семестром Schedula. Проверьте период.");
            if (term.academicYear && valid.length === 1) setSemesterId(valid[0].semester);
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : "Не удалось прочитать файл PLX.");
        } finally {
            setBusy(false);
        }
    }

    function select(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (ready) onSelect(drafts);
    }

    return <form onSubmit={select} className="space-y-4">
        <h3 className="font-semibold">Импорт учебного плана</h3>
        <p className="text-sm text-muted-foreground">{facultyName} · {term.name}. С {cycleFromCourse}-го курса практические занятия блока Б1
            будут предложены как циклы. Вид занятия можно изменить перед сохранением.</p>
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
                <legend className="text-sm font-medium">Период импорта</legend>
                <RadioGroup aria-label="Период импорта" name="semester" value={String(semesterId)}
                    onValueChange={value => setSemesterId(Number(value))}>
                    {both && <label className="flex items-start gap-2 text-sm">
                        <RadioGroupItem value="0" className="mt-0.5" />Весь учебный год · оба семестра
                    </label>}
                    {file.plan.semesters.map(item => <label key={item.semester} className="flex items-start gap-2 text-sm">
                        <RadioGroupItem value={String(item.semester)} className="mt-0.5" disabled={!available.includes(item)} />
                        {item.semester}-й семестр · {dateLabel(item.dateFrom)} — {item.dateTo ? dateLabel(item.dateTo) : `${dateLabel(item.lastCalendarDate)} (по последней дате КУГ)`}
                    </label>)}
                </RadioGroup>
            </fieldset>
            {drafts.map(({ semester, hours }) => <section key={semester.semester} className="space-y-2 rounded-lg border p-3 text-sm">
                <h4 className="font-medium">{semester.semester}-й семестр</h4>
                {!term.academicYear && (semester.dateFrom < term.dateFrom || (semester.dateTo ?? semester.lastCalendarDate) > term.dateTo) &&
                    <p role="alert" className="text-destructive">Даты PLX выходят за границы выбранного периода. При импорте будут перенесены все часы семестра. Проверьте даты и нагрузку.</p>}
                {semester.optional.map(subject => {
                    const key = `${semester.semester}:${subject.code}`;
                    return <label key={key} className="grid gap-1">
                        {subject.name} · вариант нагрузки
                        <select className="h-9 min-w-0 rounded-md border bg-background px-2" value={options[key] ?? ""}
                            onChange={event => {
                                const value = event.target.value;
                                setOptions(previous => ({ ...previous, [key]: value }));
                            }}>
                            <option value="">Не загружать</option>
                            {subject.variants.map(item => <option value={item.code} key={item.code}>{item.name}</option>)}
                        </select>
                    </label>;
                })}
                {hours.length ? <p>К переносу {hours.length} строк на {hours.reduce((sum, item) => sum + item.plannedHours, 0)} ак. ч. на группу.</p> :
                    <p>Нет нагрузки для переноса. Уточните выбор элективов или период импорта.</p>}
                {hours.some(row => row.type === EventType.CYCLE) &&
                    <p>Строк с предложенным видом «Цикл» — {hours.filter(row => row.type === EventType.CYCLE).length}.</p>}
                {!!semester.assessments.length && <details>
                    <summary>Формы контроля и часы на контроль из PLX</summary>
                    <ul className="mt-2 list-disc space-y-1 pl-5">
                        {semester.assessments.map((entry, index) => <li key={index}>{entry.subject} · {entry.kind}{entry.kind === "Часы на контроль" ? ` · ${entry.count} ак. ч.` : ""}</li>)}
                    </ul>
                </details>}
            </section>)}
        </div>}
        <div className="flex flex-wrap gap-2">
            <Button disabled={busy || !ready}>Выбрать группы и дисциплины</Button>
            <Button type="button" variant="outline" onClick={onClose}>Отмена</Button>
        </div>
    </form>;
}
