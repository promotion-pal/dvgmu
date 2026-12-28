import type { Event } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import { ChangeStatus, ChangeType, EventStatus } from "@fesmu/contract/schedula/enum/schedule.enum_pb";
import { schedulaClient } from "./schedula.api";

// The service returns only changes visible to the caller, in submission order.
// A proposal or an older move to a different room is not evidence of the previous location.
export async function fetchPreviousRoom(event: Event, signal: AbortSignal): Promise<Event | undefined> {
    if (event.change !== ChangeType.ROOM || event.status === EventStatus.CANCELLED || !event.room?.id) return;
    const { changes } = await schedulaClient.changeHistoryFetch({ eventId: event.id }, { signal });
    const latest = changes.findLast(change => change.type === ChangeType.ROOM && change.status === ChangeStatus.APPROVED);
    if (latest?.after?.room?.id !== event.room.id || latest.before?.room?.id === event.room.id) return;
    return latest.before;
}
