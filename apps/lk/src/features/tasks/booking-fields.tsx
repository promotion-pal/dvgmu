import { useEffect, useState } from "react";
import type { GetRoomCalendarResponse } from "@fesmu/contract/tasks/service/task_service_pb";
import type { BookingSettings } from "@fesmu/contract/tasks/entity/service_form_pb";
import { taskClient, taskCallOptions } from "./api";


function clock(minute: number) {
  return [Math.floor(minute / 60), minute % 60].map(n => String(n).padStart(2, "0")).join(":");
}

export type BookingMapping = Pick<BookingSettings, "room" | "date" | "start" | "end" | "equipment">;

export function useBookingCalendar(booking?: BookingMapping, initialRoom?: string, initialDate?: string) {
  const [roomId, setRoom] = useState(initialRoom);
  const [date, setDate] = useState(initialDate);
  const [revision, refresh] = useState(0);
  const [response, setResponse] = useState<{key: string; calendar?: GetRoomCalendarResponse}>();
  const key = booking && roomId && date ? JSON.stringify([roomId, date, revision]) : "";
  useEffect(() => {
    if (!roomId || !date || !key) return;
    const controller = new AbortController();
    taskClient.getRoomCalendar({ roomId, date }, { ...taskCallOptions, signal: controller.signal }).then(
      calendar => { if (!controller.signal.aborted) setResponse({key, calendar}); },
      () => { if (!controller.signal.aborted) setResponse({key}); },
    );
    return () => controller.abort();
  }, [roomId, date, key]);
  const current = response?.key === key ? response : undefined;
  return {
    setRoom,
    props(code: string) {
      if (!booking) return {};
      if (code === booking.room) return { bookableOnly: true, bookingRequired: true };
      if (code === booking.date) return { onDateChange: setDate, bookingRequired: true };
      if (code === booking.start || code === booking.end) return { bookingRequired: true };
      if (code === booking.equipment) return { equipment: current?.calendar?.equipment ?? [], waitingForRoom: !current?.calendar };
      return {};
    },
    summary: key && <div className="mt-2">
      {current ? renderDaySlots(current.calendar, () => refresh(n => n + 1))
        : <p role="status">Проверяем занятость…</p>}
    </div>,
  };
}

function renderDaySlots(calendar: GetRoomCalendarResponse | undefined, refresh: () => void) {
  const reload = <button type="button" className="text-primary underline" onClick={refresh}>Обновить</button>;
  if (!calendar) return <p role="alert">Не удалось проверить расписание. {reload}</p>;
  if (calendar.closesAt <= calendar.opensAt) return <p role="alert">В этот день помещение закрыто.</p>;
  const occupied = [...calendar.occupied].sort((a, b) => a.start - b.start);

  return <>
    <div className="grid gap-1 rounded-lg bg-muted p-3 text-sm" aria-live="polite">
      <div className="flex flex-wrap justify-between gap-2">
        <strong>Часы работы {clock(calendar.opensAt)}–{clock(calendar.closesAt)} · Владивосток</strong>{reload}
      </div>
      {!occupied.length && <span>Весь день свободен</span>}
      {occupied.map((slot, i) => <span key={i}>
        {clock(slot.start)}–{clock(slot.end)} · {slot.pending ? "На согласовании" : "Занято"}
      </span>)}
    </div>
    <p className="text-sm text-muted-foreground">После отправки время будет зарезервировано до решения по заявке.</p>
  </>;
}
