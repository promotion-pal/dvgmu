import { useMemo, useState } from "react";
import {
  Activity,
  BarChart3,
  ClipboardList,
  MessageSquareText,
  RefreshCw,
  Search,
} from "lucide-react";
import {
  AnalyticType,
  type InformationSecurityInfoType,
  type InformationSecurityOs,
  InformationSecurityResource,
  type AnalyticType as AnalyticTypeValue,
} from "@fesmu/contract/analytics/enum/analytic.enum_pb";
import type { Analytic, AnalyticRating } from "@fesmu/contract/analytics/entity/analytic.entity_pb";
import { Card } from "@/shared/ui/card";
import {
  CommonWrapper,
  CommonWrapperTitle,
} from "@/features/campus/shared/components/common-wrapper";
import { ENABLED_ANALYTIC_TYPES } from "@/widgets/analytic";
import { useAnalytics } from "@/features/campus/widgets/analytics";

const typeInfo: Record<number, { label: string; short: string; color: string }> = {
  [AnalyticType.TOILET]: { label: "Санузлы", short: "Санузлы", color: "bg-sky-50 dark:bg-sky-950 text-sky-700 dark:text-sky-300" },
  [AnalyticType.LECTURE]: {
    label: "Лекционные залы",
    short: "Залы",
    color: "bg-violet-50 dark:bg-violet-950 text-violet-700 dark:text-violet-300",
  },
  [AnalyticType.WORKPLACE]: {
    label: "Рабочее пространство",
    short: "Рабочие места",
    color: "bg-blue-50 dark:bg-blue-950 text-blue-700 dark:text-blue-300",
  },
  [AnalyticType.INFORMATION_SECURITY]: {
    label: "Информационная безопасность",
    short: "ИБ",
    color: "bg-rose-50 dark:bg-rose-950 text-rose-700 dark:text-rose-300",
  },
  [AnalyticType.TECHNICAL_SUPPLY]: {
    label: "Техническое снабжение",
    short: "Снабжение",
    color: "bg-amber-50 dark:bg-amber-950 text-amber-800 dark:text-amber-200",
  },
};

const filters = [
  { value: "all", label: "Все" },
  ...ENABLED_ANALYTIC_TYPES.map((type) => ({ value: String(type), label: typeInfo[type].short })),
];

