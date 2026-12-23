import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, ChevronLeft, ChevronRight } from "lucide-react";
import { Code, ConnectError } from "@connectrpc/connect";
import { UserRole } from "@fesmu/contract/fesmu/enum/v1/user.enum_pb";
import type { Event } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import { ChangeType, EventStatus } from "@fesmu/contract/schedula/enum/schedule.enum_pb";
import { CommonControlState, CommonServiceError } from "@/shared/components/state";
import { ROUTE } from "@/shared/config/path";
import { useNavigation } from "@/widgets/layout/navigation";
import { RoomChange } from "@/widgets/schedula/room-change.ui";
import { TimelineTime } from "@/widgets/schedula/timeline-time.ui";
import { schedulaClient } from "@/widgets/schedula/schedula.api";
import { useCanViewGeneralCalendar } from "@/widgets/schedula/schedula.fn";
import {
  addDays,
  changeTypes,
  dateLabel,
  eventFields,
  eventGroupsLabel,
  eventStatuses,
  eventTypes,
  scheduleDate,
  today,
} from "@/widgets/schedula/schedula.utils";

const limit = 3;

function venue(event: Event) {
  const { room } = event;
  if (room?.remote) return "Дистанционно";
  if (event.roomAllocations.length) return eventFields(event, true).location;
  return room?.roomNumber ? "Ауд. " + room.roomNumber : room?.name || "";
}

function Lesson({
  event,
  calendar,
  canReadHistory,
}: {
  event: Event;
  calendar: string;
  canReadHistory: boolean;
}) {
  const { start, duration, kind } = eventFields(event);
  const changed = event.change === ChangeType.ROOM && event.status !== EventStatus.CANCELLED;
  const groups = eventGroupsLabel(event);
  const audience = groups
    ? (event.details?.audiences.length === 1 ? "Группа " : "Группы ") + groups
    : eventTypes[kind];
  const room = venue(event);
  const note = eventStatuses[event.status] || (!changed && changeTypes[event.change]);
  const details = [note, audience, !changed && room].filter(Boolean).join(" · ");
  return (
    <Link
      className="schedule-entry"
      data-change={changed}
      to={calendar + "#" + new URLSearchParams({ event: event.id })}
    >
      <TimelineTime start={start} duration={duration} />
      <span className="grid min-w-0 gap-1">
        <strong className="text-base font-semibold">
          {event.subject?.name || eventTypes[kind]}
        </strong>
        <span className={changed ? "text-transfer font-semibold" : "text-muted-foreground"}>
          {details}
          {changed && (
            <>
              {details && " · "}
              <RoomChange
                compact
                event={canReadHistory ? event : undefined}
                location={room || "Уточняется"}
              />
            </>
          )}
        </span>
      </span>
      <ChevronRight className="size-4 text-muted-foreground" />
    </Link>
  );
}

type DayResult = { events: Event[]; canReadHistory: boolean; total: number };

function Lessons({
  day,
  personal,
  student,
  calendar,
}: {
  day: string;
  personal: boolean;
  student: boolean;
  calendar: string;
}) {
  const [result, setResult] = useState<DayResult>();
  const [error, setError] = useState<ConnectError>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      const data = await schedulaClient.scheduleFetch(
        {
          personal,
          filter: { dateFrom: day, dateTo: day },
          compactCalendar: true,
          transfersInRange: true,
        },
        { signal },
      );
      if (signal.aborted) return;
      const all = data.events
        .filter(
          (item) =>
            item.details?.date === day && !(student && item.status === EventStatus.CANCELLED),
        )
        .sort(
          (a, b) => (a.details?.startMinute ?? Infinity) - (b.details?.startMinute ?? Infinity),
        );
      setResult({
        events: all.slice(0, limit),
        canReadHistory: data.canOpenChangeQueue,
        total: all.length,
      });
    }
    load().catch((cause) => {
      if (!signal.aborted) setError(ConnectError.from(cause));
    });
    return () => controller.abort();
  }, [day, personal, student, retry]);

  return (
    <CommonControlState
      isLoading={!result && !error}
      isError={!!error}
      isEmpty={!result?.events.length}
      styleWrapper="min-h-0"
      loading={<p className="py-5 text-muted-foreground">Загружаем расписание…</p>}
      empty={<p className="py-5 text-muted-foreground">Занятий на этот день нет.</p>}
      error={
        error?.code === Code.PermissionDenied ? (
          <p role="status">Нет доступа к расписанию.</p>
        ) : (
          <CommonServiceError
            service="расписания"
            onRetry={() => {
              setError(undefined);
              setRetry((value) => value + 1);
            }}
          />
        )
      }
    >
      {result && (
        <>
          <div className="schedule-timeline">
            {result.events.map((event) => (
              <Lesson
                key={event.id}
                event={event}
                calendar={calendar}
                canReadHistory={result.canReadHistory}
              />
            ))}
          </div>
          {result.total > limit && (
            <Link className="portal-link" to={calendar}>
              Все занятия за день ({result.total}) <ArrowRight />
            </Link>
          )}
        </>
      )}
    </CommonControlState>
  );
}

export function DaySchedule() {
  const { role, roles } = useNavigation();
  const canViewGeneralCalendar = useCanViewGeneralCalendar();
  const [day, setDay] = useState(today);
  const student = role === UserRole.STUDENT;
  const personal =
    student ||
    role === UserRole.TEACHER ||
    (role === UserRole.STAFF && roles.includes(UserRole.TEACHER));
  const groupOnly = !personal && !canViewGeneralCalendar;
  const calendar =
    ROUTE.SCHEDULA +
    "?" +
    new URLSearchParams({
      from: day,
      to: day,
      day,
      view: personal ? "mine" : groupOnly ? "groups" : "all",
      layout: "list",
    });
  const label = dateLabel(day, day.slice(0, 4) !== today().slice(0, 4));
  const prev = scheduleDate(addDays(day, -1));
  const next = scheduleDate(addDays(day, 1));
  return (
    <section className="day-schedule">
      <div className="overview-heading">
        <h2>{personal ? "Моё расписание" : "Расписание"}</h2>
        <Link to={calendar} className="portal-link">
          Календарь <ArrowRight />
        </Link>
      </div>
      <div className="day-switch">
        <button
          className="portal-icon"
          aria-label="Предыдущий день"
          disabled={!prev}
          onClick={() => prev && setDay(prev)}
        >
          <ChevronLeft />
        </button>
        <time dateTime={day} aria-live="polite">
          {label[0].toUpperCase() + label.slice(1)}
        </time>
        <button className="portal-link" onClick={() => setDay(today())}>
          Сегодня
        </button>
        <button
          className="portal-icon"
          aria-label="Следующий день"
          disabled={!next}
          onClick={() => next && setDay(next)}
        >
          <ChevronRight />
        </button>
      </div>
      {groupOnly ? (
        <Link className="portal-link" to={calendar}>
          Выбрать группу или курс <ArrowRight />
        </Link>
      ) : (
        <Lessons
          key={day + role}
          day={day}
          personal={personal}
          student={student}
          calendar={calendar}
        />
      )}
    </section>
  );
}
