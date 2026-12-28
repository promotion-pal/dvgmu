import type {
  GetTaskSlaSummaryResponse,
  TaskActivityPeriod,
} from "@fesmu/contract/tasks/service/task_service_pb";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/shared/ui/chart";
import { dictionaryCard } from "./dictionary-shared";

const activityConfig = {
  received: { label: "Поступило", color: "var(--brand)" },
  completed: { label: "Завершено", color: "var(--success)" },
};
const ratingConfig = { count: { label: "Оценок", color: "var(--chart-3)" } };
const dateFormat = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const monthFormat = new Intl.DateTimeFormat("ru-RU", {
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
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
    const label =
      interval === "year"
        ? date.slice(0, 4)
        : (interval === "month" ? monthFormat : dateFormat).format(cursor);
    data.push({
      date,
      label,
      received: Number(period?.received ?? 0n),
      completed: Number(period?.completed ?? 0n),
    });
    if (interval === "year") cursor.setUTCFullYear(cursor.getUTCFullYear() + 1);
    else if (interval === "month") cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    else cursor.setUTCDate(cursor.getUTCDate() + (interval === "week" ? 7 : 1));
  }
  return data;
}

export function TaskAnalyticsCharts({ summary }: { summary: GetTaskSlaSummaryResponse }) {
  const activity = activityData(
    summary.activity.filter(({ received, completed }) => received > 0n || completed > 0n),
    summary.activityInterval,
  );
  const ratings = Array.from({ length: 5 }, (_, index) => ({
    score: index + 1,
    count: Number(summary.ratingCounts[index] ?? 0n),
  }));
  const ratingCount = ratings.reduce((sum, { count }) => sum + count, 0);
  const weightedRatings = ratings.reduce((sum, { score, count }) => sum + score * count, 0);

  return (
    <div className="portal-pair">
      <section className={`${dictionaryCard} min-w-0 space-y-3`} aria-label="Динамика заявок">
        <h2 className="text-lg font-semibold">Динамика заявок</h2>
        <p className="text-sm text-muted-foreground">
          По датам подачи и завершения. Повторное завершение учитывается как отдельное событие.
          Границы интервалов на графике — UTC.
        </p>
        {activity.length ? (
          <>
            <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
              <span className="inline-flex items-center gap-2">
                <span className="size-3 rounded-sm bg-brand" />
                Поступило
              </span>
              <span className="inline-flex items-center gap-2">
                <span className="size-3 rounded-sm border-2 border-success" />
                Завершено
              </span>
            </p>
            <p className="text-sm text-muted-foreground">Число заявок по периодам</p>
            <ChartContainer config={activityConfig} className="aspect-auto h-52 w-full">
              <BarChart accessibilityLayer data={activity}>
                <CartesianGrid vertical={false} />
                <XAxis
                  dataKey="date"
                  tickFormatter={(date: string) =>
                    activity.find((period) => period.date === date)?.label ?? date
                  }
                  minTickGap={24}
                />
                <YAxis allowDecimals={false} width="auto" />
                <ChartTooltip content={<ChartTooltipContent />} />
                <Bar
                  maxBarSize={48}
                  isAnimationActive={false}
                  dataKey="received"
                  fill="var(--color-received)"
                  radius={[3, 3, 0, 0]}
                />
                <Bar
                  maxBarSize={48}
                  isAnimationActive={false}
                  dataKey="completed"
                  fill="var(--card)"
                  stroke="var(--color-completed)"
                  strokeWidth={2}
                  radius={[3, 3, 0, 0]}
                />
              </BarChart>
            </ChartContainer>
            <details open={activity.length <= 5} className="@container">
              <summary className="portal-action-row min-h-11 rounded-xl px-3 py-3 text-sm font-medium text-brand">
                Заявки по периодам
              </summary>
              <p className="mb-2 text-sm text-muted-foreground @min-[20rem]:hidden">
                Прокрутите таблицу по горизонтали →
              </p>
              <div
                className="max-h-72 overflow-auto rounded-xl"
                role="region"
                aria-label="Заявки по периодам"
                tabIndex={0}
              >
                <table className="w-full min-w-[20rem] text-end text-sm tabular-nums">
                  <thead className="sticky top-0 bg-muted">
                    <tr>
                      <th scope="col" className="p-2 text-start font-medium">
                        Период
                      </th>
                      <th scope="col" className="p-2 text-end font-medium">
                        Поступило
                      </th>
                      <th scope="col" className="p-2 text-end font-medium">
                        Завершено
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {activity.map(({ date, received, completed }) => (
                      <tr key={date}>
                        <th scope="row" className="p-2 text-start font-normal">
                          {date}
                        </th>
                        <td className="p-2">{numberFormat.format(received)}</td>
                        <td className="p-2">{numberFormat.format(completed)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">
            За выбранный период подач и завершений нет.
          </p>
        )}
      </section>

      <section className={`${dictionaryCard} min-w-0 space-y-3`} aria-label="Качество результата">
        <h2 className="text-lg font-semibold">Качество результата</h2>
        <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] gap-3 text-sm tabular-nums">
          <div>
            <dt className="text-muted-foreground">Средняя оценка</dt>
            <dd className="font-semibold">
              {ratingCount ? `${numberFormat.format(weightedRatings / ratingCount)} из 5` : "—"}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Получено оценок</dt>
            <dd className="font-semibold">{numberFormat.format(ratingCount)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Возвратов на доработку</dt>
            <dd className="font-semibold">{numberFormat.format(summary.resultReturns)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Оспариваний</dt>
            <dd className="font-semibold">{numberFormat.format(summary.resultDisputes)}</dd>
          </div>
        </dl>
        {ratingCount ? (
          <>
            <p className="text-sm text-muted-foreground">Число оценок по баллам от 1 до 5</p>
            <ChartContainer config={ratingConfig} className="aspect-auto h-40 w-full">
              <BarChart accessibilityLayer data={ratings}>
                <CartesianGrid vertical={false} />
                <XAxis dataKey="score" />
                <YAxis allowDecimals={false} width="auto" />
                <ChartTooltip
                  content={
                    <ChartTooltipContent labelFormatter={(score) => `Оценка ${score} из 5`} />
                  }
                />
                <Bar
                  maxBarSize={48}
                  isAnimationActive={false}
                  dataKey="count"
                  fill="var(--color-count)"
                  radius={[3, 3, 0, 0]}
                />
              </BarChart>
            </ChartContainer>
            <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,3.5rem),1fr))] gap-1 text-sm tabular-nums">
              {ratings.map(({ score, count }) => (
                <div key={score} className="rounded-xl bg-muted px-1 py-2 text-center">
                  <dt className="text-muted-foreground">{score} из 5</dt>
                  <dd className="font-semibold">
                    <span className="sr-only">Число оценок </span>
                    {numberFormat.format(count)}
                  </dd>
                </div>
              ))}
            </dl>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">За выбранный период оценок нет.</p>
        )}
      </section>
    </div>
  );
}