export function AnalyticsPage() {
  const { analytics, loading, error, refetch } = useAnalytics();
  const [activeType, setActiveType] = useState("all");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [datePreset, setDatePreset] = useState<"all" | "today" | "week" | "custom">("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  const datedAnalytics = useMemo(() => {
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() / 1000;
    const todayEnd =
      new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() / 1000 - 1;
    const from =
      datePreset === "today"
        ? todayStart
        : datePreset === "week"
          ? todayStart - 6 * 86400
          : datePreset === "custom" && dateFrom
            ? new Date(`${dateFrom}T00:00:00`).getTime() / 1000
            : null;
    const to =
      datePreset === "today"
        ? todayEnd
        : datePreset === "week"
          ? todayEnd
          : datePreset === "custom" && dateTo
            ? new Date(`${dateTo}T23:59:59`).getTime() / 1000
            : null;
    return analytics.map((item) => ({
      ...item,
      ratings: item.ratings.filter((rating) => {
        if (from === null && to === null) return true;
        if (!rating.createdAt) return false;
        const timestamp = Number(rating.createdAt.seconds);
        return (from === null || timestamp >= from) && (to === null || timestamp <= to);
      }),
    }));
  }, [analytics, datePreset, dateFrom, dateTo]);

  const filtered = useMemo(
    () =>
      datedAnalytics
        .filter((item) => activeType === "all" || String(item.type) === activeType)
        .filter((item) =>
          `${item.name} ${item.transcript} ${item.qr}`
            .toLocaleLowerCase("ru")
            .includes(search.trim().toLocaleLowerCase("ru")),
        ),
    [datedAnalytics, activeType, search],
  );
  const selected =
    filtered.find((item) => item.id.toString() === selectedId) ?? filtered[0] ?? null;
  const totalRatings = datedAnalytics.reduce((total, item) => total + item.ratings.length, 0);
  const activeSurveys = datedAnalytics.filter((item) => item.ratings.length > 0).length;
  const problemResponses = datedAnalytics.reduce(
    (total, item) =>
      total + item.ratings.filter((rating) => getIssueLabels(rating, item.type).length > 0).length,
    0,
  );
  const typeSummaries = ENABLED_ANALYTIC_TYPES.map((type) => {
    const info = typeInfo[type];
    const forms = datedAnalytics.filter((item) => item.type === type);
    const ratings = forms.flatMap((item) => item.ratings);
    const issueResponses = ratings.filter(
      (rating) => getIssueLabels(rating, type).length > 0,
    ).length;
    return {
      type,
      ...info,
      formCount: forms.length,
      ratings,
      average: getRatingsAverage(ratings, type),
      metrics: getRatingBreakdown(ratings, type),
      issueResponses,
      issueSummary: getIssueSummary(type),
    };
  });

  return (
    <CommonWrapper>
      <CommonWrapperTitle
        title="Аналитика"
        actions={
          <button
            onClick={() => void refetch()}
            type="button"
            disabled={loading}
            className="inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-border bg-card px-3.5 text-sm font-medium text-foreground shadow-sm transition hover:bg-muted disabled:opacity-60"
          >
            <RefreshCw aria-hidden="true" className={`size-4 ${loading ? "animate-spin" : ""}`} />
            Обновить данные
          </button>
        }
      />

      <section
        className="grid gap-3"
        style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 16rem), 1fr))" }}
        aria-label="Сводка по опросам"
      >
        <SummaryCard
          icon={ClipboardList}
          label="Всего анкет"
          value={loading ? "—" : String(analytics.length)}
          tone="blue"
        />
        <SummaryCard
          icon={MessageSquareText}
          label="Получено ответов"
          value={loading ? "—" : String(totalRatings)}
          tone="violet"
        />
        <SummaryCard
          icon={Activity}
          label="Анкет с ответами"
          value={loading ? "—" : `${activeSurveys} из ${analytics.length}`}
          tone="emerald"
        />
        <SummaryCard
          icon={Activity}
          label="Ответов с проблемами / сигналами"
          value={loading ? "—" : String(problemResponses)}
          tone="rose"
        />
      </section>

      <section
        className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 sm:flex-row sm:items-center sm:justify-between"
        aria-label="Период ответов"
      >
        <div>
          <h2 className="m-0 text-sm font-semibold text-foreground">Период ответов</h2>
          <p className="mb-0 mt-1 text-xs text-muted-foreground">
            Сводки и список учитывают дату получения ответа.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {[
            ["all", "Весь период"],
            ["today", "Сегодня"],
            ["week", "7 дней"],
            ["custom", "Свои даты"],
          ].map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => setDatePreset(value as typeof datePreset)}
              aria-pressed={datePreset === value}
              className={`rounded-full px-3 py-1.5 text-xs font-medium ${datePreset === value ? "bg-slate-900 text-white" : "bg-muted text-muted-foreground hover:bg-secondary"}`}
            >
              {label}
            </button>
          ))}
          {datePreset === "custom" && (
            <>
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                С{" "}
                <input
                  type="date"
                  value={dateFrom}
                  max={dateTo || undefined}
                  onChange={(event) => setDateFrom(event.target.value)}
                  className="rounded-lg border border-border px-2 py-1.5 text-sm text-foreground"
                />
              </label>
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                До{" "}
                <input
                  type="date"
                  value={dateTo}
                  min={dateFrom || undefined}
                  onChange={(event) => setDateTo(event.target.value)}
                  className="rounded-lg border border-border px-2 py-1.5 text-sm text-foreground"
                />
              </label>
            </>
          )}
        </div>
      </section>

      <section aria-labelledby="analytics-directions-title">
        <div className="mb-3">
          <h2 id="analytics-directions-title" className="m-0 text-lg font-semibold text-foreground">
            Итоги по разделам
          </h2>
          <p className="mb-0 mt-1 text-sm text-muted-foreground">
            Общие результаты всех анкет раздела за выбранный период.
          </p>
        </div>
        <div className="grid items-start gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {typeSummaries.map((summary) => (
            <Card key={summary.type} className="min-w-0 gap-0 p-4 sm:p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="m-0 text-base font-semibold text-foreground">{summary.label}</h3>
                  <p className="mb-0 mt-1 text-xs text-muted-foreground">
                    {summary.formCount} анкет · {summary.ratings.length} ответов
                  </p>
                </div>
                <span
                  className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-medium ${summary.color}`}
                >
                  {summary.short}
                </span>
              </div>
              {summary.ratings.length > 0 && (
                <>
                  <div className="mt-4 grid gap-2 sm:grid-cols-2">
                    <div className="min-w-0 rounded-xl border border-border bg-muted p-3">
                      <div className="flex items-center justify-between gap-2">
                        <p className="m-0 text-xs text-muted-foreground">Средняя оценка</p>
                        {summary.average === null ? (
                          <span className="text-xs text-muted-foreground">—</span>
                        ) : (
                          <span
                            className={`shrink-0 rounded-full px-2 py-0.5 text-sm font-semibold ring-1 ring-inset ${averageTone(summary.average)}`}
                          >
                            {summary.average.toFixed(1)} / 5
                          </span>
                        )}
                      </div>
                      <div
                        className="mt-3 h-1.5 overflow-hidden rounded-full bg-secondary"
                        role="progressbar"
                        aria-label="Средняя оценка по шкале от 1 до 5"
                        aria-valuemin={0}
                        aria-valuemax={5}
                        aria-valuenow={summary.average ?? 0}
                      >
                        <div
                          className={`h-full rounded-full ${summary.average === null ? "bg-secondary" : summary.average <= 2 ? "bg-rose-500" : summary.average <= 3 ? "bg-amber-500" : "bg-emerald-500"}`}
                          style={{
                            width: `${summary.average === null ? 0 : Math.min(100, Math.max(0, (summary.average / 5) * 100))}%`,
                          }}
                        />
                      </div>
                    </div>
                    <div className="min-w-0 rounded-xl border border-border bg-muted p-3">
                      <div className="flex items-center justify-between gap-2">
                        <p className="m-0 text-xs text-muted-foreground">{summary.issueSummary.title}</p>
                        <span className="shrink-0 text-sm font-semibold text-rose-700 dark:text-rose-300">
                          {summary.issueResponses}{" "}
                          <span className="font-normal text-muted-foreground">
                            / {summary.ratings.length}
                          </span>
                        </span>
                      </div>
                      <div
                        className="mt-3 h-1.5 overflow-hidden rounded-full bg-secondary"
                        role="progressbar"
                        aria-label="Доля проблемных ответов"
                        aria-valuemin={0}
                        aria-valuemax={summary.ratings.length}
                        aria-valuenow={summary.issueResponses}
                      >
                        <div
                          className="h-full rounded-full bg-rose-500"
                          style={{
                            width: `${summary.ratings.length ? Math.min(100, (summary.issueResponses / summary.ratings.length) * 100) : 0}%`,
                          }}
                        />
                      </div>
                    </div>
                  </div>
                  {summary.metrics.length > 0 && (
                    <div className="mt-4 border-t border-border pt-3">
                      <h4 className="m-0 text-xs font-semibold text-foreground">
                        Оценки по каждому пункту
                      </h4>
                      <dl className="mb-0 mt-2 grid gap-2 sm:grid-cols-2">
                        {summary.metrics.map((metric) => (
                          <div
                            key={metric.label}
                            className="flex min-w-0 items-center justify-between gap-2 rounded-lg bg-muted px-2.5 py-2"
                          >
                            <dt className="min-w-0 text-xs text-muted-foreground">{metric.label}</dt>
                            <dd className="mb-0 shrink-0 text-right">
                              <span
                                className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ring-inset ${metric.tone}`}
                              >
                                {metric.value}
                              </span>
                              <span className="mt-0.5 block text-[10px] text-muted-foreground">
                                {metric.detail}
                              </span>
                            </dd>
                          </div>
                        ))}
                      </dl>
                    </div>
                  )}
                  <p className="mb-0 mt-3 border-t border-border pt-3 text-xs leading-5 text-muted-foreground">
                    {summary.issueSummary.description}
                  </p>
                </>
              )}
            </Card>
          ))}
        </div>
      </section>

      <section className="grid min-w-0 gap-4 xl:grid-cols-[minmax(280px,0.8fr)_minmax(0,1.7fr)]">
        <Card className="min-w-0 overflow-hidden p-0">
          <div className="border-b border-border p-4 sm:p-5">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="m-0 text-base font-semibold text-foreground">Опросы</h2>
              <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-medium text-muted-foreground">
                {filtered.length}
              </span>
            </div>
            <label className="flex h-10 items-center gap-2 rounded-lg border border-border bg-muted px-3 focus-within:border-blue-400 focus-within:bg-card">
              <Search aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Название, корпус или QR"
                className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
                aria-label="Поиск по опросам"
              />
            </label>
            <div
              className="hide-scrollbar mt-3 flex gap-1.5 overflow-x-auto pb-1"
              aria-label="Фильтр по типу опроса"
            >
              {filters.map((filter) => (
                <button
                  key={filter.value}
                  onClick={() => setActiveType(filter.value)}
                  type="button"
                  className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-medium transition ${activeType === filter.value ? "bg-slate-900 text-white" : "bg-muted text-muted-foreground hover:bg-secondary"}`}
                >
                  {filter.label}
                </button>
              ))}
            </div>
          </div>

          {error ? (
            <div className="p-5">
              <p className="m-0 text-sm text-red-700 dark:text-red-300" role="alert">
                Не удалось загрузить опросы. Проверьте соединение с Analytics.
              </p>
              <button
                onClick={() => void refetch()}
                type="button"
                className="mt-3 rounded-md px-2 py-1 text-sm font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950"
              >
                Повторить
              </button>
            </div>
          ) : loading ? (
            <div className="space-y-3 p-4" aria-label="Загрузка опросов">
              {[0, 1, 2].map((item) => (
                <div key={item} className="h-[76px] animate-pulse rounded-lg bg-muted" />
              ))}
            </div>
          ) : filtered.length === 0 ? (
            <p className="px-5 py-8 text-center text-sm text-muted-foreground">
              {analytics.length ? "По этому фильтру ничего не найдено." : "Опросы пока не созданы."}
            </p>
          ) : (
            <ul className="m-0 max-h-[600px] list-none divide-y divide-border overflow-y-auto p-0">
              {filtered.map((analytic) => (
                <SurveyListItem
                  key={analytic.id.toString()}
                  analytic={analytic}
                  active={selected?.id === analytic.id}
                  onSelect={() => setSelectedId(analytic.id.toString())}
                />
              ))}
            </ul>
          )}
        </Card>

        <div className="min-w-0 space-y-4">
          {selected ? (
            <SurveyDetails analytic={selected} />
          ) : (
            <Card className="grid min-h-72 place-items-center p-6 text-center">
              <div>
                <span className="mx-auto grid size-12 place-items-center rounded-2xl bg-muted text-muted-foreground">
                  <BarChart3 className="size-5" />
                </span>
                <h2 className="mb-1 mt-4 text-base font-semibold text-foreground">Выберите опрос</h2>
                <p className="m-0 text-sm text-muted-foreground">
                  Здесь появится сводка и ответы респондентов.
                </p>
              </div>
            </Card>
          )}
        </div>
      </section>
    </CommonWrapper>
  );
}

function SurveyListItem({
  analytic,
  active,
  onSelect,
}: {
  analytic: Analytic;
  active: boolean;
  onSelect: () => void;
}) {
  const type = typeInfo[analytic.type] ?? {
    label: "Опрос",
    short: "Опрос",
    color: "bg-muted text-muted-foreground",
  };
  const average = getSurveyAverage(analytic);
  const issueCount = analytic.ratings.filter(
    (rating) => getIssueLabels(rating, analytic.type).length > 0,
  ).length;
  const issueLabel =
    analytic.type === AnalyticType.TECHNICAL_SUPPLY
      ? "нехваток"
      : analytic.type === AnalyticType.INFORMATION_SECURITY
        ? "сигналов"
        : "проблем";
  return (
    <li>
      <button
        onClick={onSelect}
        type="button"
        aria-pressed={active}
        className={`flex w-full items-start gap-3 px-4 py-3.5 text-left transition hover:bg-muted ${active ? "bg-blue-50/70 dark:bg-blue-950" : "bg-card"}`}
      >
        <span
          className={`mt-0.5 grid size-9 shrink-0 place-items-center rounded-lg text-xs font-semibold ${type.color}`}
        >
          {type.short.slice(0, 2).toUpperCase()}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-foreground">
            {analytic.name || "Без названия"}
          </span>
          <span className="mt-1 block truncate text-xs text-muted-foreground">
            QR {analytic.qr.toString()} · {type.label}
          </span>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1">
          <span className="rounded-full bg-muted px-2 py-1 text-xs text-muted-foreground">
            {analytic.ratings.length} отв.
          </span>
          {analytic.ratings.length > 0 && (
            <span
              className={`rounded-full px-2 py-1 text-[10px] font-semibold ${average === null ? "bg-rose-50 dark:bg-rose-950 text-rose-700 dark:text-rose-300" : averageTone(average)}`}
            >
              {average === null
                ? `${issueCount} ${issueLabel}`
                : `${average.toFixed(1)} / 5 · ${issueCount} ${issueLabel}`}
            </span>
          )}
        </span>
      </button>
    </li>
  );
}

function SurveyDetails({ analytic }: { analytic: Analytic }) {
  const type = typeInfo[analytic.type] ?? {
    label: "Опрос",
    short: "Опрос",
    color: "bg-muted text-muted-foreground",
  };
  const dated = analytic.ratings.filter((rating) => rating.createdAt);
  const firstTimestamp = dated.reduce<bigint | null>(
    (oldest, rating) =>
      oldest === null || rating.createdAt!.seconds < oldest ? rating.createdAt!.seconds : oldest,
    null,
  );
  const lastTimestamp = dated.reduce<bigint | null>(
    (newest, rating) =>
      newest === null || rating.createdAt!.seconds > newest ? rating.createdAt!.seconds : newest,
    null,
  );
  const average = getSurveyAverage(analytic);
  const issueResponses = analytic.ratings.filter(
    (rating) => getIssueLabels(rating, analytic.type).length > 0,
  ).length;
  const issueSummary = getIssueSummary(analytic.type);

  return (
    <>
      <Card className="gap-0 overflow-hidden p-0">
        <div className="border-b border-border p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${type.color}`}>
                  {type.label}
                </span>
                <span className="rounded-full bg-muted px-2.5 py-1 text-xs text-muted-foreground">
                  QR {analytic.qr.toString()}
                </span>
              </div>
              <h2 className="m-0 text-xl font-semibold tracking-tight text-foreground">
                {analytic.name}
              </h2>
              {analytic.transcript && (
                <p className="mb-0 mt-2 whitespace-pre-wrap text-sm leading-6 text-muted-foreground">
                  {analytic.transcript}
                </p>
              )}
            </div>
            <span className="inline-flex shrink-0 items-baseline gap-1.5 rounded-full bg-muted px-3 py-2">
              <span className="text-xl font-semibold leading-none text-foreground">
                {analytic.ratings.length}
              </span>
              <span className="text-xs text-muted-foreground">
                {responseWord(analytic.ratings.length)}
              </span>
            </span>
          </div>
          <div className="mt-5 grid gap-3 border-t border-border pt-4 sm:grid-cols-3">
            <Meta label="Создан" value={formatTimestamp(analytic.createdAt?.seconds)} />
            <Meta
              label="Период ответов"
              value={
                firstTimestamp === null
                  ? "В выбранный период ответов нет"
                  : formatDateRange(firstTimestamp, lastTimestamp ?? firstTimestamp)
              }
            />
            <Meta
              label="Средняя оценка"
              value={average === null ? "Нет шкалы оценок" : `${average.toFixed(1)} / 5`}
              tone={average === null ? undefined : averageTone(average)}
            />
          </div>
          <div className="mt-4 rounded-xl border border-rose-100 dark:border-rose-800 bg-rose-50/60 dark:bg-rose-950 p-3">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <span className="text-sm font-medium text-foreground">{issueSummary.title}</span>
              <span className="text-base font-semibold text-rose-700 dark:text-rose-300">{issueResponses}</span>
              <span className="text-xs text-muted-foreground">из {analytic.ratings.length} ответов</span>
            </div>
            <p className="mb-0 mt-1 text-xs leading-5 text-muted-foreground">{issueSummary.description}</p>
          </div>
        </div>

        <div className="p-5 sm:p-6">
          <div className="mb-4 flex items-center justify-between gap-3">
            <div>
              <h3 className="m-0 text-base font-semibold text-foreground">Ответы</h3>
              <p className="mb-0 mt-1 text-xs text-muted-foreground">
                Последние ответы отображаются первыми
              </p>
            </div>
          </div>
          {analytic.ratings.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border bg-muted px-5 py-8 text-center">
              <MessageSquareText aria-hidden="true" className="mx-auto size-5 text-muted-foreground" />
              <p className="mb-0 mt-2 text-sm font-medium text-foreground">Пока нет ответов</p>
              <p className="mb-0 mt-1 text-xs text-muted-foreground">
                Данные появятся после прохождения опроса.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {[...analytic.ratings]
                .sort(
                  (a, b) => Number(b.createdAt?.seconds ?? 0n) - Number(a.createdAt?.seconds ?? 0n),
                )
                .map((rating) => (
                  <RatingCard key={rating.id.toString()} rating={rating} type={analytic.type} />
                ))}
            </div>
          )}
        </div>
      </Card>
    </>
  );
}

