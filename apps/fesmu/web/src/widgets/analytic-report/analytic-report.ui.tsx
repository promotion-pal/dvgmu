/* eslint-disable react-hooks/set-state-in-effect -- перенесено из старого dvgmu (shared/models_v2) как есть, в проде работает */
import type { FC } from "react";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  BriefcaseIcon,
  ChartColumnIcon,
  GraduationCapIcon,
  ShieldCheckIcon,
  ToiletIcon,
  WrenchIcon,
} from "lucide-react";
import { analyticShortName } from "@/widgets/analytic/analytic.utils";
import { ROUTE } from "@/shared/config/path";
import { CommonWrapper } from "@/shared/components/wrapper";
import { CommonControlState, CommonServiceError } from "@/shared/components/state";
import {
  CommonFilter,
  CommonFilterDateRange,
  CommonFilterSelect,
  CommonSearchInput,
} from "@/shared/components/filter";
import { FieldDistributionChart } from "@/shared/components/chart";
import { Button } from "@/shared/ui/button";
import { Badge } from "@/shared/ui/badge";
import { Card } from "@/shared/ui/card";
import { AnalyticType } from "@fesmu/contract/analytics/enum/analytic.enum_pb";
import type { Analytic } from "@fesmu/contract/analytics/entity/analytic.entity_pb";

import { ANALYTIC_TYPE_OPTIONS, analyticTypeLabel, useAnalyticReport } from "./analytic-report.fn";
import {
  groupByCategory,
  plural,
  summarizeAnalytic,
  summarizeField,
  type FieldSummary,
} from "./analytic-report.stats";

const formatDay = (date?: Date): string =>
  date
    ? date.toLocaleDateString("ru-RU", {
        day: "numeric",
        month: "long",
        year: "numeric",
      })
    : "—";

const formatIsoDay = (value: string): string => {
  if (!value) return "без границы";
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime()) ? "без границы" : formatDay(date);
};

const fieldHeadline = (summary: FieldSummary): string => {
  switch (summary.def.kind) {
    case "rating":
      return summary.average ? `${summary.average} / 5` : "Н/Д";
    case "bool":
      if (summary.def.key === "hasSoap")
        return `Нет мыла: ${Number((100 - summary.truePercent).toFixed(1))}%`;
      return `${Number(summary.truePercent.toFixed(1))}%`;
    case "enum":
    case "enumList":
      return summary.buckets[0]?.label ?? "Н/Д";
    case "text":
      return `${summary.answered} отв.`;
    default:
      return "—";
  }
};

const FieldStatCard: FC<{ summary: FieldSummary }> = ({ summary }) => (
  <div className="min-w-0 rounded-xl bg-muted p-3 tabular-nums">
    <p className="wrap-anywhere text-sm font-medium text-muted-foreground">{summary.def.label}</p>
    <p className="mt-1 text-lg font-semibold">{fieldHeadline(summary)}</p>
    <p className="text-xs text-muted-foreground">заполнили: {summary.answered}</p>
  </div>
);

const analyticIcons: Partial<Record<AnalyticType, typeof ChartColumnIcon>> = {
  [AnalyticType.WORKPLACE]: BriefcaseIcon,
  [AnalyticType.LECTURE]: GraduationCapIcon,
  [AnalyticType.TOILET]: ToiletIcon,
  [AnalyticType.INFORMATION_SECURITY]: ShieldCheckIcon,
  [AnalyticType.TECHNICAL_SUPPLY]: WrenchIcon,
};

