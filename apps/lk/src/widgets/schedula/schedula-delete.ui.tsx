import { useRef, useState, type RefObject } from "react";
import { Trash2Icon } from "lucide-react";
import { ConnectError } from "@connectrpc/connect";
import { Button } from "@/widgets/schedula/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/widgets/schedula/shared/ui/dialog";

interface Props {
    label: string;
    compact?: boolean;
    description: string;
    onDelete: () => Promise<unknown>;
    onDeleted: () => void;
    focusAfterDelete: RefObject<HTMLElement | null>;
}

export function SchedulaDeleteButton({ label, compact, description, onDelete, onDeleted, focusAfterDelete }: Props) {
    const [open, setOpen] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const deleted = useRef(false);

    const remove = async () => {
        if (busy) return;
        setBusy(true);
        setError("");
        try {
            await onDelete();
        } catch (cause) {
            setError(ConnectError.from(cause).rawMessage);
            return;
        } finally {
            setBusy(false);
        }
        deleted.current = true;
        setOpen(false);
        onDeleted();
    };

    return <Dialog open={open} onOpenChange={next => {
        if (busy) return;
        setError("");
        deleted.current = false;
        setOpen(next);
    }}>
        <DialogTrigger asChild><Button size={compact ? "icon-sm" : "sm"} variant={compact ? "ghost" : "outline"}
            title={compact ? label : undefined} aria-label={label}>{compact ? <Trash2Icon /> : label}</Button></DialogTrigger>
        <DialogContent data-schedula showCloseButton={false} onCloseAutoFocus={event => {
            if (deleted.current && focusAfterDelete.current) {
                event.preventDefault();
                focusAfterDelete.current.focus();
            }
        }}>
            <DialogHeader>
                <DialogTitle>{label}?</DialogTitle>
                <DialogDescription asChild>
                    <div className="space-y-2 wrap-anywhere">
                        <p>{description}</p>
                        <p>Связанные занятия будут сняты с расписания. Опубликованные занятия получат отметку об отмене.</p>
                        <p>Совместные занятия, включая циклы, будут сняты у всех участвующих групп. Часы вернутся в оставшиеся позиции нагрузки.</p>
                    </div>
                </DialogDescription>
            </DialogHeader>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <DialogFooter>
                <Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>Отмена</Button>
                <Button variant="destructive" disabled={busy} onClick={() => void remove()}>{busy ? "Удаляем…" : "Подтвердить удаление"}</Button>
            </DialogFooter>
        </DialogContent>
    </Dialog>;
}
