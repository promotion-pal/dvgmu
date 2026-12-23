import { useState, type FormEvent } from "react";
import { Code, ConnectError } from "@connectrpc/connect";
import type { Site } from "@fesmu/contract/facilities/service/room.service_pb";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { roomClient } from "./facilities.api";
import { siteLabels } from "./site-labels";
import { Field, selectClass } from "./fields.ui";

export function SitesForm({ sites, onClose, onSaved, onConflict }: { sites: Site[]; onClose: () => void; onSaved: () => void; onConflict: () => void }) {
    const [selected, setSelected] = useState("");
    const [clinicalOverride, setClinicalOverride] = useState<boolean>();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const labels = siteLabels(sites);
    const site = sites.find(item => item.id === selected);
    const clinical = clinicalOverride ?? site?.clinical ?? false;

    async function update(save: () => Promise<unknown>) {
        setBusy(true);
        setError("");
        try {
            await save();
            onSaved();
        } catch (cause) {
            const failure = ConnectError.from(cause);
            setError(failure.rawMessage);
            if (failure.code === Code.Aborted) onConflict();
        } finally {
            setBusy(false);
        }
    }

    function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const text = (key: string) => String(data.get(key) ?? "").trim();
        const floors = text("floors");
        const numbers = floors ? floors.split(/[\s,]+/).map(value => /^-?\d+$/.test(value) ? Number(value) : NaN) : [];
        if (numbers.some(value => !Number.isInteger(value) || value < -2147483648 || value > 2147483647)) {
            setError("Укажите номера этажей целыми числами через запятую.");
            return;
        }
        void update(() => roomClient.siteSave({ site: {
            id: site?.id ?? text("id"), name: text("name"), address: text("address"),
            meetingPoint: text("meetingPoint"), clinical, revision: site?.revision ?? 0n,
            floors: clinical ? undefined : { numbers },
        } }));
    }

    return <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto" aria-describedby={undefined}>
            <DialogHeader><DialogTitle>Корпуса и клинические базы</DialogTitle></DialogHeader>
            <form className="grid gap-4" onSubmit={submit}>
                <Field title="Корпус или база"><select className={`${selectClass} w-full min-w-0`} value={selected} disabled={busy} onChange={event => {
                    setSelected(event.target.value);
                    setClinicalOverride(undefined);
                    setError("");
                }}>
                    <option value="">Добавить корпус или базу</option>
                    {sites.map(item => <option key={item.id} value={item.id}>{labels.get(item.id)}</option>)}
                </select></Field>
                <fieldset key={site ? `${site.id}:${site.revision}` : ""} disabled={busy} className="grid min-w-0 gap-4">
                    {!site && <Field title="Код корпуса"><Input name="id" required maxLength={128} /></Field>}
                    <Field title="Название"><Input name="name" defaultValue={site?.name} required /></Field>
                    <Field title="Адрес"><Input name="address" defaultValue={site?.address} required /></Field>
                    <Field title="Точка сбора"><Input name="meetingPoint" defaultValue={site?.meetingPoint} /></Field>
                    <label aria-disabled={busy} className="portal-action-row flex min-h-11 items-center gap-2 rounded-xl px-2 text-sm font-medium">
                        <input className="size-4 shrink-0 accent-primary" type="checkbox" checked={clinical} onChange={event => setClinicalOverride(event.target.checked)} />Клиническая база
                    </label>
                    {!clinical && <Field title="Этажи корпуса"><Input name="floors" defaultValue={site?.floors?.numbers.join(", ")} placeholder="-1, 0, 1, 2" /></Field>}
                    <div className="flex flex-wrap gap-2">
                        <Button type="submit">Сохранить</Button>
                        {site && <Button type="button" variant="outline" onClick={() => void update(() => roomClient.siteArchive({
                            id: site.id, expectedRevision: site.revision, archived: !site.archived,
                        }))}>{site.archived ? "Восстановить" : "В архив"}</Button>}
                    </div>
                </fieldset>
            </form>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </DialogContent>
    </Dialog>;
}