export const AnalyticDetail: FC<{
  entity: Analytic;
  /** Сводка категории: entity — слитые ответы всех объектов этого типа. */
  objectNames?: Map<string, string>;
  /** Текущий период фильтра, чтобы показывать выбранные даты, а не даты ответов. */
  dateRange?: { from: string; to: string };
}> = ({ entity, objectNames, dateRange }) => {
  const summary = useMemo(() => summarizeAnalytic(entity), [entity]);

  const metricFields = useMemo(
    () => summary.activeFields.filter((f) => f.role !== "identity"),
    [summary.activeFields],
  );

  const [activeKey, setActiveKey] = useState<string>("");
  useEffect(() => {
    setActiveKey(metricFields[0]?.key ?? "");
  }, [entity.id, metricFields]);

  const activeField = metricFields.find((f) => f.key === activeKey) ?? metricFields[0];

  const fieldSummaries = useMemo(
    () => summary.activeFields.map((def) => summarizeField(entity.ratings, def)),
    [entity.ratings, summary.activeFields],
  );

  const activeSummary = activeField
    ? fieldSummaries.find((s) => s.def.key === activeField.key)
    : undefined;

  return (
    <div className="flex flex-col gap-4">
      <Card className="p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <p className="font-heading text-lg font-semibold">{analyticShortName(entity)}</p>
            {objectNames ? (
              <p className="text-xs text-muted-foreground">
                Сводка по объектам: {objectNames.size}
              </p>
            ) : (
              entity.transcript.trim() && (
                <p className="text-xs text-muted-foreground">{entity.name}</p>
              )
            )}
          </div>
          <Badge variant="secondary">{analyticTypeLabel(entity.type)}</Badge>
        </div>
        {summary.responses > 0 && (
          <div className="mt-3">
            <p className="text-3xl font-semibold">{summary.headline}</p>
            <p className="text-xs text-muted-foreground">{summary.headlineHint}</p>
          </div>
        )}
        <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-xs text-muted-foreground">
          {objectNames ? (
            <span>Объектов: {objectNames.size}</span>
          ) : (
            <span>QR: {entity.qr.toString()}</span>
          )}
          <span>Ответов: {summary.responses}</span>

          <span>
            Период:{" "}
            {dateRange
              ? dateRange.from || dateRange.to
                ? `${formatIsoDay(dateRange.from)} — ${formatIsoDay(dateRange.to)}`
                : "за всё время"
              : `${formatDay(summary.firstAt)} — ${formatDay(summary.lastAt)}`}
          </span>
        </div>
      </Card>

      {summary.responses === 0 ? (
        <Card className="p-6 text-center text-sm text-muted-foreground">Отзывов нет</Card>
      ) : (
        <>
          <Card className="p-4">
            <p className="font-heading text-lg font-semibold">Краткая статистика по полям</p>
            <div className="portal-kpis">
              {fieldSummaries
                .filter((s) => s.def.role !== "identity")
                .map((s) => (
                  <FieldStatCard key={s.def.key} summary={s} />
                ))}
            </div>
          </Card>

          {activeField && activeSummary && (
            <Card className="p-4">
              <div className="flex flex-wrap gap-2" role="group" aria-label="Поле отчёта">
                {metricFields.map((f) => (
                  <Button
                    key={f.key}
                    type="button"
                    aria-pressed={f.key === activeField.key}
                    onClick={() => setActiveKey(f.key)}
                    variant={f.key === activeField.key ? "default" : "secondary"}
                    className="rounded-full"
                  >
                    {f.label}
                  </Button>
                ))}
              </div>

              <p className="font-heading text-lg font-semibold">{activeField.label}</p>
              <p className="mb-3 text-xs text-muted-foreground">
                {activeField.group} · заполнили {activeSummary.answered} из {summary.responses}
              </p>

              <FieldDistributionChart buckets={activeSummary.buckets} />
            </Card>
          )}
        </>
      )}
    </div>
  );
};

export const AnalyticSummaryCard: FC<{
  entity: Analytic;
  to: string;
  /** Карточка категории: вместо QR — число объектов. */
  objectsCount?: number;
  /** Показывать значения всех метрик сразу в карточке объекта. */
  showAllFields?: boolean;
}> = ({ entity, to, objectsCount, showAllFields = false }) => {
  const brief = useMemo(() => summarizeAnalytic(entity), [entity]);
  const metrics = brief.activeFields.filter((f) => f.role !== "identity");
  const fieldSummaries = useMemo(
    () => (showAllFields ? metrics.map((def) => summarizeField(entity.ratings, def)) : []),
    [showAllFields, entity.ratings, metrics],
  );
  const missingSoapCount =
    entity.type === AnalyticType.TOILET
      ? entity.ratings.filter((rating) => !rating.hasSoap).length
      : 0;
  const TypeIcon = analyticIcons[entity.type] ?? ChartColumnIcon;

  return (
    <div className="portal-action-card flex min-w-0 flex-col gap-3 rounded-2xl border bg-card p-4 tabular-nums transition-colors">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-muted text-brand">
          <TypeIcon className="size-5" aria-hidden="true" />
        </span>
        <p
          className="min-w-0 flex-auto basis-36 wrap-anywhere text-lg font-semibold leading-tight"
          title={entity.name}
        >
          {analyticShortName(entity)}
        </p>
        <Badge variant="secondary">
          {objectsCount !== undefined
            ? `${objectsCount} ${plural(objectsCount, "объект", "объекта", "объектов")}`
            : analyticTypeLabel(entity.type)}
        </Badge>
      </div>

      {entity.type === AnalyticType.TOILET && missingSoapCount > 0 && (
        <Badge variant="destructive" className="w-fit py-1 text-left">
          ⚠ Нет мыла: {missingSoapCount} {plural(missingSoapCount, "ответ", "ответа", "ответов")}
        </Badge>
      )}

      <div className="flex flex-wrap items-baseline gap-2">
        <span className="text-2xl font-semibold">{brief.headline}</span>
        <span className="text-xs text-muted-foreground">
          {brief.responses} {plural(brief.responses, "ответ", "ответа", "ответов")}
        </span>
      </div>
      <p className="text-sm text-muted-foreground">{brief.headlineHint}</p>
      {showAllFields && fieldSummaries.length > 0 && (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-2">
          {fieldSummaries.map((summary) => (
            <div key={summary.def.key} className="min-w-0 rounded-xl bg-muted p-3">
              <p className="wrap-anywhere text-sm text-muted-foreground" title={summary.def.label}>
                {summary.def.label}
              </p>
              <p className="mt-1 break-words text-sm font-semibold">
                {summary.answered ? fieldHeadline(summary) : "Нет данных"}
              </p>
              {summary.def.kind !== "bool" && (
                <p className="mt-0.5 text-xs text-muted-foreground">Ответили: {summary.answered}</p>
              )}
            </div>
          ))}
        </div>
      )}
      <div className="mt-auto flex flex-col gap-2">
        {objectsCount === undefined && (
          <p className="text-xs text-muted-foreground">QR {entity.qr.toString()}</p>
        )}
        <Button asChild variant="outline" className="w-full rounded-full text-brand">
          <Link to={to}>
            Подробнее<span className="sr-only"> · {analyticShortName(entity)}</span>
          </Link>
        </Button>
      </div>
    </div>
  );
};

