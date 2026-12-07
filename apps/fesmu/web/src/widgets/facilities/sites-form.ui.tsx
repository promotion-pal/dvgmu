import { useState, type FormEvent } from "react";
import { Code, ConnectError } from "@connectrpc/connect";
import type { Site } from "@fesmu/contract/facilities/service/room.service_pb";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { roomClient } from "./facilities.api";
import { Field, selectClass } from "./fields.ui";

export function SitesForm({ sites, onClose, onSaved, onConflict }: { sites: Site[]; onClose: () => void; onSaved: () => void; onConflict: () => void }) {
    const [selected, setSelected] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const site = sites.find(item => item.id === selected);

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
        void update(() => roomClient.siteSave({ site: {
            id: site?.id ?? text("id"), name: text("name"), address: text("address"),
            meetingPoint: text("meetingPoint"), clinical: data.has("clinical"), revision: site?.revision ?? 0n,
        } }));
    }

    return <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto" aria-describedby={undefined}>
            <DialogHeader><DialogTitle>Корпуса и клинические базы</DialogTitle></DialogHeader>
            <form className="grid gap-4" onSubmit={submit}>
                <Field title="Корпус или база"><select className={`${selectClass} w-full min-w-0`} value={selected} disabled={busy} onChange={event => {
                    setSelected(event.target.value);
                    setError("");
                }}>
                    <option value="">Добавить корпус или базу</option>
                    {sites.map(item => <option key={item.id} value={item.id}>{item.name}{item.archived && " (архив)"}</option>)}
                </select></Field>
                <fieldset key={site ? `${site.id}:${site.revision}` : ""} disabled={busy} className="grid min-w-0 gap-4">
                    {!site && <Field title="Код корпуса"><Input name="id" required maxLength={128} /></Field>}
                    <Field title="Название"><Input name="name" defaultValue={site?.name} required /></Field>
                    <Field title="Адрес"><Input name="address" defaultValue={site?.address} required /></Field>
                    <Field title="Точка сбора"><Input name="meetingPoint" defaultValue={site?.meetingPoint} /></Field>
                    <label className="flex items-center gap-2"><input name="clinical" type="checkbox" defaultChecked={site?.clinical} />Клиническая база</label>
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
