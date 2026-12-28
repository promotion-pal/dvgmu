import type { RoomAllocation } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import { Button } from "@/widgets/schedula/shared/ui/button";
import { dateLabel, roomLabel } from "./schedula.utils";

export function SchedulaRoomAllocations({ allocations, singleRoom, onKeepRoom, disabled }: {
    allocations: { key: string; date: string; audience?: string; rooms: RoomAllocation[] }[];
    singleRoom?: { id: string; label: string }; onKeepRoom: (id: string) => void; disabled?: boolean;
}) {
    return <div className="space-y-2 empty:hidden" aria-live="polite">
        {allocations.length > 0 && <ul aria-label="Распределение по аудиториям" className="space-y-2 text-sm">
            {allocations.map(({ key, date, audience, rooms }) => <li key={key}>
                <p className="font-medium">{dateLabel(date)}{audience && ` · ${audience}`}</p>
                <ul className="text-muted-foreground">
                    {rooms.map(r => <li key={r.room?.id} className="wrap-anywhere">{roomLabel(r.room)} — {r.seats} чел.</li>)}
                </ul>
            </li>)}
        </ul>}
        {singleRoom && <div className="signal yellow flex flex-wrap items-center gap-2 rounded-md border p-2 text-sm">
            <p className="wrap-anywhere">Все участники помещаются в аудитории «{singleRoom.label}».</p>
            <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={() => onKeepRoom(singleRoom.id)}>
                Оставить только эту аудиторию
            </Button>
        </div>}
    </div>;
}