export const AnalyticReportComponent: FC = () => {
  const report = useAnalyticReport();
  const categories = useMemo(() => groupByCategory(report.list), [report.list]);
  const withPeriod = (path: string) =>
    report.periodSearch ? `${path}?${report.periodSearch}` : path;
  const invalidDateRange = Boolean(
    report.dateFrom && report.dateTo && report.dateFrom > report.dateTo,
  );
  const hasFilters = Boolean(
    report.search ||
    report.type !== "all" ||
    report.dateFrom !== report.defaultDateFrom ||
    report.dateTo !== report.defaultDateTo,
  );

  return (
    <CommonWrapper title="Дашборд аналитики">
      <CommonFilter className="mb-4">
        <label className="flex min-w-0 flex-auto basis-52 flex-col gap-1">
          <span className="text-xs font-medium text-muted-foreground">Название</span>
          <CommonSearchInput
            value={report.search}
            onChange={report.setSearch}
            placeholder="Поиск по названию"
            className="w-full [&_input]:w-full"
          />
        </label>
        <CommonFilterSelect
          label="Тип"
          value={report.type === "all" ? undefined : String(report.type)}
          onChange={(value) =>
            report.setType(
              value === undefined || value === "all" ? "all" : (Number(value) as AnalyticType),
            )
          }
          allLabel="Все типы"
          options={ANALYTIC_TYPE_OPTIONS.map((option) => ({
            value: String(option.value),
            label: option.label,
          }))}
        />
        <CommonFilterDateRange
          label="Период"
          from={report.dateFrom || undefined}
          to={report.dateTo || undefined}
          onChange={({ from, to }) => {
            report.setDateRange(from ?? "", to ?? "");
          }}
        />
        {hasFilters && (
          <Button
            variant="ghost"
            type="button"
            onClick={() => {
              report.setSearch("");
              report.setType("all");
              report.setDateRange(report.defaultDateFrom, report.defaultDateTo);
            }}
          >
            Сбросить
          </Button>
        )}
      </CommonFilter>
      {invalidDateRange && (
        <p role="alert" className="mb-4 text-sm text-destructive">
          Начало периода должно быть раньше окончания.
        </p>
      )}

      {report.error && report.list.length > 0 && (
        <p role="status" className="mb-4 rounded-xl bg-muted p-3 text-warning">
          Загружена только часть данных.{" "}
          <Button variant="link" onClick={report.retry}>
            Повторить
          </Button>
        </p>
      )}
      <CommonControlState
        isLoading={report.loading}
        isError={report.error && !report.list.length}
        empty={
          <p className="rounded-xl bg-muted p-4">
            {hasFilters
              ? "По выбранным условиям ничего не найдено."
              : "Объектов аналитики пока нет."}
          </p>
        }
        isEmpty={report.empty}
        error={<CommonServiceError service="аналитики" onRetry={report.retry} />}
      >
        <div className="portal-kpis">
          {categories.map((group) => (
            <AnalyticSummaryCard
              key={group.type}
              entity={group.merged}
              objectsCount={group.objects.length}
              showAllFields
              to={withPeriod(ROUTE.ANALYTICS.REPORT_CATEGORY.replace(":type", String(group.type)))}
            />
          ))}
        </div>
      </CommonControlState>
    </CommonWrapper>
  );
};
