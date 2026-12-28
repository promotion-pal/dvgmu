import { useEffect, useState } from "react";
import type { Event } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import { fetchPreviousRoom } from "./room-change";
import { eventRoomsLabel } from "./schedula.utils";

export function RoomChange({ event, location, previousRoomLabel, compact }: {
    event?: Event; location: string; previousRoomLabel?: string; compact?: boolean;
}) {
    const [history, setHistory] = useState<{ current: Event; previous?: Event }>();
    useEffect(() => {
        if (!event || previousRoomLabel) return;
        const controller = new AbortController();
        fetchPreviousRoom(event, controller.signal).then(
            (before) => { if (!controller.signal.aborted) setHistory({ current: event, previous: before }); },
            () => { /* Keep the current venue visible when history is unavailable. */ },
        );
        return () => controller.abort();
    }, [event, previousRoomLabel]);

    const previous = !previousRoomLabel && history?.current === event ? history?.previous : undefined;
    const before = previousRoomLabel || previous && eventRoomsLabel(previous);
    const from = previous?.room;
    const to = event?.room;
    const sameSite = from?.site?.id ? from.site.id === to?.site?.id : from?.site?.name && from.site.name === to?.site?.name;
    if (sameSite && from?.roomNumber && to?.roomNumber && from.roomNumber !== to.roomNumber &&
        !previous?.roomAllocations.length && !event?.roomAllocations.length) {
        return <span className="font-semibold text-transfer">
            Смена аудитории · <span className="inline-block max-w-full">{from.roomNumber} → {to.roomNumber}</span>{!compact && to.site?.name && ` · ${to.site.name}`}
        </span>;
    }
    return <span className="font-semibold text-transfer">
        Смена аудитории{location && <> · {before && before !== location && <>{before} → </>}{location}</>}
    </span>;
}
