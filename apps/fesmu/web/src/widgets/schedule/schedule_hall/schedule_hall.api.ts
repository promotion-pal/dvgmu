import { createClient } from "@connectrpc/connect";
import type { Hall as HallMessage, HallBooking as HallBookingMessage } from "@fesmu/contract/fesmu/entity/v1/hall.entity_pb";
import { HallBookingStatus } from "@fesmu/contract/fesmu/enum/v1/hall.enum_pb";
import { HallService } from "@fesmu/contract/fesmu/service/v1/hall.service_pb";
import { connectTransport } from "@/shared/config/api";
import { scheduleToneSchema } from "../schedule.schema";
import { hallEventSchema, hallSchema } from "./schedule_hall.schema";
import type { Hall, HallBookingSchema, HallEvent } from "./schedule_hall.schema";

const client = createClient(HallService, connectTransport);

/** Contract ids are int64 (bigint); the widget keys everything by string. */
const fromHallMessage = (message: HallMessage, index: number): Hall =>
    hallSchema.parse({
        id: message.id.toString(),
        name: message.name,
        building: message.building,
        roomNumber: message.roomNumber,
        floor: message.floor,
        calendarHidden: message.calendarHidden,
        roomId: message.roomId, equipment: message.equipment, capacity: message.capacity, unavailable: message.unavailable, classRoom: message.classRoom,
        tone: scheduleToneSchema.safeParse(message.tone).data ?? scheduleToneSchema.options[index % scheduleToneSchema.options.length],
    });

const fromBookingMessage = (message: HallBookingMessage): HallEvent =>
    hallEventSchema.parse({
        id: message.id.toString(),
        hallId: message.hallId.toString(),
        date: message.date,
        timeStart: message.timeStart,
        timeEnd: message.timeEnd,
        title: message.title, equipment: message.equipment,
        organizer: message.organizer || undefined,
        contact: message.contact || undefined,
        status: ({
            [HallBookingStatus.PENDING]: "pending",
            [HallBookingStatus.APPROVED]: "approved",
            [HallBookingStatus.REJECTED]: "rejected",
            [HallBookingStatus.CANCELLED]: "cancelled",
        } as Record<number, "pending" | "approved" | "rejected" | "cancelled">)[message.status] ?? "approved",
        cancellationReason: message.cancellationReason || undefined,
        cancelledAt: message.cancelledAt ? new Date(Number(message.cancelledAt.seconds) * 1000).toLocaleString("ru-RU") : undefined,
        conflicts: message.conflicts.map(c => ({ id: String(c.id), start: c.timeStart, end: c.timeEnd })),
        canCancel: message.canCancel,
        reasonRequired: message.reasonRequired,
        reviewDue: message.reviewDueAt ? new Date(Number(message.reviewDueAt.seconds) * 1000).toLocaleString("ru-RU") : undefined,
        reviewComment: message.reviewComment || undefined,
        reviewedBy: message.reviewedBy || undefined,
    });

/** Staff get the review queue and applicant details. Other viewers get occupancy. */
export type HallViewer = "staff" | "public";

/** The only place the hall widgets talk to the hall service. */
export const hallApi = {
    fetchLinks: async () => (await client.hallRoomLinksFetch({})).list.map(fromHallMessage),
    linkRoom: (hallId: bigint, roomId: string, classRoom: string) => client.hallRoomLink({ hallId, roomId, classRoom }),
    async fetchHalls(signal?: AbortSignal): Promise<Hall[]> {
        const response = await client.hallFetch({}, { signal });
        return response.list.map(fromHallMessage);
    },

    async fetchBookings(viewer: HallViewer, signal?: AbortSignal) {
        const response =
            viewer === "staff" ? await client.hallBookingFetch({}, { signal }) : await client.hallBookingPublicFetch({}, { signal });
        const events = [
            ...response.list.map(fromBookingMessage),
            ...response.classes.map((item, index) => hallEventSchema.parse({
                id: item.sessionId ? "class-" + item.sessionId : "published-" + index,
                hallId: String(item.hallId),
                date: item.date,
                timeStart: item.timeStart,
                timeEnd: item.timeEnd,
                title: item.sessionId ? "Занятие или тестирование" : "Учебное занятие",
            })),
        ];
        if (viewer === "public") {
            for (const [hallId, calendar] of Object.entries(response.availability)) {
                for (const [date, day] of Object.entries(calendar.days)) {
                    day.reserved.forEach((slot, index) => events.push(hallEventSchema.parse({
                        id: `hold-${hallId}-${date}-${index}`, hallId, date,
                        timeStart: slot.start, timeEnd: slot.end, title: "Временный резерв",
                    })));
                }
            }
        }
        return { events, availability: response.availability };
    },
    async fetchMine(signal?: AbortSignal): Promise<HallEvent[]> {
        const response = await client.hallBookingMineFetch({}, { signal });
        return response.list.map(fromBookingMessage);
    },

    async createBooking(values: HallBookingSchema): Promise<void> {
        await client.hallBookingCreate({
            hallId: BigInt(values.hallId),
            date: values.date,
            timeStart: values.timeStart,
            timeEnd: values.timeEnd,
            title: values.title, equipment: values.equipment,
            organizer: values.organizer,
            contact: values.contact,
        });
    },

    resolveConflict: (booking: string, conflict: string, cancelBooking: boolean, reason: string) =>
        client.hallConflictResolve({ bookingId: BigInt(booking), conflictId: BigInt(conflict), cancelBooking, reason }),
    cancelMine: (id: string, reason: string) => client.hallOwnerCancel({ id: BigInt(id), reason }),
    async removeBooking(id: string, reason: string): Promise<void> {
        await client.hallBookingDelete({ reason, id: BigInt(id) });
    },
    async updateStatus(id: string, status: "approved" | "rejected", reviewComment = ""): Promise<void> {
        await client.hallBookingStatusUpdate({ id: BigInt(id), status: status === "approved" ? HallBookingStatus.APPROVED : HallBookingStatus.REJECTED, reviewComment });
    },
};
