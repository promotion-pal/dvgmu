import { DateTimeInput } from "@/shared/ui/date-time-input";
import type { FC } from "react";
import { useEffect, useMemo, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { create } from "@bufbuild/protobuf";
import { AlertTriangleIcon, ArrowLeftIcon, ChevronRightIcon } from "lucide-react";

import { ROUTE } from "@/shared/config/path";
import { AnalyticQrBatchButton } from "@/widgets/analytic";
import { analyticShortName } from "@/widgets/analytic/analytic.utils";
import { CommonWrapper } from "@/shared/components/wrapper";
import { CommonControlState, CommonServiceError } from "@/shared/components/state";
import { Button } from "@/shared/ui/button";
import { AnalyticFetchRequestSchema } from "@fesmu/contract/analytics/service/analytic.service_pb";
import { AnalyticSchema } from "@fesmu/contract/analytics/entity/analytic.entity_pb";
import type { Analytic } from "@fesmu/contract/analytics/entity/analytic.entity_pb";
import { AnalyticType } from "@fesmu/contract/analytics/enum/analytic.enum_pb";

import { analyticClient, currentWeekDateRange } from "./analytic-report.fn";
import { resolveDate } from "@/widgets/analytic/analytic.lib";
import { mergeCategory, plural, summarizeAnalytic } from "./analytic-report.stats";
import { AnalyticDetail, AnalyticSummaryCard } from "./analytic-report.ui";

/** Категория опросов: сначала общая сводка по всем объектам типа, ниже — каждый объект. */
export const AnalyticCategoryReport: FC = () => {
  const { type: typeParam } = useParams<{ type: string }>();
  const type = Number(typeParam) as AnalyticType;
  const [searchParams, setSearchParams] = useSearchParams();

  const [objects, setObjects] = useState<Analytic[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const retry = () => setAttempt((previous) => previous + 1);
  const [initialWeek] = useState(currentWeekDateRange);
  const hasPeriodInUrl =
    searchParams.has("from") || searchParams.has("to") || searchParams.has("period");
  const [dateFrom, setDateFromState] = useState(() =>
    hasPeriodInUrl ? (searchParams.get("from") ?? "") : initialWeek.from,
  );
  const [dateTo, setDateToState] = useState(() =>
    hasPeriodInUrl ? (searchParams.get("to") ?? "") : initialWeek.to,
  );
  const [datePreset, setDatePreset] = useState<"all" | "today" | "week" | "month" | "custom">(
    () => {
      const preset = searchParams.get("period");
      return preset === "all" ||
        preset === "today" ||
        preset === "week" ||
        preset === "month" ||
        preset === "custom"
        ? preset
        : searchParams.has("from") || searchParams.has("to")
          ? "custom"
          : "week";
    },
  );

  const setPeriod = (from: string, to: string, preset: typeof datePreset) => {
    setDateFromState(from);
    setDateToState(to);
    setDatePreset(preset);
    setSearchParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (from) next.set("from", from);
        else next.delete("from");
        if (to) next.set("to", to);
        else next.delete("to");
        next.set("period", preset);
        return next;
      },
      { replace: true },
    );
  };

  useEffect(() => {
    if (searchParams.has("from") || searchParams.has("to") || searchParams.has("period")) return;
    setSearchParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.set("from", initialWeek.from);
        next.set("to", initialWeek.to);
        next.set("period", "week");
        return next;
      },
      { replace: true },
    );
  }, [initialWeek.from, initialWeek.to, searchParams, setSearchParams]);

  const withPeriod = (path: string) => {
    const params = new URLSearchParams(searchParams);
    if (dateFrom) params.set("from", dateFrom);
    else params.delete("from");
    if (dateTo) params.set("to", dateTo);
    else params.delete("to");
    params.set("period", datePreset);
    const query = params.toString();
    return query ? `${path}?${query}` : path;
  };

  const selectDatePreset = (preset: typeof datePreset) => {
    if (preset === "all" || preset === "custom") {
      if (preset === "all") {
        setPeriod("", "", "all");
      } else {
        setPeriod(dateFrom, dateTo, "custom");
      }
      return;
    }

    const today = new Date();
    const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    if (preset === "week") {
      const weekday = (start.getDay() + 6) % 7;
      start.setDate(start.getDate() - weekday);
    } else if (preset === "month") {
      start.setDate(1);
    }
    const toInputValue = (date: Date) => {
      const year = date.getFullYear();
      const month = String(date.getMonth() + 1).padStart(2, "0");
      const day = String(date.getDate()).padStart(2, "0");
      return `${year}-${month}-${day}`;
    };
    setPeriod(toInputValue(start), toInputValue(today), preset);
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(false);
      const acc: Analytic[] = [];
      try {
        const stream = analyticClient.analyticFetch(create(AnalyticFetchRequestSchema, { type }));
        for await (const chunk of stream) {
          if (chunk.entity?.type === type) acc.push(chunk.entity);
        }
        if (!cancelled) setObjects(acc);
      } catch (err) {
        console.error("Ошибка загрузки категории аналитики:", err);
        if (!cancelled) {
          setObjects(acc);
          setError(true);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [type, attempt]);

  const dateFilteredObjects = useMemo(() => {
    if (!dateFrom && !dateTo) return objects;
    const from = dateFrom ? new Date(`${dateFrom}T00:00:00`).getTime() : Number.NEGATIVE_INFINITY;
    const to = dateTo ? new Date(`${dateTo}T23:59:59.999`).getTime() : Number.POSITIVE_INFINITY;
    return objects.map((object) =>
      create(AnalyticSchema, {
        ...object,
        ratings: object.ratings.filter((rating) => {
          const createdAt = resolveDate(rating.createdAt)?.getTime();
          return createdAt !== undefined && createdAt >= from && createdAt <= to;
        }),
      }),
    );
  }, [objects, dateFrom, dateTo]);

  const soapIssueObjects = useMemo(
    () =>
      type === AnalyticType.TOILET
        ? dateFilteredObjects
            .map((object) => ({
              object,
              reports: object.ratings.filter((rating) => !rating.hasSoap).length,
            }))
            .filter((item) => item.reports > 0)
            .sort(
              (a, b) =>
                b.reports - a.reports ||
                analyticShortName(a.object).localeCompare(analyticShortName(b.object), "ru"),
            )
        : [],
    [type, dateFilteredObjects],
  );
  const group = useMemo(
    () => mergeCategory(type, dateFilteredObjects),
    [type, dateFilteredObjects],
  );
  const rankedObjects = useMemo(
    () =>
      dateFilteredObjects
        .flatMap((object) => {
          const summary = summarizeAnalytic(object);
          const match = summary.headline.match(/^(\d+(?:\.\d+)?)\s*\/\s*5$/);
          return summary.responses > 0 && match
            ? [{ object, score: Number(match[1]), responses: summary.responses }]
            : [];
        })
        .sort(
          (a, b) =>
            b.score - a.score ||
            b.responses - a.responses ||
            analyticShortName(a.object).localeCompare(analyticShortName(b.object), "ru"),
        ),
    [dateFilteredObjects],
  );
  const topBestObjects = rankedObjects.filter(({ score }) => score >= 4).slice(0, 5);
  const topWorstObjects = rankedObjects
    .filter(({ score }) => score < 3)
    .sort((a, b) => a.score - b.score || b.responses - a.responses)
    .slice(0, 5);

  const invalidRange = Boolean(dateFrom && dateTo && dateFrom > dateTo);

  return (
    <CommonWrapper
      title={group.label}
      action={
        <div className="flex flex-wrap gap-2">
          <AnalyticQrBatchButton list={objects} fileName={`qr-${group.label}`} />
          <Button asChild variant="outline">
            <Link to={withPeriod(ROUTE.ANALYTICS.REPORT)}>
              <ArrowLeftIcon />К категориям
            </Link>
          </Button>
        </div>
      }
    >
      <CommonControlState
        isLoading={loading}
        isError={error && !objects.length}
        isEmpty={!loading && !error && objects.length === 0}
        error={<CommonServiceError service="аналитики" onRetry={retry} />}
      >
        <section className="mb-6 rounded-2xl bg-muted p-4">
          <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="font-heading text-lg font-semibold">Фильтры отчёта</h2>
              <p className="text-sm text-muted-foreground">
                Период применяется к датам ответов. Неделя считается с понедельника, месяц — с
                первого числа.
              </p>
            </div>
            {datePreset !== "all" && (
              <Button variant="ghost" className="text-brand hover:bg-background" onClick={() => selectDatePreset("all")}>
                Сбросить период
              </Button>
            )}
          </div>
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap gap-2" role="group" aria-label="Быстрый выбор периода">
              {(
                [
                  ["all", "За всё время"],
                  ["today", "Сегодня"],
                  ["week", "Неделя"],
                  ["month", "Месяц"],
                  ["custom", "Свой период"],
                ] as const
              ).map(([preset, label]) => (
                <Button
                  key={preset}
                  type="button"
                  aria-pressed={datePreset === preset}
                  variant={datePreset === preset ? "default" : "outline"}
                  onClick={() => selectDatePreset(preset)}
                >
                  {label}
                </Button>
              ))}
            </div>
            {datePreset === "custom" && (
              <div className="flex flex-wrap items-end gap-3">
                <label className="flex min-w-0 max-w-full flex-col gap-1 text-sm text-muted-foreground">
                  С даты
                  <DateTimeInput
                    type="date"
                    aria-invalid={invalidRange}
                    aria-describedby={invalidRange ? "period-range-error" : undefined}
                    value={dateFrom}
                    onChange={(event) => setPeriod(event.target.value, dateTo, "custom")}
                    aria-label="Начало периода"
                    className="min-h-11 w-full min-w-0 rounded-control border border-input bg-background px-3 text-base text-foreground"
                  />
                </label>
                <label className="flex min-w-0 max-w-full flex-col gap-1 text-sm text-muted-foreground">
                  По дату
                  <DateTimeInput
                    type="date"
                    aria-invalid={invalidRange}
                    aria-describedby={invalidRange ? "period-range-error" : undefined}
                    value={dateTo}
                    onChange={(event) => setPeriod(dateFrom, event.target.value, "custom")}
                    aria-label="Конец периода"
                    className="min-h-11 w-full min-w-0 rounded-control border border-input bg-background px-3 text-base text-foreground"
                  />
                </label>
              </div>
            )}
          </div>
          {datePreset !== "all" && (
            <p className="mt-2 text-xs text-muted-foreground">
              Выбранный период:{" "}
              {dateFrom
                ? new Date(`${dateFrom}T00:00:00`).toLocaleDateString("ru-RU")
                : "без начала"}{" "}
              —{" "}
              {dateTo
                ? new Date(`${dateTo}T00:00:00`).toLocaleDateString("ru-RU")
                : "без окончания"}
            </p>
          )}
          {invalidRange && (
            <p role="alert" id="period-range-error" className="mt-2 text-sm text-destructive">
              Начало периода должно быть раньше окончания.
            </p>
          )}
        </section>

        {error && (
          <p role="status" className="mb-4 rounded-xl bg-muted p-3 text-warning">
            Загружена только часть данных.{" "}
            <Button variant="link" onClick={retry}>
              Повторить
            </Button>
          </p>
        )}
        <section className="portal-pair mb-5" aria-label="Лучшие и худшие объекты">
          {[
            {
              title: "Топ лучших · от 4,0",
              items: topBestObjects,
              color: "text-success",
              empty: "Нет объектов с оценкой 4,0 и выше за выбранный период.",
            },
            {
              title: "Топ худших · ниже 3,0",
              items: topWorstObjects,
              color: "text-destructive",
              empty: "Нет объектов с оценкой ниже 3,0 за выбранный период.",
            },
          ].map(({ title, items, color, empty }) => (
            <div key={title} className="rounded-2xl border bg-card p-4">
              <h2 className={`mb-2 text-lg font-semibold ${color}`}>{title}</h2>
              {items.length ? (
                <ol className="divide-y">
                  {items.map(({ object, score, responses }, index) => (
                    <li key={object.id.toString()}>
                      <Link
                        to={withPeriod(`${ROUTE.ANALYTICS.REPORT}/${object.id}`)}
                        className="portal-action-row flex min-h-11 min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-xl p-2 text-sm tabular-nums transition-colors hover:text-brand focus-visible:text-brand"
                      >
                        <span className="min-w-0 flex-auto basis-36 wrap-anywhere font-medium">
                          {index + 1}. {analyticShortName(object)}
                        </span>
                        <span className="text-muted-foreground">
                          {responses} {plural(responses, "ответ", "ответа", "ответов")}
                        </span>
                        <span className={`rounded-lg bg-muted px-2 py-1 font-semibold ${color}`}>
                          {score.toFixed(1)} / 5
                        </span>
                      </Link>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="text-sm text-muted-foreground">{empty}</p>
              )}
            </div>
          ))}
        </section>

        {type === AnalyticType.TOILET && soapIssueObjects.length > 0 && (
          <section className="mb-5 rounded-xl border border-destructive/30 bg-destructive/5 p-3">
            <header className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertTriangleIcon className="size-4 shrink-0 text-destructive" />
                <div>
                  <h2 className="font-heading text-lg font-semibold text-destructive">
                    Проблемы с мылом
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    {soapIssueObjects.length}{" "}
                    {plural(
                      soapIssueObjects.length,
                      "санузел отмечен",
                      "санузла отмечены",
                      "санузлов отмечено",
                    )}{" "}
                    из {dateFilteredObjects.length}. Выберите объект, чтобы открыть его карточку.
                  </p>
                </div>
              </div>
            </header>
            <div className="mt-2 flex flex-col gap-1.5">
              {soapIssueObjects.map(({ object }) => {
                const title = analyticShortName(object);
                return (
                  <Link
                    key={object.id.toString()}
                    to={withPeriod(`${ROUTE.ANALYTICS.REPORT}/${object.id}`)}
                    className="group flex min-h-11 min-w-0 items-center gap-2.5 rounded-xl border bg-background px-3 py-2 transition-colors hover:border-destructive/40 hover:bg-destructive/10 focus-visible:border-destructive/40 focus-visible:bg-destructive/10"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block wrap-anywhere text-sm font-medium" title={title}>
                        {title}
                      </span>
                      {object.name !== title && (
                        <span
                          className="block wrap-anywhere text-xs text-muted-foreground"
                          title={object.name}
                        >
                          {object.name}
                        </span>
                      )}
                      <span className="block text-xs text-destructive">
                        Отмечено отсутствие мыла
                      </span>
                    </span>
                    <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                  </Link>
                );
              })}
            </div>
          </section>
        )}

        <div className="flex flex-col gap-6">
          <section className="flex flex-col gap-3">
            <p className="font-heading text-lg font-semibold">Общая сводка</p>
            <AnalyticDetail
              entity={group.merged}
              objectNames={group.objectNames}
              dateRange={{ from: dateFrom, to: dateTo }}
            />
          </section>

          <section className="flex flex-col gap-3">
            <p className="font-heading text-lg font-semibold">По объектам</p>
            <div className="portal-kpis">
              {group.objects.map((item) => (
                <AnalyticSummaryCard
                  key={item.id.toString()}
                  entity={item}
                  showAllFields
                  to={withPeriod(`${ROUTE.ANALYTICS.REPORT}/${item.id}`)}
                />
              ))}
            </div>
          </section>
        </div>
      </CommonControlState>
    </CommonWrapper>
  );
};
