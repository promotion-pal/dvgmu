import type { WorkloadDate } from "@fesmu/contract/schedula/service/schedula.service_pb";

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
    if (conflict) return { title: conflict, detail, sharedEvent: !!detail, room: reason === "Площадка уже занята" };
    if (reason === "На это время есть бронь") return { title: "Аудитория забронирована", detail, room: true };
    if (/^Участников \d+, мест \d+$/.test(message)) return { title: "Не хватает мест", detail: message, room: true };
    const equipment = /^Нет оборудования «(.+)»$/s.exec(message);
    if (equipment) return { title: "Нет оборудования", detail: equipment[1], room: true };
    if (reason.startsWith("На переход ")) return { title: "Мало времени на переход", detail: message };
    const travelWarning = "Переход не проверен: между площадками не указан норматив, ";
    if (message.startsWith(travelWarning)) return { title: "Не задан норматив перехода", detail: message.slice(travelWarning.length) };
    return { title: "", detail: message };
}

export function placementCellLabel(blockers: string[]) {
    const reasons = blockers.map(placementReason);
    const title = (reasons.find(reason => reason.room) ?? reasons[0])?.title;
    if (!title) return `Недоступно · ${blockers.length}`;
    return blockers.length > 1 ? `${title} +${blockers.length - 1}` : title;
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

export function placementDateGroups(entries: Pick<WorkloadDate, "date" | "blockers" | "warnings">[]) {
    const groups = new Map<string, { dates: string[]; blockers: string[]; warnings: string[] }>();
    for (const { date, blockers, warnings } of entries) {
        const key = JSON.stringify([[...blockers].sort(), [...warnings].sort()]);
        const group = groups.get(key);
        if (group) group.dates.push(date);
        else groups.set(key, { dates: [date], blockers, warnings });
    }
    return Array.from(groups.values()).sort((a, b) => Number(!!a.blockers.length) - Number(!!b.blockers.length));
}

export function selectedPlacementDates(dates: string[], blockers: Record<string, string>, limit: number, selection?: string[]) {
    return dates.filter(date => !blockers[date] && (!selection || selection.includes(date))).slice(0, limit);
}
