import { useEffect, useState } from "react";
import { ConnectError } from "@connectrpc/connect";
import type { Event } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import { EventStatus } from "@fesmu/contract/schedula/enum/schedule.enum_pb";
import type { CatalogFetchResponse, EventCancelResponse, EventWorkloadFetchResponse } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { Button } from "@/shared/ui/button";
import { schedulaClient } from "./schedula.api";
import { SchedulaCancel } from "./schedula-cancel.ui";
import { workloadGroups, workloadRemaining } from "./schedula-lecture.utils";
import { eventTypes } from "./schedula.utils";

interface Props {
    event: Event;
    catalog?: CatalogFetchResponse;
    canPublish: boolean;
    onRefresh: () => void;
}

export function SchedulaEventWorkload({ event, catalog, canPublish, onRefresh }: Props) {
    const [result, setResult] = useState<EventWorkloadFetchResponse>();
    const [error, setError] = useState("");
    const [attempt, setAttempt] = useState(0);
    const [confirming, setConfirming] = useState(false);
    const [receipt, setReceipt] = useState<EventCancelResponse>();

    useEffect(() => {
        const controller = new AbortController();
        schedulaClient.eventWorkloadFetch({ eventId: event.id }, { signal: controller.signal }).then(
            (data) => { if (!controller.signal.aborted) setResult(data); },
            (cause: unknown) => { if (!controller.signal.aborted) setError(ConnectError.from(cause).rawMessage); },
        );
        return () => controller.abort();
    }, [event.id, attempt]);

    if (error) return <div className="space-y-1 text-sm" role="alert">
        <p>Не удалось загрузить нагрузку. {error}</p>
        <Button size="sm" variant="outline" onClick={() => { setError(""); setAttempt(attempt + 1); }}>Повторить</Button>
    </div>;
    if (!result) return <p role="status" className="text-sm text-muted-foreground">Загружаем нагрузку…</p>;

    const workload = receipt ? receipt.workload : result.workload;
    const item = workload?.item;
    const cancelled = !!receipt || event.status === EventStatus.CANCELLED;
    const published = event.status === EventStatus.PUBLISHED || event.status === EventStatus.TRANSFER;
    const name = item && [
        catalog?.catalog?.subjects.find((s) => s.id === item.subjectId)?.name ?? item.subjectId,
        eventTypes[item.type],
        item.audiences.map((a) => a.subgroup ? `${a.group} (подгр. ${a.subgroup})` : a.group).join(", "),
    ].filter(Boolean).join(" · ");
    const linked = workload?.items ?? [];
    const effect = linked.length > 1 ? `В каждую из ${linked.length} позиций вернутся ${workload?.placementHours} ак. ч.` : workload
        ? `В нагрузку «${name}» вернутся ${workload.placementHours} ак. ч.`
        : "Занятие создано отдельно от реестра. При отмене остаток нагрузки сохранится.";

    return <section aria-label="Учебная нагрузка" className="space-y-2 rounded-md border p-3 text-sm">
        {linked.length > 1 && workload ? <>{linked.map(row => <p key={row.id}>{workloadGroups(row)} · {cancelled ? "Возвращено" : "На занятие"} {workload.placementHours} ак. ч. · Остаток {workloadRemaining(row)} ак. ч.</p>)}</> : item && workload ? <>
            <p className="font-medium">{name}</p>
            <p>{cancelled ? `Возвращено ${workload.placementHours} ак. ч.` : `На занятие отведено ${workload.placementHours} ак. ч.`} Остаток — {workload.remainingHours} ак. ч.</p>
        </> : <p>{cancelled ? "Занятие создано отдельно от реестра. Отмена не изменила остаток нагрузки." : effect}</p>}
        {canPublish && published && !cancelled && <Button size="sm" variant="outline" onClick={() => setConfirming(true)}>Отменить занятие</Button>}
        {confirming && <SchedulaCancel event={event} preview={effect} onClose={() => setConfirming(false)}
            onRefresh={() => { setConfirming(false); onRefresh(); }}
            onCancelled={(data) => { setReceipt(data); setConfirming(false); onRefresh(); }} />}
    </section>;
}