function responseWord(count: number): string {
  const lastTwo = count % 100;
  if (lastTwo >= 11 && lastTwo <= 14) return "ответов";
  const last = count % 10;
  if (last === 1) return "ответ";
  if (last >= 2 && last <= 4) return "ответа";
  return "ответов";
}

function RatingCard({ rating, type }: { rating: AnalyticRating; type: AnalyticTypeValue }) {
  const details = ratingDetails(rating, type);
  const respondent = [
    rating.respondentLastName,
    rating.respondentFirstName,
    rating.respondentMiddleName,
  ]
    .filter(Boolean)
    .join(" ");
  const context = [
    rating.respondentDepartment,
    rating.respondentOffice && `каб. ${rating.respondentOffice}`,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <article className="rounded-xl border border-border bg-card p-4 sm:p-5">
      <header className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="m-0 text-sm font-semibold text-foreground">
            {respondent || "Анонимный ответ"}
          </p>
          {context && <p className="mb-0 mt-1 text-xs text-muted-foreground">{context}</p>}
        </div>
        <time className="whitespace-nowrap text-xs text-muted-foreground">
          {formatTimestamp(rating.createdAt?.seconds)}
        </time>
      </header>
      {details.length > 0 && (
        <dl className="flex flex-wrap gap-2 border-t border-border pt-3">
          {details.map(([label, value]) => {
            const tone = ratingTone(type, label, value);
            return (
              <div
                className="flex min-w-0 items-center gap-2 rounded-lg bg-muted px-3 py-2"
                key={label}
              >
                <dt className="shrink-0 text-xs text-muted-foreground">{label}</dt>
                <dd className="mb-0 min-w-0 break-words text-sm text-foreground">
                  {tone ? (
                    <span
                      className={`inline-flex min-w-8 justify-center rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ring-inset ${tone}`}
                    >
                      {value}
                    </span>
                  ) : (
                    value
                  )}
                </dd>
              </div>
            );
          })}
        </dl>
      )}
      {rating.comment && (
        <blockquote className="mb-0 mt-2 border-l-2 border-blue-200 dark:border-blue-800 pl-3 text-sm leading-6 text-foreground">
          {rating.comment}
        </blockquote>
      )}
      {details.length === 0 && !rating.comment && (
        <p className="mb-0 mt-2 text-sm text-muted-foreground">Дополнительных полей в ответе нет.</p>
      )}
    </article>
  );
}

