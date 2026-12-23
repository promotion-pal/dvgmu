import type { Event } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import { EventStatus } from "@fesmu/contract/schedula/enum/schedule.enum_pb";

export function dayLessons(events: Event[], day: string, personal: boolean) {
  return events
    .filter((item) => item.details?.date === day && !(personal && item.status === EventStatus.CANCELLED))
    .sort((a, b) => (a.details?.startMinute ?? Infinity) - (b.details?.startMinute ?? Infinity));
}
