import { useState, type FormEvent } from "react";
import { Code, ConnectError } from "@connectrpc/connect";
import type { Event } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import type { EventCancelResponse } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { toast } from "sonner";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Textarea } from "@/shared/ui/textarea";
import { schedulaClient } from "./schedula.api";
import { dateLabel, eventRoomsLabel, eventTime, isDepartmentMakeup } from "./schedula.utils";

interface Props {
    event: Event;
    preview?: string;
    onCancelled: (result: EventCancelResponse) => void;
    onClose: () => void;
    onRefresh: () => void;
}

export function SchedulaCancel({ event, preview, onClose, onRefresh, onCancelled }: Props) {
    const [reason, setReason] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<ConnectError>();
    const stale = error?.code === Code.FailedPrecondition || error?.code === Code.NotFound;
    const details = event.details;
    const makeup = isDepartmentMakeup(event);

    const cancel = async (form: FormEvent<HTMLFormElement>) => {
        form.preventDefault();
        if (busy || stale || !reason.trim()) return;
        setBusy(true);
        setError(undefined);
        try {
            const result = await schedulaClient.eventCancel({ eventId: event.id, revision: event.revision, reason: reason.trim() });
            toast.success(makeup ? "Отработка отменена" : "Занятие отменено");
            onCancelled(result);
        } catch (cause) {
            setError(ConnectError.from(cause));
        } finally {
            setBusy(false);
        }
    };

    return <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
        <DialogContent data-schedula className="sm:max-w-md">
            <DialogHeader>
                <DialogTitle>{makeup ? "Отменить отработку" : `Отменить занятие · ${event.subject?.name}`}</DialogTitle>
                <DialogDescription>
                    {[dateLabel(details?.date ?? ""), eventTime(details?.startMinute, details?.durationMinutes), makeup && event.instructorName, eventRoomsLabel(event)].filter(Boolean).join(" · ")}
                </DialogDescription>
            </DialogHeader>
            <form onSubmit={cancel} className="grid gap-3">
                <p className="text-sm">{makeup ? "Отработка исчезнет из списка предстоящих у студентов. Преподаватель и аудитория освободятся." : preview}</p>
                {event.seriesId && <p className="text-sm text-muted-foreground">Отмена затронет только эту дату серии.</p>}
                <label className="grid gap-1 text-sm">Причина отмены
                    <Textarea required value={reason} disabled={busy || stale} onChange={(e) => setReason(e.target.value)} />
                </label>
                {error && <p role="alert" className="text-sm text-destructive">{error.rawMessage}</p>}
                <DialogFooter>
                    <Button type="button" variant="outline" disabled={busy} onClick={onClose}>Закрыть</Button>
                    {stale ? <Button type="button" onClick={onRefresh}>Обновить расписание</Button> :
                        <Button type="submit" variant="destructive" disabled={busy || !reason.trim()}>
                            {busy ? "Отменяем…" : "Подтвердить отмену"}
                        </Button>}
                </DialogFooter>
            </form>
        </DialogContent>
    </Dialog>;
}
