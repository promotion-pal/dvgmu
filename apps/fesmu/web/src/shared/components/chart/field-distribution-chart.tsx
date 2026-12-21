import type { FC } from "react";
import { cn } from "@/shared/lib/utils";

export interface FieldDistributionBucket {
  label: string;
  count: number;
  /** 0–100 */
  percent: number;
}

interface FieldDistributionChartProps {
  buckets: FieldDistributionBucket[];
  emptyLabel?: string;
  className?: string;
}

/**
 * Горизонтальная столбчатая диаграмма распределения ответов по одному полю
 * опроса — общий для rating/bool/enum/enumList, всё сводится к
 * {label, count, percent}. Общий компонент для models_v2/analytic и
 * models_v2/analytic-report, чтобы не плодить копии графика.
 */
export const FieldDistributionChart: FC<FieldDistributionChartProps> = ({
  buckets,
  emptyLabel = "Нет заполненных ответов",
  className,
}) => {
  if (!buckets.length) {
    return (
      <div
        role="status"
        className={cn(
          "flex min-h-32 flex-col items-center justify-center rounded-lg border border-dashed text-sm text-muted-foreground",
          className,
        )}
      >
        {emptyLabel}
      </div>
    );
  }

  return (
    <figure className={cn("@container min-w-0 text-sm tabular-nums", className)}>
      <figcaption className="font-medium">Число ответов и доля ответивших</figcaption>
      <div
        aria-hidden
        className="mt-2 flex justify-between border-b border-input text-muted-foreground"
      >
        <span>0%</span>
        <span>50%</span>
        <span>100%</span>
      </div>
      <dl className="space-y-4 pt-3">
        {buckets.map(({ label, count, percent }) => (
          <div
            key={label}
            className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1"
          >
            <dt className="min-w-0 wrap-anywhere">{label}</dt>
            <dd className="ms-auto text-end font-semibold">
              <span className="sr-only">Ответов </span>
              {count.toLocaleString("ru-RU")}
              <span className="text-muted-foreground"> · {percent.toLocaleString("ru-RU")}%</span>
            </dd>
            <dd className="h-3 w-full rounded-full bg-muted" aria-hidden>
              <span
                className="block h-full rounded-full bg-brand"
                style={{ width: `${percent}%` }}
              />
            </dd>
          </div>
        ))}
      </dl>
    </figure>
  );
};