function ratingTone(type: AnalyticTypeValue, label: string, value: string): string | null {
  const scoreFields: Partial<Record<AnalyticTypeValue, string[]>> = {
    [AnalyticType.TOILET]: ["Чистота", "Запах"],
    [AnalyticType.LECTURE]: ["Комфорт", "Оснащение", "Чистота"],
    [AnalyticType.WORKPLACE]: [
      "Мощность компьютера",
      "Загрузка ОС",
      "Стабильность программ",
      "Скорость сети",
      "Монитор",
      "Клавиатура и мышь",
      "Гарнитура и камера",
      "Оргтехника",
      "Мебель",
      "Организация места",
      "Условия работы",
    ],
  };
  if (!scoreFields[type]?.includes(label)) return null;
  const tones: Record<string, string> = {
    "1": "bg-red-50 dark:bg-red-950 text-red-700 dark:text-red-300 ring-red-200 dark:ring-red-800",
    "2": "bg-orange-50 dark:bg-orange-950 text-orange-700 dark:text-orange-300 ring-orange-200 dark:ring-orange-800",
    "3": "bg-amber-50 dark:bg-amber-950 text-amber-800 dark:text-amber-200 ring-amber-200 dark:ring-amber-800",
    "4": "bg-lime-50 dark:bg-lime-950 text-lime-800 dark:text-lime-200 ring-lime-200 dark:ring-lime-800",
    "5": "bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 ring-emerald-200 dark:ring-emerald-800",
  };
  return tones[value] ?? null;
}

