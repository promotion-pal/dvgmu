import { Code } from "@connectrpc/connect";

const conflictLabels = new Map([
    ["Площадка уже занята", "Аудитория занята"],
    ["Преподаватель уже занят", "Преподаватель занят"],
    ["Группа или подгруппа уже занята", "Занята группа или подгруппа"],
]);

function placementReason(message: string) {
    const separator = message.indexOf(" — ");
    const reason = separator < 0 ? message : message.slice(0, separator);
    const conflict = conflictLabels.get(reason);
    const detail = separator < 0 ? "" : message.slice(separator + 3);
    if (conflict) return { title: conflict, detail, sharedEvent: !!detail };
    if (reason === "На это время есть бронь") return { title: "Аудитория забронирована", detail };
    if (/^Участников \d+, мест \d+$/.test(message)) return { title: "Не хватает мест", detail: message };
    const equipment = /^Нет оборудования «(.+)»$/s.exec(message);
    if (equipment) return { title: "Нет оборудования", detail: equipment[1] };
    if (reason.startsWith("На переход ")) return { title: "Мало времени на переход", detail: message };
    return { title: "", detail: message };
}

export function groupRoomDates(messages: string[]) {
    const rows = new Map<string, { message: string; dates: Set<string> }>();
    for (const message of messages) {
        const match = /^(\d{2}\.\d{2}) · (.+)$/.exec(message);
        const key = match ? "dated:" + match[2] : "plain:" + message;
        const row = rows.get(key) ?? { message: match?.[2] ?? message, dates: new Set<string>() };
        if (match) row.dates.add(match[1]);
        rows.set(key, row);
    }
    return Array.from(rows.values(), ({ message, dates }) => dates.size ? [...dates].join(", ") + " · " + message : message);
}

export function placementReasons(messages: string[]) {
    const groups = new Map<string, { titles: string[]; detail: string }>();
    for (const message of messages) {
        const { title, detail, sharedEvent } = placementReason(message);
        const key = sharedEvent ? `event:${detail}` : `message:${message}`;
        const group = groups.get(key);
        if (!group) groups.set(key, { titles: title ? [title] : [], detail });
        else if (title && !group.titles.includes(title)) group.titles.push(title);
    }
    return Array.from(groups.values());
}

export function selectedPlacementDates(dates: string[], blockers: Record<string, string>, limit: number, selection?: string[]) {
    return dates.filter(date => !blockers[date] && (!selection || selection.includes(date))).slice(0, limit);
}

export const teachingDayStart = 7 * 60;
export const standardDayStart = 8 * 60 + 30;
export const teachingDayEnd = 22 * 60;

export function customPlacementStart(minute: number | undefined, duration: number) {
    const min = teachingDayStart;
    const max = teachingDayEnd - duration;
    return { min, max, start: minute !== undefined && minute >= min && minute <= max ? minute : undefined };
}

export function shouldRefreshPlacement(code: Code, roomId?: string) {
    return code === Code.Aborted || code === Code.FailedPrecondition || code === Code.NotFound ||
        (code === Code.InvalidArgument && !!roomId);
}
