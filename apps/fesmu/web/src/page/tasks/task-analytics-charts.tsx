import type { GetTaskSlaSummaryResponse, TaskActivityPeriod } from "@fesmu/contract/tasks/service/task_service_pb";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent } from "@/shared/ui/chart";
import { dictionaryCard } from "./dictionary-shared";

const activityConfig = {
  received: { label: "Поступило", color: "oklch(0.59 0.19 257)" },
  completed: { label: "Завершено", color: "oklch(0.60 0.14 163)" },
};
const ratingConfig = { count: { label: "Оценок", color: "oklch(0.59 0.20 303)" } };
const dateFormat = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short", timeZone: "UTC" });
const monthFormat = new Intl.DateTimeFormat("ru-RU", { month: "short", year: "numeric", timeZone: "UTC" });
const numberFormat = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });

function activityData(activity: TaskActivityPeriod[], interval: string) {
  const first = activity[0];
  const last = activity.at(-1);
  if (!first || !last) return [];
  const byDate = new Map(activity.map((period) => [period.date, period]));
  const cursor = new Date(first.date);
  const end = new Date(last.date);
  const data = [];
  while (cursor <= end) {
    const date = cursor.toISOString().slice(0, 10);
    const period = byDate.get(date);
    const label = interval === "year" ? date.slice(0, 4)
      : (interval === "month" ? monthFormat : dateFormat).format(cursor);
    data.push({ date, label, received: Number(period?.received ?? 0n), completed: Number(period?.completed ?? 0n) });
    if (interval === "year") cursor.setUTCFullYear(cursor.getUTCFullYear() + 1);
    else if (interval === "month") cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    else cursor.setUTCDate(cursor.getUTCDate() + (interval === "week" ? 7 : 1));
  }
  return data;
}

export function TaskAnalyticsCharts({ summary }: { summary: GetTaskSlaSummaryResponse }) {
  const activity = activityData(summary.activity.filter(({ received, completed }) => received > 0n || completed > 0n), summary.activityInterval);
  const ratings = Array.from({ length: 5 }, (_, index) => ({
    score: index + 1,
    count: Number(summary.ratingCounts[index] ?? 0n),
  }));
  const ratingCount = ratings.reduce((sum, { count }) => sum + count, 0);
  const weightedRatings = ratings.reduce((sum, { score, count }) => sum + score * count, 0);

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <section className={`${dictionaryCard} min-w-0 space-y-3`} aria-label="Динамика заявок">
        <h2 className="text-lg font-semibold">Динамика заявок</h2>
        <p className="text-sm text-muted-foreground">По датам подачи и завершения. Повторное завершение учитывается как отдельное событие. Границы интервалов на графике — UTC.</p>
        {activity.length ? (
          <ChartContainer config={activityConfig} className="h-64 w-full">
            <BarChart accessibilityLayer data={activity}>
              <CartesianGrid vertical={false} />
              <XAxis dataKey="date" tickFormatter={(date: string) => activity.find((period) => period.date === date)?.label ?? date} minTickGap={24} />
              <YAxis allowDecimals={false} width={34} />
              <ChartTooltip content={<ChartTooltipContent />} />
              <ChartLegend content={<ChartLegendContent />} />
              <Bar dataKey="received" fill="var(--color-received)" radius={[3, 3, 0, 0]} />
              <Bar dataKey="completed" fill="var(--color-completed)" radius={[3, 3, 0, 0]} />
            </BarChart>
          </ChartContainer>
        ) : <p className="text-sm text-muted-foreground">За выбранный период подач и завершений нет.</p>}
      </section>

      <section className={`${dictionaryCard} min-w-0 space-y-3`} aria-label="Качество результата">
        <h2 className="text-lg font-semibold">Качество результата</h2>
        <dl className="grid grid-cols-2 gap-3 text-sm">
          <div><dt className="text-muted-foreground">Средняя оценка</dt><dd className="font-semibold">{ratingCount ? `${numberFormat.format(weightedRatings / ratingCount)} из 5` : "—"}</dd></div>
          <div><dt className="text-muted-foreground">Получено оценок</dt><dd className="font-semibold">{numberFormat.format(ratingCount)}</dd></div>
          <div><dt className="text-muted-foreground">Возвратов на доработку</dt><dd className="font-semibold">{numberFormat.format(summary.resultReturns)}</dd></div>
          <div><dt className="text-muted-foreground">Оспариваний</dt><dd className="font-semibold">{numberFormat.format(summary.resultDisputes)}</dd></div>
        </dl>
        {ratingCount ? (
          <ChartContainer config={ratingConfig} className="h-40 w-full">
            <BarChart accessibilityLayer data={ratings}>
              <CartesianGrid vertical={false} />
              <XAxis dataKey="score" />
              <YAxis allowDecimals={false} width={30} />
              <ChartTooltip content={<ChartTooltipContent labelFormatter={(score) => `Оценка ${score} из 5`} />} />
              <Bar dataKey="count" fill="var(--color-count)" radius={[3, 3, 0, 0]} />
            </BarChart>
          </ChartContainer>
        ) : <p className="text-sm text-muted-foreground">За выбранный период оценок нет.</p>}
      </section>
    </div>
  );
}
