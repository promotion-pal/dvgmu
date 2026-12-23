import type { SchedulePeriodTone, ScheduleTone } from "./schedule.types";

/** Full class strings on purpose: Tailwind only generates classes it can see verbatim. */
export const LESSON_TONE_STYLES: Record<ScheduleTone, { card: string; accent: string; pill: string }> = {
    rose: { card: "bg-rose-50 text-rose-950 dark:bg-rose-950/60 dark:text-rose-100", accent: "bg-rose-500", pill: "bg-rose-100 text-rose-800 dark:bg-rose-900 dark:text-rose-100" },
    sky: { card: "bg-sky-50 text-sky-950 dark:bg-sky-950/60 dark:text-sky-100", accent: "bg-sky-500", pill: "bg-sky-100 text-sky-800 dark:bg-sky-900 dark:text-sky-100" },
    emerald: { card: "bg-emerald-50 text-emerald-950 dark:bg-emerald-950/60 dark:text-emerald-100", accent: "bg-emerald-500", pill: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-100" },
    amber: { card: "bg-amber-50 text-amber-950 dark:bg-amber-950/60 dark:text-amber-100", accent: "bg-amber-500", pill: "bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-100" },
    violet: { card: "bg-violet-50 text-violet-950 dark:bg-violet-950/60 dark:text-violet-100", accent: "bg-violet-500", pill: "bg-violet-100 text-violet-800 dark:bg-violet-900 dark:text-violet-100" },
    teal: { card: "bg-teal-50 text-teal-950 dark:bg-teal-950/60 dark:text-teal-100", accent: "bg-teal-500", pill: "bg-teal-100 text-teal-800 dark:bg-teal-900 dark:text-teal-100" },
    orange: { card: "bg-orange-50 text-orange-950 dark:bg-orange-950/60 dark:text-orange-100", accent: "bg-orange-500", pill: "bg-orange-100 text-orange-800 dark:bg-orange-900 dark:text-orange-100" },
    indigo: { card: "bg-indigo-50 text-indigo-950 dark:bg-indigo-950/60 dark:text-indigo-100", accent: "bg-indigo-500", pill: "bg-indigo-100 text-indigo-800 dark:bg-indigo-900 dark:text-indigo-100" },
    pink: { card: "bg-pink-50 text-pink-950 dark:bg-pink-950/60 dark:text-pink-100", accent: "bg-pink-500", pill: "bg-pink-100 text-pink-800 dark:bg-pink-900 dark:text-pink-100" },
    cyan: { card: "bg-cyan-50 text-cyan-950 dark:bg-cyan-950/60 dark:text-cyan-100", accent: "bg-cyan-500", pill: "bg-cyan-100 text-cyan-800 dark:bg-cyan-900 dark:text-cyan-100" },
    lime: { card: "bg-lime-50 text-lime-950 dark:bg-lime-950/60 dark:text-lime-100", accent: "bg-lime-500", pill: "bg-lime-100 text-lime-800 dark:bg-lime-900 dark:text-lime-100" },
    slate: { card: "bg-slate-50 text-slate-900 dark:bg-slate-950/60 dark:text-slate-100", accent: "bg-slate-500", pill: "bg-slate-100 text-slate-700 dark:bg-slate-900 dark:text-slate-100" },
};

export const PERIOD_TONE_STYLES: Record<SchedulePeriodTone, { chip: string; dot: string }> = {
    study: { chip: "bg-success/5 text-success", dot: "bg-success" },
    practice: { chip: "bg-brand/5 text-brand", dot: "bg-brand" },
    session: { chip: "bg-warning/5 text-warning", dot: "bg-warning" },
    holiday: { chip: "bg-muted text-muted-foreground", dot: "bg-muted-foreground" },
};
