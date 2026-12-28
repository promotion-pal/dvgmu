import { useEffect, useState, type ReactNode } from "react";
import { ConnectError } from "@connectrpc/connect";
import { Link } from "react-router-dom";
import type { Event, PublicEvent } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import { ChangeType, EventStatus } from "@fesmu/contract/schedula/enum/schedule.enum_pb";
import type { EventCancelResponse, EventWorkloadFetchResponse } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { schedulaClient } from "./schedula.api";
import { RoomChange } from "./room-change.ui";
import { SchedulaCancel } from "./schedula-cancel.ui";
import { SchedulaRemote } from "./schedula-remote.ui";
import { eventAcademicHours, workloadGroups, workloadRemaining } from "./schedula-lecture.utils";
import { changeTypes, eventFields, eventStatusLabel, eventTime, eventTypes, isDepartmentMakeup, roomLabel } from "./schedula.utils";

interface Props {
    event: Event | PublicEvent;
    audienceLink?: (group?: string, course?: number, subgroup?: string) => string;
    venueLink?: (event: Event, room?: Event["room"]) => string;
    canReadHistory?: boolean;
    withWorkload: boolean;
    canCancel: boolean;
    canGoRemote: boolean;
    academicDurations?: number[];
    children?: ReactNode;
    onRefresh: () => void;
}

