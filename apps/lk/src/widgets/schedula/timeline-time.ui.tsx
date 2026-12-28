import { timeLabel } from "./schedula.utils";
import "./calendar.css";

export function TimelineTime({ start, duration }: { start?: number; duration?: number }) {
    if (start === undefined) return <span className="schedule-time">Время не назначено</span>;
    return <span className="schedule-time">{timeLabel(start)}
        {!!duration && <span><span className="sr-only">–</span>{timeLabel(start + duration)}</span>}
    </span>;
}
