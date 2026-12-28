import { useState } from "react";
import { ConnectError } from "@connectrpc/connect";
import { toast } from "sonner";
import type { PlxDepartmentMapping } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { Button } from "@/widgets/schedula/shared/ui/button";
import { Checkbox } from "@/widgets/schedula/shared/ui/checkbox";
import { TEACHING_DEPARTMENT_OPTIONS, teachingDepartmentChoices } from "@/widgets/schedula/shared/config/departments";
import { departments } from "./schedula-planner.utils";
import { plxDepartmentSource, type plxDepartmentGroups } from "./schedula-plx-plan.utils";
import { SchedulaSelect } from "./schedula-select.ui";
import { schedulaClient } from "./schedula.api";

type Group = ReturnType<typeof plxDepartmentGroups>[number];

function sourceLabel(source: ReturnType<typeof plxDepartmentSource>) {
    return ["PLX", [source.number, source.abbreviation].filter(Boolean).join("–"), source.name].filter(Boolean).join(" · ");
}

export function PlxDepartmentChoice({ group, busy, setBusy, onApply }: {
    group: Group; busy: boolean; setBusy: (busy: boolean) => void; onApply: (departmentId: number, pinned: boolean) => void;
}) {
    const [remember, setRemember] = useState(false);
    const [manual, setManual] = useState(!group.choices.length);
    const [selected, setSelected] = useState<number>();
    const [error, setError] = useState("");
    const source = plxDepartmentSource(group.source);
    const choose = async (departmentId: number) => {
        if (remember) {
            setBusy(true);
            setError("");
            try {
                await schedulaClient.plxDepartmentSave({ mapping: { ...source, departmentId } });
                toast.success("Кафедра закреплена для следующих импортов PLX");
            } catch (cause) {
                setError(ConnectError.from(cause).rawMessage);
                return;
            } finally {
                setBusy(false);
            }
        }
        onApply(departmentId, remember);
    };
    return <div className="grid min-w-0 gap-3 border-t pt-3 lg:grid-cols-2 lg:items-center">
        <div className="space-y-2">
            <p className="wrap-anywhere">{sourceLabel(source)} · строк: {group.lines.size}</p>
            <label className="flex items-start gap-2">
                <Checkbox className="mt-0.5" checked={remember} disabled={busy} onCheckedChange={v => setRemember(v === true)} />
                Запомнить для следующих импортов
            </label>
        </div>
        <div className="grid min-w-0 gap-2">
            {manual ? <>
                <SchedulaSelect label="Кафедра" placeholder="Выберите кафедру" options={TEACHING_DEPARTMENT_OPTIONS} disabled={busy}
                    value={selected} onChange={setSelected} />
                <Button type="button" size="sm" disabled={busy || !selected} onClick={() => selected && void choose(selected)}>
                    {remember ? "Применить и закрепить" : "Применить"}
                </Button>
            </> : group.choices.map(choice => <Button key={choice.value} type="button" size="sm" variant="outline"
                className="grid h-auto min-w-0 justify-items-start justify-start gap-0.5 py-2 text-left whitespace-normal"
                disabled={busy} onClick={() => void choose(choice.value)}>
                <span>{choice.label.replace(/ \(код MDM \d+\)$/, "")}</span>
                <span className="text-xs font-normal text-muted-foreground">
                    {group.choices.length > 1 && `Код MDM ${choice.value} · `}Дисциплин в каталоге: {choice.count}
                </span>
            </Button>)}
            {!!group.choices.length && <Button type="button" size="xs" variant="link" className="justify-self-start" disabled={busy}
                onClick={() => setManual(!manual)}>{manual ? "Вернуться к предложениям" : "Выбрать другую кафедру"}</Button>}
            {error && <p role="alert" className="text-destructive">{error}</p>}
        </div>
    </div>;
}

export function PlxDepartmentMappings({ mappings, onSaved }: { mappings: PlxDepartmentMapping[]; onSaved: () => void }) {
    const [editing, setEditing] = useState<{ mapping: PlxDepartmentMapping; departmentId: number; remove: boolean }>();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const save = async () => {
        if (!editing) return;
        setBusy(true);
        setError("");
        try {
            const { mapping, departmentId, remove } = editing;
            await schedulaClient.plxDepartmentSave({ mapping: { ...mapping, departmentId }, remove });
            toast.success(remove ? "Закрепление снято" : "Закрепление изменено");
            onSaved();
        } catch (cause) {
            setError(ConnectError.from(cause).rawMessage);
        } finally {
            setBusy(false);
        }
    };
    return <details className="space-y-3 rounded-lg border p-3 text-sm">
        <summary className="cursor-pointer font-medium">Закреплённые кафедры PLX · {mappings.length}</summary>
        <p className="text-muted-foreground">Изменения действуют для всех пользователей при следующих импортах. Сохранённые планы останутся прежними.</p>
        {mappings.map(mapping => <div key={mapping.revision} className="grid gap-2 border-t pt-2 sm:grid-cols-2 sm:items-center">
            <div className="wrap-anywhere">
                <p className="text-muted-foreground">{sourceLabel(mapping)}</p>
                <p>{departments.find(d => d.value === mapping.departmentId)?.label ?? "Кафедра недоступна"}</p>
            </div>
            {editing?.mapping === mapping ? <div className="grid gap-2">
                {editing.remove ? <p>Снять закрепление для всех пользователей?</p> :
                    <SchedulaSelect label="Новая кафедра" options={teachingDepartmentChoices(mapping.departmentId)} value={editing.departmentId} disabled={busy}
                        onChange={departmentId => setEditing({ ...editing, departmentId })} />}
                {error && <p role="alert" className="text-destructive">{error}</p>}
                <div className="flex flex-wrap gap-2">
                    <Button size="sm" disabled={busy || (!editing.remove && editing.departmentId === mapping.departmentId)}
                        variant={editing.remove ? "destructive" : "default"} onClick={save}>{editing.remove ? "Подтвердить снятие" : "Сохранить"}</Button>
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => setEditing(undefined)}>Отмена</Button>
                </div>
            </div> : <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" disabled={busy} onClick={() => {
                    setError(""); setEditing({ mapping, departmentId: mapping.departmentId, remove: false });
                }}>Изменить</Button>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => {
                    setError(""); setEditing({ mapping, departmentId: mapping.departmentId, remove: true });
                }}>Снять закрепление</Button>
            </div>}
        </div>)}
    </details>;
}
