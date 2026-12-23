import type { FC } from "react";
import { cn } from "@/shared/lib/utils";
import { Card } from "@/shared/ui/card";
import { ScheduleLessonCard } from "./schedule-lesson";
import type { ScheduleAgendaSection } from "./schedule.types";

interface ScheduleAgendaProps {
    sections: ScheduleAgendaSection[];
}

/** The same schedule as a per-day list, in time order — reads well on a phone
 * and when one group's week is what matters. */
const ScheduleAgenda: FC<ScheduleAgendaProps> = ({ sections }) => {
    return (
        <div className={cn("grid gap-4", sections.length === 1 ? "max-w-2xl" : "@min-[45rem]/page:grid-cols-2 @min-[69rem]/page:grid-cols-3")}>
            {sections.map((section) => (
                <Card key={section.id} className="@container gap-0 overflow-hidden p-0 wrap-anywhere">
                    <div className="flex flex-wrap items-baseline justify-between gap-3 border-b bg-muted px-4 py-2.5">
                        <h3 className="text-sm font-semibold">{section.title}</h3>
                        {section.subtitle && <span className="text-xs text-muted-foreground">{section.subtitle}</span>}
                    </div>

                    <ol className="p-3">
                        {section.items.map((item, index) => (
                            <li key={item.id} className="relative grid items-start gap-2 pb-3 pl-5 last:pb-0 @min-[22rem]:grid-cols-[6.5rem_minmax(0,1fr)] @min-[22rem]:pl-0">
                                {index < section.items.length - 1 && (
                                    <span aria-hidden className="absolute top-2 -bottom-2 left-1.5 border-l-2 border-dotted border-brand/60 @min-[22rem]:left-[6.25rem]" />
                                )}
                                <span aria-hidden className="absolute top-1.5 left-0 size-3.5 rounded-full border-2 border-brand bg-card @min-[22rem]:left-[5.875rem]" />
                                <span className="font-mono text-sm font-medium text-brand @min-[22rem]:pr-2">{item.time}</span>
                                <div className="flex flex-col gap-2">
                                    {item.lessons.map((lesson) => (
                                        <ScheduleLessonCard key={lesson.id} lesson={{ ...lesson, time: undefined }} />
                                    ))}
                                </div>
                            </li>
                        ))}
                    </ol>
                </Card>
            ))}
        </div>
    );
};

export { ScheduleAgenda };
