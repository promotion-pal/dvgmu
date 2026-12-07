import { useEffect, useState, type FormEvent } from "react";
import { ConnectError } from "@connectrpc/connect";
import type { Site } from "@fesmu/contract/facilities/service/room.service_pb";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { fetchSites, roomClient } from "./facilities.api";
import { Field, selectClass } from "./fields.ui";

export function SitesForm({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
    const [sites, setSites] = useState<Site[]>();
    const [selected, setSelected] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const site = sites?.find(item => item.id === selected);

    useEffect(() => {
        const controller = new AbortController();
        fetchSites(controller.signal).then(result => {
            if (!controller.signal.aborted) setSites(result);
        }, cause => {
            if (!controller.signal.aborted) setError(ConnectError.from(cause).rawMessage);
        });
        return () => controller.abort();
    }, []);

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const text = (key: string) => String(data.get(key) ?? "").trim();
        setBusy(true);
        setError("");
        try {
            await roomClient.siteSave({ site: {
                id: site?.id ?? text("id"), name: text("name"), address: text("address"),
                meetingPoint: text("meetingPoint"), clinical: data.has("clinical"), revision: site?.revision ?? 0n,
            } });
            onSaved();
        } catch (cause) {
            setError(ConnectError.from(cause).rawMessage);
        } finally {
            setBusy(false);
        }
    }

    return <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto" aria-describedby={undefined}>
            <DialogHeader><DialogTitle>Корпуса и клинические базы</DialogTitle></DialogHeader>
            {sites && <form className="grid gap-4" onSubmit={submit}>
                <Field title="Корпус или база"><select className={`${selectClass} w-full min-w-0`} value={selected} disabled={busy} onChange={event => {
                    setSelected(event.target.value);
                    setError("");
                }}>
                    <option value="">Добавить корпус или базу</option>
                    {sites.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                </select></Field>
                <fieldset key={selected} disabled={busy} className="grid min-w-0 gap-4">
                    {!site && <Field title="Код корпуса"><Input name="id" required maxLength={128} /></Field>}
                    <Field title="Название"><Input name="name" defaultValue={site?.name} required /></Field>
                    <Field title="Адрес"><Input name="address" defaultValue={site?.address} required /></Field>
                    <Field title="Точка сбора"><Input name="meetingPoint" defaultValue={site?.meetingPoint} /></Field>
                    <label className="flex items-center gap-2"><input name="clinical" type="checkbox" defaultChecked={site?.clinical} />Клиническая база</label>
                    <Button type="submit">Сохранить</Button>
                </fieldset>
            </form>}
            {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : !sites && <p>Загружаем корпуса и базы…</p>}
        </DialogContent>
    </Dialog>;
}