function ratingDetails(rating: AnalyticRating, type: AnalyticTypeValue): Array<[string, string]> {
  const result: Array<[string, string]> = [];
  const add = (label: string, value: string | number | boolean, zeroIsEmpty = true) => {
    if (value === "" || (zeroIsEmpty && value === 0)) return;
    result.push([label, typeof value === "boolean" ? (value ? "Да" : "Нет") : String(value)]);
  };
  if (type === AnalyticType.TOILET) {
    add("Чистота", rating.purityRating);
    add("Запах", rating.smellRating);
    add("Туалетная бумага", rating.hasToiletPaper, false);
    add("Мыло", rating.hasSoap, false);
  } else if (type === AnalyticType.LECTURE) {
    add("Комфорт", rating.comfort);
    add("Оснащение", rating.equipment);
    add("Чистота", rating.cleanliness);
  } else if (type === AnalyticType.WORKPLACE) {
    add("Мощность компьютера", rating.workplacePcPowerRating);
    add("Загрузка ОС", rating.workplaceOsBootRating);
    add("Стабильность программ", rating.workplaceSoftwareStableRating);
    add("Скорость сети", rating.workplaceNetworkSpeedRating);
    add("Монитор", rating.workplaceMonitorRating);
    add("Клавиатура и мышь", rating.workplaceKeyboardMouseRating);
    add("Гарнитура и камера", rating.workplaceMediaDevicesRating);
    add("Оргтехника", rating.workplaceOfficeEquipmentRating);
    add("Мебель", rating.workplaceFurnitureRating);
    add("Организация места", rating.workplaceSpaceOrgRating);
    add("Условия работы", rating.workplaceEnvironmentRating);
    add("Есть интернет", rating.workplaceHasNetwork, false);
  } else if (type === AnalyticType.INFORMATION_SECURITY) {
    add("Должность", rating.informationSecurityPosition);
    add("Уровень владения ПК", rating.informationSecurityComputerProficiency);
    add("Информация", infoTypeLabel(rating.informationSecurityInfoType));
    if (rating.informationSecurityResources.length)
      add("Ресурсы", rating.informationSecurityResources.map(resourceLabel).join(", "), false);
    add("Другие ресурсы", rating.informationSecurityResourcesOther);
    add("Цель обработки ПДн", rating.informationSecurityPdnPurpose);
    add("Форма хранения", rating.informationSecurityStorageForm);
    add("Действия с ПДн", rating.informationSecurityPdnActions);
    add("Передача третьим лицам", rating.informationSecurityThirdPartyAgreements, false);
    add("Уничтожение по сроку", rating.informationSecurityPdnDestroyedAfterTerm, false);
    add("Передача в архив", rating.informationSecurityPdnToArchive, false);
    add("ОС", osLabel(rating.informationSecurityOs));
    add("Корпоративная почта", rating.informationSecurityHasCorporateEmail, false);
    add("Личное использование почты", rating.informationSecurityCorporateEmailPersonalUse, false);
  } else if (type === AnalyticType.TECHNICAL_SUPPLY) {
    add("Интернет", rating.technicalSupplyHasInternet, false);
    add("Гарнитура", rating.technicalSupplyHasHeadset, false);
    add("Рабочее место", rating.technicalSupplyHasWorkplace, false);
    add("Корпоративная почта", rating.technicalSupplyHasCorporateEmail, false);
    add("Компьютер", rating.technicalSupplyHasComputer, false);
    add("Монитор", rating.technicalSupplyHasMonitor, false);
    add("Телефон", rating.technicalSupplyHasPhone, false);
    add("Доступ к принтеру", rating.technicalSupplyHasPrinterAccess, false);
    add("Необходимое ПО", rating.technicalSupplyHasSoftware, false);
    add("Доменная учётная запись", rating.technicalSupplyHasDomainAccount, false);
  }
  return result;
}

