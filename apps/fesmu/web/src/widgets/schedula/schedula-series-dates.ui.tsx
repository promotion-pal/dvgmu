import { useEffect, useRef, useState } from "react";
import type { MessageInitShape } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import type { WorkloadCell, WorkloadDaySchema, WorkloadGridFetchResponse } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { Button } from "@/shared/ui/button";
import { schedulaClient } from "./schedula.api";
import { workloadGroups, workloadRemaining } from "./schedula-lecture.utils";
import { dateLabel, timeLabel } from "./schedula.utils";

interface Props {
    day: MessageInitShape<typeof WorkloadDaySchema>;
    cell: WorkloadCell;
    room: string;
    busy: boolean;
    setBusy: (value: boolean) => void;
    onSaved: (count: number) => void;
    onConflict: () => void;
}

export function SchedulaSeriesDates({ day, cell, room, busy, setBusy, onSaved, onConflict }: Props) {
    const [version, setVersion] = useState(0);
    const [preview, setPreview] = useState<WorkloadGridFetchResponse>();
    const [selected, setSelected] = useState<string[]>([]);
    const selectionBeforeRefresh = useRef<string[] | undefined>(undefined);
    const [requestId, setRequestId] = useState(() => crypto.randomUUID());
    const [error, setError] = useState("");
    const { roomId, startMinute } = cell;

    useEffect(() => {
        const controller = new AbortController();
        schedulaClient.workloadGridFetch({ day, roomId, startMinute }, { signal: controller.signal }).then((result) => {
            if (controller.signal.aborted) return;
            setPreview(result);
            const item = result.item;
            const free = result.dates.filter((entry) => !entry.blockers.length).map((entry) => entry.date);
            const available = result.selectedItems.length ? Math.min(...result.selectedItems.map(workloadRemaining)) : item ? workloadRemaining(item) : 0;
            const prior = selectionBeforeRefresh.current;
            setSelected(prior ? free.filter((date) => prior.includes(date)) :
                item && free.length * item.hoursPerClass <= available ? free : []);
            selectionBeforeRefresh.current = undefined;
            setRequestId(crypto.randomUUID());
        }, (cause: unknown) => { if (!controller.signal.aborted) setError(ConnectError.from(cause).rawMessage); });
        return () => controller.abort();
    }, [day, roomId, startMinute, version]);

    const item = preview?.item;
    const hours = selected.length * (item?.hoursPerClass ?? 0);
    const remaining = preview?.selectedItems.length ? Math.min(...preview.selectedItems.map(workloadRemaining)) : item ? workloadRemaining(item) : 0;
    const refresh = () => {
        if (preview) selectionBeforeRefresh.current = selected;
        setPreview(undefined);
        setSelected([]);
        setVersion((v) => v + 1);
    };
    const confirm = async () => {
        if (busy || !item || !selected.length || hours > remaining) return;
        setBusy(true);
        setError("");
        try {
            const result = await schedulaClient.workloadPlace({ day, roomId, startMinute, selectedDates: selected, requestId });
            onSaved(result.eventIds.length);
        } catch (cause) {
            const failure = ConnectError.from(cause);
            setError(failure.rawMessage);
            if (failure.code === Code.FailedPrecondition) {
                refresh();
                onConflict();
            }
        } finally {
            setBusy(false);
        }
    };

    return <section aria-label="Даты серии" className="space-y-2 rounded-md border p-3 text-sm">
        <h3 className="font-semibold">Даты серии · {room} · {timeLabel(startMinute)}{item && `–${timeLabel(startMinute + item.durationMinutes)}`}</h3>
        {error && <p role="alert" className="text-destructive">{error}</p>}
        {!preview ? error ? <Button variant="outline" onClick={() => { setError(""); refresh(); }}>Обновить даты</Button> :
            <p role="status">Проверяем даты…</p> : <>
            <fieldset disabled={busy} className="max-h-56 space-y-1 overflow-auto">
                <legend className="mb-1">Выберите даты для размещения</legend>
                {preview.dates.map(({ date, blockers, warnings }) => <label key={date} className="flex items-start gap-2 py-1">
                    <input type="checkbox" checked={selected.includes(date)} disabled={!!blockers.length} onChange={(e) => {
                        setSelected(e.target.checked ? [...selected, date].sort() : selected.filter((d) => d !== date));
                        setRequestId(crypto.randomUUID());
                        setError("");
                    }} />
                    <span>{dateLabel(date)}{blockers.map((reason, index) =>
                        <span key={index} className="block text-muted-foreground">{reason}</span>)}
                        {warnings.length > 0 && <span className="block text-muted-foreground">{warnings.join(". ")}</span>}</span>
                </label>)}
            </fieldset>
            <p aria-live="polite">Выбрано занятий: {selected.length}. В черновики: {hours} ак. ч.
                {hours <= remaining ? ` Остаток после размещения: ${remaining - hours} ак. ч.` : ` Доступно только ${remaining} ак. ч. Снимите лишние даты.`}</p>
            {preview.selectedItems.length > 1 && preview.selectedItems.map(row => <p key={row.id}>{workloadGroups(row)} · Остаток {workloadRemaining(row)} ак. ч., потребуется {hours}</p>)}
            <Button disabled={busy || !item || !selected.length || hours > remaining} onClick={confirm}>Разместить выбранные занятия</Button>
        </>}
    </section>;
}
