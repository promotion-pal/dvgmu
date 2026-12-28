import { useEffect, useState } from "react";
import { Link } from "react-router";
import { ArrowRight, ChevronLeft, ChevronRight } from "lucide-react";
import { Code, ConnectError } from "@connectrpc/connect";
import type { Event } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import { ChangeType, EventStatus } from "@fesmu/contract/schedula/enum/schedule.enum_pb";
import { CommonControlState, CommonServiceError } from "@/shared/components/state";
import { ROUTER } from "@/shared/config/path";
import { RoomChange } from "@/widgets/schedula/room-change.ui";
import { TimelineTime } from "@/widgets/schedula/timeline-time.ui";
import { schedulaClient } from "@/widgets/schedula/schedula.api";
import { addDays, changeTypes, dateLabel, eventFields, eventGroupsLabel, eventStatuses, eventTypes, scheduleDate } from "@/widgets/schedula/schedula.utils";
import { dayLessons, lessonPreview, lessonTime } from "./day-lessons";

function useLessonTime() {
  const [time, setTime] = useState(lessonTime);
  useEffect(() => {
    let timer: number;
    function refresh() {
      window.clearTimeout(timer);
      const now = Date.now();
      setTime(lessonTime(now));
      timer = window.setTimeout(refresh, 60_000 - now % 60_000);
    }
    refresh();
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("pageshow", refresh);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("pageshow", refresh);
    };
  }, []);
  return time;
}

function Lesson({ event, current, calendar, canReadHistory }: { event: Event; current: boolean; calendar: string; canReadHistory: boolean }) {
  const { start, duration, kind, location, remote } = eventFields(event, true);
  const changed = event.change === ChangeType.ROOM && event.status !== EventStatus.CANCELLED;
  const groups = eventGroupsLabel(event);
  const audience = groups ? (event.details?.audiences.length === 1 ? "Группа " : "Группы ") + groups : eventTypes[kind];
  const room = remote ? "Дистанционно" : location;
  const note = eventStatuses[event.status] || (!changed && changeTypes[event.change]);
  const details = [note, audience, !changed && room].filter(Boolean).join(" · ");
  return <Link className="schedule-entry" aria-current={current ? "time" : undefined} data-change={changed} to={calendar + "#" + new URLSearchParams({ event: event.id })}>
    <TimelineTime start={start} duration={duration} />
    <span className="grid min-w-0 gap-1"><strong className="text-base font-semibold">{current && <span className="rounded-full bg-primary px-2 text-sm text-primary-foreground">Сейчас</span>} {event.subject?.name || eventTypes[kind]}</strong>
      <span className={changed ? "text-transfer font-semibold" : "text-muted-foreground"}>{details}{changed && <>{details && " · "}<RoomChange compact event={canReadHistory ? event : undefined} location={room || "Уточняется"} /></>}</span>
    </span><ChevronRight className="size-4 text-muted-foreground" />
  </Link>;
}

type DayResult = { events: Event[]; canReadHistory: boolean };
function Lessons({ day, time, calendar, onHasLessons }: { day: string; time: ReturnType<typeof lessonTime>; calendar: string; onHasLessons?: (hasLessons: boolean) => void }) {
  const [result, setResult] = useState<DayResult>();
  const [error, setError] = useState<ConnectError>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    schedulaClient.scheduleFetch({ personal: true, filter: { dateFrom: day, dateTo: day }, compactCalendar: true, transfersInRange: true }, { signal })
      .then(data => { if (!signal.aborted) setResult({ events: dayLessons(data.events, day, true), canReadHistory: data.canOpenChangeQueue }); })
      .catch(cause => { if (!signal.aborted) setError(ConnectError.from(cause)); });
    return () => controller.abort();
  }, [day, retry]);
  const { visible, current } = lessonPreview(result?.events ?? [], time);
  useEffect(() => { if (result) onHasLessons?.(result.events.length > 0); }, [onHasLessons, result]);
  return <CommonControlState isLoading={!result && !error} isError={!!error} isEmpty={!result?.events.length} styleWrapper="min-h-0"
    loading={<p className="py-5 text-muted-foreground">Загружаем расписание…</p>}
    empty={<p className="py-5 text-muted-foreground">Занятий на этот день нет.</p>}
    error={error?.code === Code.PermissionDenied ? <p role="status">Нет доступа к расписанию.</p> : <CommonServiceError service="расписания" onRetry={() => { setError(undefined); setRetry(value => value + 1); }} />}>
    {result && <><div className="schedule-timeline">{visible.map(event => <Lesson key={event.id} current={current.includes(event)} event={event} calendar={calendar} canReadHistory={result.canReadHistory} />)}</div>{result.events.length > visible.length && <Link className="portal-link" to={calendar}>Все занятия за день ({result.events.length}) <ArrowRight /></Link>}</>}
  </CommonControlState>;
}

export function DaySchedule({ onHasLessons }: { onHasLessons?: (hasLessons: boolean) => void }) {
  const time = useLessonTime();
  const [selected, setDay] = useState<string>();
  const day = selected ?? time.date;
  const calendar = ROUTER.SCHEDULA + "?" + new URLSearchParams({ from: day, to: day, day, view: "mine", layout: "list" });
  const label = dateLabel(day, day.slice(0, 4) !== time.date.slice(0, 4));
  const prev = scheduleDate(addDays(day, -1));
  const next = scheduleDate(addDays(day, 1));
  return <section className="day-schedule">
    <div className="home-section-heading"><h2>Моё расписание</h2><Link to={calendar} className="home-portal-link">Календарь <ArrowRight /></Link></div>
    <div className="day-switch"><button className="home-portal-icon" aria-label="Предыдущий день" disabled={!prev} onClick={() => prev && setDay(prev)}><ChevronLeft /></button>
      <time dateTime={day} aria-live="polite">{label[0].toUpperCase() + label.slice(1)}</time><button className="home-portal-link" onClick={() => setDay(undefined)}>Сегодня</button>
      <button className="home-portal-icon" aria-label="Следующий день" disabled={!next} onClick={() => next && setDay(next)}><ChevronRight /></button></div>
    <Lessons key={day} day={day} time={time} calendar={calendar} onHasLessons={onHasLessons} />
  </section>;
}