function infoTypeLabel(value: InformationSecurityInfoType): string {
  const labels: Record<number, string> = {
    0: "Не указано",
    1: "Для служебного пользования",
    2: "Персональные данные",
    3: "ДСП и персональные данные",
    4: "Нет информации ограниченного доступа",
  };
  return labels[value] ?? String(value);
}

function osLabel(value: InformationSecurityOs): string {
  const labels: Record<number, string> = {
    0: "Не указано",
    1: "Astra Linux",
    2: "Windows",
    3: "РЭД ОС",
  };
  return labels[value] ?? String(value);
}

function resourceLabel(value: InformationSecurityResource): string {
  const labels: Partial<Record<InformationSecurityResource, string>> = {
    [InformationSecurityResource.FIS_GIA_PRIEM]: "ФИС ГИА и приёма",
    [InformationSecurityResource.ONE_C]: "1С",
    [InformationSecurityResource.ROSIMUSHCHESTVO]: "Росимущество",
    [InformationSecurityResource.ELECTRONIC_BUDGET]: "Электронный бюджет",
    [InformationSecurityResource.GIS_FRDO_SPO]: "ГИС ФРДО СПО",
    [InformationSecurityResource.FRDO_VO]: "ФРДО ВО",
    [InformationSecurityResource.SMEV]: "СМЭВ",
    [InformationSecurityResource.TRUD_ROSSII]: "Труд России",
    [InformationSecurityResource.FRMR]: "ФРМР",
    [InformationSecurityResource.FRMO]: "ФРМО",
    [InformationSecurityResource.EGISU_NIOKTR]: "ЕГИСУ НИОКТР",
    [InformationSecurityResource.MIS_MEDIALOG]: "МИС Медиалог",
    [InformationSecurityResource.SFR]: "СФР",
  };
  return labels[value] ?? String(value);
}

function getIssueSummary(type: AnalyticTypeValue): { title: string; description: string } {
  if (type === AnalyticType.TOILET)
    return {
      title: "Ответы с замечаниями",
      description: "Сигнал: чистота или запах ≤ 2, нет бумаги или мыла.",
    };
  if (type === AnalyticType.LECTURE)
    return {
      title: "Ответы с замечаниями",
      description: "Сигнал: комфорт, оборудование или чистота ≤ 2.",
    };
  if (type === AnalyticType.WORKPLACE)
    return {
      title: "Ответы с замечаниями",
      description: "Сигнал: оценка любого пункта ≤ 2 или нет интернета.",
    };
  if (type === AnalyticType.TECHNICAL_SUPPLY)
    return {
      title: "Не хватает оснащения",
      description: "Сигнал: нет компьютера, интернета или рабочего места.",
    };
  return { title: "Личное использование почты", description: "Количество ответов «Да»." };
}

