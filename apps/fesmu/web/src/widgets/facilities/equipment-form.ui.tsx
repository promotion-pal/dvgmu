import { useState, type FormEvent } from "react";
import { ConnectError } from "@connectrpc/connect";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { roomClient } from "./facilities.api";
import { Field } from "./fields.ui";

export function EquipmentForm({ names, loadError, onRetry, onClose, onSaved, onDeleted }: {
    names?: string[]; loadError: string; onRetry: () => void; onClose: () => void; onSaved: () => void; onDeleted: (name: string) => void;
}) {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [deleting, setDeleting] = useState<string>();

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const name = String(new FormData(event.currentTarget).get("name") ?? "").trim();
        setBusy(true);
        setError("");
        try {
            await roomClient.roomEquipmentSave({ name });
            onSaved();
        } catch (cause) {
            setError(ConnectError.from(cause).rawMessage);
        } finally {
            setBusy(false);
        }
    }

    async function remove(name: string) {
        setBusy(true);
        setError("");
        try {
            await roomClient.roomEquipmentDelete({ name });
            onDeleted(name);
            setDeleting(undefined);
        } catch (cause) {
            setError(ConnectError.from(cause).rawMessage);
        } finally {
            setBusy(false);
        }
    }

    return <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
        <DialogContent aria-describedby={undefined}>
            <DialogHeader><DialogTitle>Справочник оборудования</DialogTitle></DialogHeader>
            {names?.length ? <ul className="max-h-48 space-y-1 overflow-auto text-sm">{names.map(name =>
                <li key={name} aria-disabled={busy || deleting !== undefined} className="portal-action-row flex min-h-11 flex-wrap items-center justify-between gap-2 rounded-xl ps-2">
                    <span className="min-w-0 wrap-anywhere">{name}</span>
                    <Button type="button" variant="ghost" size="sm" className="text-destructive hover:text-destructive" aria-label={`Удалить «${name}»`} disabled={busy || deleting !== undefined}
                        onClick={() => { setError(""); setDeleting(name); }}>Удалить</Button>
                </li>)}</ul> : names && <p className="text-sm text-muted-foreground">В справочнике пока нет оборудования.</p>}
            {!names && (loadError ? <div className="flex flex-wrap items-center gap-2">
                <p role="alert" className="text-sm text-destructive">{loadError}</p>
                <Button type="button" variant="outline" size="sm" onClick={onRetry}>Повторить</Button>
            </div> : <p role="status" className="text-sm text-muted-foreground">Загружаем справочник…</p>)}
            {deleting ? <div className="grid gap-3">
                <p className="text-sm">Удалить «{deleting}» из справочника?</p>
                <div className="flex flex-wrap gap-2">
                    <Button type="button" variant="destructive" disabled={busy} onClick={() => void remove(deleting)}>Подтвердить удаление</Button>
                    <Button type="button" variant="outline" disabled={busy}
                        onClick={() => { setError(""); setDeleting(undefined); }}>Отмена</Button>
                </div>
            </div> : <form onSubmit={submit}>
                <fieldset disabled={busy} className="grid gap-3">
                    <Field title="Название оборудования"><Input name="name" required /></Field>
                    <Button type="submit">Добавить</Button>
                </fieldset>
            </form>}
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </DialogContent>
    </Dialog>;
}
