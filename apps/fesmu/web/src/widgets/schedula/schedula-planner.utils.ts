import { Recurrence } from "@fesmu/contract/schedula/enum/schedule.enum_pb";
import type { Audience, Event, Subject } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import type { DayGap, ResourceOption, WorkloadItem } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { eventInstructors, eventTime as formatEventTime } from "./schedula.utils";

export { TEACHING_DEPARTMENT_OPTIONS as departments } from "@/shared/config/departments";

export function departmentSubjectOptions(subjects: Subject[], department: number) {
    return subjects.filter(s => !s.departmentId || s.departmentId === department)
        .map(s => ({ value: s.id, label: s.departmentId ? s.name : s.name + " · закрепить за кафедрой" }));
}

function filterOptions(values: string[]) {
    return [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b, "ru", { numeric: true }))
        .map(value => ({ value, label: value }));
}

export function workloadAudienceFilter(items: WorkloadItem[], course?: string, group?: string) {
    const onCourse = (audience: Audience) => !course || audience.course === Number(course);
    const courses = filterOptions(items.flatMap(item => item.audiences.map(a => String(a.course))));
    const groups = filterOptions(items.flatMap(item => item.audiences.filter(onCourse).map(a => a.group)));
    const rows = !course && !group ? items : items.filter(item =>
        item.audiences.some(a => onCourse(a) && (!group || a.group === group)));
    return { courses, groups, rows };
}

export const weeks = [
    { value: Recurrence.WEEKLY, label: "Все недели" },
    { value: Recurrence.EVEN, label: "Чётные недели" },
    { value: Recurrence.ODD, label: "Нечётные недели" },
];
export const readRhythm = (value: string | null) => weeks.find(w => w.value === Number(value))?.value ?? Recurrence.WEEKLY;
export const weekdays = ["", "Понедельник", "Вторник", "Среда", "Четверг", "Пятница", "Суббота"];
export const audienceName = (a: Audience) => a.group + (a.subgroup ? " / " + a.subgroup : "");
export const eventTime = (event: Event) => formatEventTime(event.details?.startMinute, event.details?.durationMinutes);
export const weekName = (value: Recurrence) => weeks.find(w => w.value === value)?.label;
export const roomCapacityLabel = (capacity?: number) => capacity ? `Вместимость · ${capacity} мест` : "Вместимость не указана";

export function availableDepartmentResources(options: ResourceOption[], assignedIds: string[]) {
    return options.filter(option => !option.blocker || assignedIds.includes(option.id));
}

export function removalAssignmentWarning(events: Event[]) {
    const instructor = events.some(event => eventInstructors(event).length > 0);
    const room = events.some(event => event.roomAllocations.length > 0 ||
        !!(event.room?.id || event.details?.roomId) && !event.room?.remote);
    if (instructor && room) return "Уже назначены преподаватель и аудитория. При снятии эти назначения будут сброшены.";
    if (instructor) return "Уже назначен преподаватель. При снятии его назначение будет сброшено.";
    if (room) return "Уже назначена аудитория. При снятии её назначение будет сброшено.";
}

export const weekdayOf = (date: string) => new Date(date + "T00:00:00Z").getUTCDay();
export function weekMatches(date: string, from: string, rhythm: Recurrence) {
    const week = 1 + Math.floor(((Date.parse(date) - Date.parse(from)) / 86400000 + (weekdayOf(from) + 6) % 7) / 7);
    return rhythm === Recurrence.WEEKLY || (week % 2 === 0) === (rhythm === Recurrence.EVEN);
}

const placementDateFormat = new Intl.DateTimeFormat("ru-RU", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
export const placementDateLabel = (date: string) => placementDateFormat.format(new Date(date + "T00:00:00Z")).replaceAll(".", "");

export function placementGapRows(gaps: DayGap[], termStart: string) {
    const audiences = new Map<string, DayGap[]>();
    for (const gap of gaps) {
        const days = audiences.get(gap.audience) ?? [];
        days.push(gap);
        audiences.set(gap.audience, days);
    }
    return [...audiences.values()].flatMap(days => {
        const alike = (period: DayGap[]) => period.length > 1 && period.every(gap => gap.before === period[0].before && gap.after === period[0].after);
        const periods = weeks.slice(1).map(week => ({ ...week, days: days.filter(gap => weekMatches(gap.date, termStart, week.value)) }))
            .filter(week => week.days.length > 0);
        if (alike(days)) return [{ label: periods.length === 2 ? weeks[0].label : periods[0].label, gap: days[0] }];
        return periods.flatMap(week => alike(week.days) ? [{ label: week.label, gap: week.days[0] }] :
            week.days.map(gap => ({ label: placementDateLabel(gap.date), gap })));
    });
}

export function windowLength(minutes: number) {
    if (minutes <= 100) return minutes + " мин";
    const rest = minutes % 60;
    return Math.floor(minutes / 60) + " ч" + (rest ? " " + rest + " мин" : "");
}