function getIssueLabels(rating: AnalyticRating, type: AnalyticTypeValue): string[] {
  const issues: string[] = [];
  if (type === AnalyticType.TOILET) {
    if (rating.purityRating > 0 && rating.purityRating <= 2) issues.push("Низкая оценка чистоты");
    if (rating.smellRating > 0 && rating.smellRating <= 2) issues.push("Низкая оценка запаха");
    if (!rating.hasToiletPaper) issues.push("Нет туалетной бумаги");
    if (!rating.hasSoap) issues.push("Нет мыла");
  } else if (type === AnalyticType.LECTURE) {
    if (
      [rating.comfort, rating.equipment, rating.cleanliness].some(
        (value) => value > 0 && value <= 2,
      )
    )
      issues.push("Оценка 1–2");
  } else if (type === AnalyticType.WORKPLACE) {
    const scores = [
      rating.workplacePcPowerRating,
      rating.workplaceOsBootRating,
      rating.workplaceSoftwareStableRating,
      rating.workplaceNetworkSpeedRating,
      rating.workplaceMonitorRating,
      rating.workplaceKeyboardMouseRating,
      rating.workplaceMediaDevicesRating,
      rating.workplaceOfficeEquipmentRating,
      rating.workplaceFurnitureRating,
      rating.workplaceSpaceOrgRating,
      rating.workplaceEnvironmentRating,
    ];
    if (scores.some((value) => value > 0 && value <= 2) || !rating.workplaceHasNetwork)
      issues.push("Есть низкая оценка или нет интернета");
  } else if (type === AnalyticType.TECHNICAL_SUPPLY) {
    if (
      [
        rating.technicalSupplyHasInternet,
        rating.technicalSupplyHasHeadset,
        rating.technicalSupplyHasWorkplace,
        rating.technicalSupplyHasCorporateEmail,
        rating.technicalSupplyHasComputer,
        rating.technicalSupplyHasMonitor,
        rating.technicalSupplyHasPhone,
        rating.technicalSupplyHasPrinterAccess,
        rating.technicalSupplyHasSoftware,
        rating.technicalSupplyHasDomainAccount,
      ].some((value) => !value)
    )
      issues.push("Не хватает оснащения");
  } else if (
    type === AnalyticType.INFORMATION_SECURITY &&
    rating.informationSecurityCorporateEmailPersonalUse
  ) {
    issues.push("Личное использование корпоративной почты");
  }
  return issues;
}

type AssessmentMetric = { label: string; value: string; detail: string; tone: string };

function getRatingBreakdown(
  ratings: AnalyticRating[],
  type: AnalyticTypeValue,
): AssessmentMetric[] {
  const scoreFields: Partial<
    Record<AnalyticTypeValue, Array<[string, (rating: AnalyticRating) => number]>>
  > = {
    [AnalyticType.TOILET]: [
      ["Чистота", (rating) => rating.purityRating],
      ["Запах", (rating) => rating.smellRating],
    ],
    [AnalyticType.LECTURE]: [
      ["Комфорт в зале", (rating) => rating.comfort],
      ["Оборудование", (rating) => rating.equipment],
      ["Чистота зала", (rating) => rating.cleanliness],
    ],
    [AnalyticType.WORKPLACE]: [
      ["Мощность компьютера", (rating) => rating.workplacePcPowerRating],
      ["Время запуска компьютера", (rating) => rating.workplaceOsBootRating],
      ["Стабильность программ", (rating) => rating.workplaceSoftwareStableRating],
      ["Скорость интернета", (rating) => rating.workplaceNetworkSpeedRating],
      ["Монитор", (rating) => rating.workplaceMonitorRating],
      ["Клавиатура и мышь", (rating) => rating.workplaceKeyboardMouseRating],
      ["Наушники и камера", (rating) => rating.workplaceMediaDevicesRating],
      ["Принтер и другая техника", (rating) => rating.workplaceOfficeEquipmentRating],
      ["Мебель", (rating) => rating.workplaceFurnitureRating],
      ["Организация рабочего места", (rating) => rating.workplaceSpaceOrgRating],
      ["Условия работы", (rating) => rating.workplaceEnvironmentRating],
    ],
  };
  const metrics: AssessmentMetric[] = (scoreFields[type] ?? []).flatMap(([label, read]) => {
    const values = ratings.map(read).filter((value) => value > 0);
    if (!values.length) return [];
    const average = values.reduce((total, value) => total + value, 0) / values.length;
    return [
      {
        label,
        value: `${average.toFixed(1)} / 5`,
        detail: `${values.length} оценок`,
        tone: averageTone(average),
      },
    ];
  });

  const booleanFields: Partial<
    Record<AnalyticTypeValue, Array<[string, (rating: AnalyticRating) => boolean]>>
  > = {
    [AnalyticType.TOILET]: [
      ["Туалетная бумага есть", (rating) => rating.hasToiletPaper],
      ["Мыло есть", (rating) => rating.hasSoap],
    ],
    [AnalyticType.WORKPLACE]: [["Интернет есть", (rating) => rating.workplaceHasNetwork]],
    [AnalyticType.TECHNICAL_SUPPLY]: [
      ["Интернет есть", (rating) => rating.technicalSupplyHasInternet],
      ["Наушники есть", (rating) => rating.technicalSupplyHasHeadset],
      ["Рабочее место есть", (rating) => rating.technicalSupplyHasWorkplace],
      ["Корпоративная почта есть", (rating) => rating.technicalSupplyHasCorporateEmail],
      ["Компьютер есть", (rating) => rating.technicalSupplyHasComputer],
      ["Монитор есть", (rating) => rating.technicalSupplyHasMonitor],
      ["Телефон есть", (rating) => rating.technicalSupplyHasPhone],
      ["Доступ к принтеру есть", (rating) => rating.technicalSupplyHasPrinterAccess],
      ["Нужные программы есть", (rating) => rating.technicalSupplyHasSoftware],
      ["Учётная запись есть", (rating) => rating.technicalSupplyHasDomainAccount],
    ],
  };
  for (const [label, read] of booleanFields[type] ?? []) {
    if (!ratings.length) continue;
    const available = ratings.filter(read).length;
    const percent = Math.round((available / ratings.length) * 100);
    metrics.push({
      label,
      value: `${percent}% есть`,
      detail: `${available} из ${ratings.length} ответов`,
      tone:
        percent >= 80
          ? "bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 ring-emerald-200 dark:ring-emerald-800"
          : percent >= 50
            ? "bg-amber-50 dark:bg-amber-950 text-amber-800 dark:text-amber-200 ring-amber-200 dark:ring-amber-800"
            : "bg-red-50 dark:bg-red-950 text-red-700 dark:text-red-300 ring-red-200 dark:ring-red-800",
    });
  }
  return metrics;
}