export function SchedulaEventDetails({ event, audienceLink, venueLink, canReadHistory, withWorkload, canCancel, canGoRemote, academicDurations, children, onRefresh }: Props) {
    const [result, setResult] = useState<EventWorkloadFetchResponse>();
    const [error, setError] = useState("");
    const [attempt, setAttempt] = useState(0);
    const [confirming, setConfirming] = useState(false);
    const [receipt, setReceipt] = useState<EventCancelResponse>();

    useEffect(() => {
        if (!withWorkload) return;
        const controller = new AbortController();
        schedulaClient.eventWorkloadFetch({ eventId: event.id }, { signal: controller.signal }).then(
            (data) => { if (!controller.signal.aborted) setResult(data); },
            (cause: unknown) => { if (!controller.signal.aborted) setError(ConnectError.from(cause).rawMessage); },
        );
        return () => controller.abort();
    }, [withWorkload, event.id, attempt]);

    const item = event.$typeName === "contract.schedula.entity.Event" ? event : undefined;
    const { start, duration, kind, groups, courses, location, point, instructor, remote } = eventFields(event);
    const makeup = item && isDepartmentMakeup(item);
    const cancelled = !!receipt || event.status === EventStatus.CANCELLED;
    const status = eventStatusLabel(event, cancelled ? EventStatus.CANCELLED : event.status);
    const variant = cancelled ? "destructive" : "secondary";
    const workload = receipt ? receipt.workload : result?.workload;
    const linked = workload?.items ?? [];
    const hours = withWorkload && result ? eventAcademicHours(workload?.placementHours, duration, academicDurations) : 0;
    const effect = linked.length > 1 ? `В каждую из ${linked.length} позиций вернутся ${workload?.placementHours} ак. ч.` : workload
        ? `В остаток нагрузки вернутся ${workload.placementHours} ак. ч.`
        : "Занятие создано отдельно от реестра. При отмене остаток нагрузки сохранится.";
    const roomAllocations = item?.roomAllocations.flatMap(({ room, seats }) => room?.id ? [{ room, seats }] : []) ?? [];
    const linkStyle = "text-brand underline underline-offset-4 hover:decoration-2";
    return <>
        <div className="min-w-0 space-y-2 text-sm">
            <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs font-semibold">{eventTime(start, duration)}</span>
                {hours > 0 && <span className="text-xs text-muted-foreground">{hours} ак. ч.</span>}
                <Badge variant="outline" className="whitespace-normal">{eventTypes[kind]}</Badge>
                {status && <Badge variant={variant}>{status}</Badge>}
                {remote && <Badge variant="outline" className="border-primary/40 bg-primary/10 text-primary">Дистанционно</Badge>}
            </div>
            {groups.length > 0 && <div className="mt-1 flex flex-wrap gap-x-2 text-xs text-muted-foreground">
                {groups.map(({ group, subgroup, course }) => {
                    const label = item && !subgroup ? `Группа ${group} целиком` : group;
                    return <span key={`${group}/${subgroup}`} className="inline-flex flex-wrap items-center gap-x-1">
                        {audienceLink ? <Link to={audienceLink(group, course)} replace preventScrollReset className={linkStyle}>{label}</Link> : label}
                        {subgroup && (audienceLink ? <Link to={audienceLink(group, course, subgroup)} replace preventScrollReset className={linkStyle}>
                            Подгруппа {subgroup}
                        </Link> : <span>Подгруппа {subgroup}</span>)}
                    </span>;
                })}
                {courses.map((course) => audienceLink ?
                    <Link key={course} to={audienceLink(undefined, course)} replace preventScrollReset className={linkStyle}>{course}-й курс</Link> :
                    <span key={course}>{course}-й курс</span>)}
            </div>}
            {makeup && item.assignmentWarnings.map(warning => <p key={warning} className="mt-1 text-destructive">{warning}</p>)}
            {instructor && <p className="mt-2 break-words text-xs">{instructor}</p>}
            {location && <p className="mt-1 break-words text-xs">
                {item && !!roomAllocations.length && venueLink ? roomAllocations.map(({ room, seats }) => <Link
                    key={room.id} to={venueLink(item, room)} replace preventScrollReset className={linkStyle + " me-2 inline-block"}
                    title="Открыть расписание аудитории на эту дату">{roomLabel(room, true)} ({seats} чел.)</Link>) :
                    item?.room?.id && venueLink ? <Link to={venueLink(item)} replace preventScrollReset className={linkStyle}
                    title="Открыть расписание площадки на эту дату">{location}</Link> : location}
            </p>}
            {point && <p className="mt-1 break-words text-xs text-muted-foreground">Точка сбора · {point}</p>}
            {!cancelled && event.change === ChangeType.ROOM && <p className="rounded-xl bg-muted p-3">
                <RoomChange event={canReadHistory ? item : undefined} previousRoomLabel={item?.previousRoomLabel} location={location} />
            </p>}
            {event.change !== ChangeType.UNSPECIFIED && event.change !== ChangeType.REMOTE && event.change !== ChangeType.ROOM && !cancelled &&
                <p className="mt-1 text-sm text-brand">{changeTypes[event.change]}</p>}
            {withWorkload && <div className="mt-1 space-y-1 text-xs text-muted-foreground">
                {error ? <div role="alert">Не удалось загрузить нагрузку. {error}{" "}
                    <Button variant="outline" onClick={() => { setError(""); setAttempt(attempt + 1); }}>Повторить</Button>
                </div> : !result ? <p role="status">Загружаем нагрузку…</p> : <>
                    {!hours && <p>Академические часы не определены.</p>}
                    {workload?.item && <p>
                        {cancelled && `Возвращено ${workload.placementHours} ак. ч. · `}
                        Остаток нагрузки — {linked.length > 1 ? linked.map(row => `${workloadGroups(row)}: ${workloadRemaining(row)} ак. ч.`).join(" · ") : `${workload.remainingHours} ак. ч.`}
                    </p>}
                </>}
            </div>}
        </div>
        <div className="flex flex-wrap gap-2 empty:hidden">
            {canGoRemote && item && !cancelled && <SchedulaRemote event={item} onSaved={onRefresh} />}
            {canCancel && !cancelled && <Button variant="outline" disabled={!makeup && !result} onClick={() => setConfirming(true)}>
                {makeup ? "Отменить отработку" : "Отменить занятие"}
            </Button>}
            {children}
        </div>
        {confirming && canCancel && item && <SchedulaCancel event={item} preview={effect} onClose={() => setConfirming(false)}
            onRefresh={() => { setConfirming(false); onRefresh(); }}
            onCancelled={(data) => { setReceipt(data); setConfirming(false); onRefresh(); }} />}
    </>;
}