function averageTone(average: number): string {
  if (average <= 2) return "bg-red-50 dark:bg-red-950 text-red-700 dark:text-red-300 ring-red-200 dark:ring-red-800";
  if (average <= 3) return "bg-orange-50 dark:bg-orange-950 text-orange-700 dark:text-orange-300 ring-orange-200 dark:ring-orange-800";
  if (average <= 4) return "bg-amber-50 dark:bg-amber-950 text-amber-800 dark:text-amber-200 ring-amber-200 dark:ring-amber-800";
  if (average < 4.5) return "bg-lime-50 dark:bg-lime-950 text-lime-800 dark:text-lime-200 ring-lime-200 dark:ring-lime-800";
  return "bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 ring-emerald-200 dark:ring-emerald-800";
}

function getSurveyAverage(analytic: Analytic): number | null {
  return getRatingsAverage(analytic.ratings, analytic.type);
}

function getRatingsAverage(ratings: AnalyticRating[], type: AnalyticTypeValue): number | null {
  const scores = ratings.flatMap((rating) => {
    if (type === AnalyticType.TOILET)
      return [rating.purityRating, rating.smellRating].filter((value) => value > 0);
    if (type === AnalyticType.LECTURE)
      return [rating.comfort, rating.equipment, rating.cleanliness].filter((value) => value > 0);
    if (type === AnalyticType.WORKPLACE)
      return [
        rating.workplacePcPowerRating,
        rating.workplaceOsBootRating,
        rating.workplaceSoftwareStableRating,
        rating.workplaceNetworkSpeedRating,
        rating.workplaceMonitorRating,
        rating.workplaceKeyboardMouseRating,
        rating.workplaceMediaDevicesRating,
        rating.workplaceOfficeEquipmentRating,
        rating.workplaceFurnitureRating,
        rating.workplaceSpaceOrgRating,
        rating.workplaceEnvironmentRating,
      ].filter((value) => value > 0);
    return [];
  });
  return scores.length ? scores.reduce((sum, score) => sum + score, 0) / scores.length : null;
}

function formatTimestamp(seconds?: bigint): string {
  if (seconds === undefined || seconds === 0n) return "—";
  return new Intl.DateTimeFormat("ru-RU", { dateStyle: "medium", timeStyle: "short" }).format(
    new Date(Number(seconds) * 1000),
  );
}

function formatDateRange(fromSeconds: bigint, toSeconds: bigint): string {
  return new Intl.DateTimeFormat("ru-RU", { dateStyle: "medium" }).formatRange(
    new Date(Number(fromSeconds) * 1000),
    new Date(Number(toSeconds) * 1000),
  );
}

function SummaryCard({
  icon: Icon,
  label,
  value,
  tone,
}: {
  icon: typeof ClipboardList;
  label: string;
  value: string;
  tone: "blue" | "violet" | "emerald" | "rose";
}) {
  const toneClass = {
    blue: "bg-blue-50 dark:bg-blue-950 text-blue-700 dark:text-blue-300",
    violet: "bg-violet-50 dark:bg-violet-950 text-violet-700 dark:text-violet-300",
    emerald: "bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300",
    rose: "bg-rose-50 dark:bg-rose-950 text-rose-700 dark:text-rose-300",
  }[tone];
  return (
    <Card style={{ flexDirection: "row", alignItems: "center" }} className="gap-3.5 p-4 sm:p-5">
      <span className={`grid size-10 shrink-0 place-items-center rounded-xl ${toneClass}`}>
        <Icon aria-hidden="true" className="size-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-xs text-muted-foreground">{label}</span>
        <span className="mt-0.5 block text-xl font-semibold leading-6 text-foreground">{value}</span>
      </span>
    </Card>
  );
}

function Meta({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="mb-0 mt-1 break-words text-sm font-semibold text-foreground">
        {tone ? (
          <span className={`inline-flex rounded-full px-2.5 py-1 ring-1 ring-inset ${tone}`}>
            {value}
          </span>
        ) : (
          value
        )}
      </dd>
    </div>
  );
}
