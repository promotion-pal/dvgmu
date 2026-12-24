import { useEffect, useMemo, useState, type FormEvent } from "react";
import { AttemptStatus, TestType, fetchSessionStatistics } from "./test.api";
import type { SessionStatistics, TestSession } from "./test.api";
import { Card } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { KPI } from "./test-common.ui";
import { useTestingLanguage } from "./testing-i18n";
import { formatSessionDate, sessionDate, testCategoryTitle } from "./testing.utils";

type AnalyticsRow = { session: TestSession; statistics: SessionStatistics; passed: number; failed: number };
type QuestionRow = { id: string; prompt: string; section: string; attempts: number; correct: number; sessions: number };
type Filters = { type: TestType | "all"; from: string; to: string };

function localDateInput(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function TestGlobalAnalytics({ sessions }: { sessions: TestSession[] }) {
  const { tr } = useTestingLanguage();
  const defaultFrom = new Date();
  defaultFrom.setDate(defaultFrom.getDate() - 30);
  const [draft, setDraft] = useState<Filters>({ type: "all", from: localDateInput(defaultFrom), to: localDateInput(new Date()) });
  const [filters, setFilters] = useState<Filters>({ type: "all", from: localDateInput(defaultFrom), to: localDateInput(new Date()) });
  const [rows, setRows] = useState<AnalyticsRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [failedLoads, setFailedLoads] = useState(0);
  const [error, setError] = useState("");

  const matchingSessions = useMemo(() => sessions.filter((session) => {
    if (filters.type !== "all" && session.type !== filters.type) return false;
    const date = sessionDate(session);
    if (!date) return !filters.from && !filters.to;
    const day = localDateInput(date);
    return (!filters.from || day >= filters.from) && (!filters.to || day <= filters.to);
  }), [filters, sessions]);

  useEffect(() => {
    let active = true;
    setRows([]);
    setProgress(0);
    setFailedLoads(0);
    setError("");
    if (!matchingSessions.length) {
      setLoading(false);
      return () => { active = false; };
    }
    setLoading(true);
    void (async () => {
      const loaded: AnalyticsRow[] = [];
      let failures = 0;
      for (let index = 0; index < matchingSessions.length; index += 5) {
        const batch = matchingSessions.slice(index, index + 5);
        const results = await Promise.all(batch.map(async (session) => {
          try {
            const statistics = await fetchSessionStatistics(session.id);
            const completed = statistics.attempts.filter((attempt) => attempt.status === AttemptStatus.COMPLETED);
            return {
              session,
              statistics,
              passed: completed.filter((attempt) => attempt.scorePercent >= session.satisfactoryFromPercent).length,
              failed: completed.filter((attempt) => attempt.scorePercent < session.satisfactoryFromPercent).length,
            } satisfies AnalyticsRow;
          } catch {
            failures += 1;
            return null;
          }
        }));
        if (!active) return;
        loaded.push(...results.filter((result): result is AnalyticsRow => result !== null));
        setRows([...loaded]);
        setProgress(Math.min(index + batch.length, matchingSessions.length));
        setFailedLoads(failures);
      }
      if (active) setLoading(false);
    })().catch((cause: unknown) => {
      if (active) {
        setError(cause instanceof Error ? cause.message : "Не удалось загрузить аналитику.");
        setLoading(false);
      }
    });
    return () => { active = false; };
  }, [matchingSessions]);

  const summary = useMemo(() => {
    const completed = rows.reduce((total, row) => total + row.statistics.completedCount, 0);
    const passed = rows.reduce((total, row) => total + row.passed, 0);
    const failed = rows.reduce((total, row) => total + row.failed, 0);
    const started = rows.reduce((total, row) => total + row.statistics.startedCount, 0);
    const questionCount = rows.reduce((total, row) => total + row.session.questionCount, 0);
    const weightedScore = rows.reduce((total, row) => total + row.statistics.averageScorePercent * row.statistics.completedCount, 0);
    return { completed, passed, failed, started, unfinished: Math.max(0, started - completed), questionCount, average: completed ? Math.round(weightedScore / completed) : 0 };
  }, [rows]);

  const questions = useMemo(() => {
    const aggregate = new Map<string, QuestionRow>();
    for (const row of rows) for (const question of row.statistics.questionAnalysis) {
      const id = question.questionId.toString();
      const item = aggregate.get(id) ?? { id, prompt: question.prompt, section: question.section, attempts: 0, correct: 0, sessions: 0 };
      item.attempts += question.attemptCount;
      item.correct += question.correctCount;
      item.sessions += 1;
      aggregate.set(id, item);
    }
    return [...aggregate.values()].filter((item) => item.attempts > 0)
      .sort((a, b) => a.correct / a.attempts - b.correct / b.attempts).slice(0, 20);
  }, [rows]);

  function applyFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFilters(draft);
  }

  return <div className="space-y-3">
    <Card className="space-y-3 p-4">
      <header><h2 className="m-0 text-lg font-semibold text-slate-900">{tr("Общая аналитика тестирования")}</h2><p className="mb-0 mt-1 text-sm text-slate-500">{tr("Результаты сессий и сложные вопросы за выбранный период.")}</p></header>
      <form className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-4" onSubmit={applyFilters}>
        <label className="block text-sm font-medium text-slate-600">{tr("Вид теста")}
          <select className="mt-1 h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-800" value={draft.type} onChange={(event) => setDraft((current) => ({ ...current, type: event.target.value === "all" ? "all" : Number(event.target.value) as TestType }))}>
            <option value="all">{tr("Все виды")}</option><option value={TestType.CURRENT}>{tr(testCategoryTitle(TestType.CURRENT))}</option><option value={TestType.EXAM}>{tr(testCategoryTitle(TestType.EXAM))}</option><option value={TestType.PRE_EXAM}>{tr(testCategoryTitle(TestType.PRE_EXAM))}</option><option value={TestType.GIA}>{tr(testCategoryTitle(TestType.GIA))}</option>
          </select>
        </label>
        <label className="block text-sm font-medium text-slate-600">{tr("С даты")}
          <input className="mt-1 h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-800" type="date" value={draft.from} onChange={(event) => setDraft((current) => ({ ...current, from: event.target.value }))} />
        </label>
        <label className="block text-sm font-medium text-slate-600">{tr("По дату")}
          <input className="mt-1 h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-800" type="date" value={draft.to} onChange={(event) => setDraft((current) => ({ ...current, to: event.target.value }))} />
        </label>
        <Button type="submit" disabled={loading}>{loading ? tr("Загружаю…") : tr("Показать")}</Button>
      </form>
    </Card>

    {loading && <p className="m-0 text-sm text-slate-500" role="status">{tr`Загружено сессий: ${progress} из ${matchingSessions.length}`}</p>}
    {error && <p className="m-0 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{tr(error)}</p>}
    {failedLoads > 0 && <p className="m-0 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">{tr`Не удалось получить статистику по ${failedLoads} сессиям.`}</p>}
    {!loading && matchingSessions.length === 0 && <p className="m-0 rounded-lg bg-slate-50 px-4 py-6 text-center text-sm text-slate-500">{tr("За выбранный период сессий нет.")}</p>}

    {rows.length > 0 && <>
      <div className="testing-kpis">
        <KPI label={tr("Сессий")} value={String(rows.length)} />
        <KPI label={tr("Начали тестирование")} value={String(summary.started)} />
        <KPI label={tr("Завершили тестирование")} value={String(summary.completed)} />
        <KPI label={tr("Не завершили")} value={String(summary.unfinished)} />
        <KPI label={tr("Сдали")} value={String(summary.passed)} />
        <KPI label={tr("Не сдали")} value={String(summary.failed)} />
        <KPI label={tr("Средний результат")} value={`${summary.average}%`} />
        <KPI label={tr("Вопросов в сессиях")} value={String(summary.questionCount)} />
      </div>

      <Card className="overflow-hidden p-0">
        <header className="border-b border-slate-100 px-4 py-3"><h3 className="m-0 text-base font-semibold text-slate-900">{tr("Результаты по сессиям")}</h3></header>
        <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-left text-sm">
          <thead><tr className="border-b border-slate-100 text-xs font-semibold uppercase text-slate-500"><th className="px-4 py-3">{tr("Дата")}</th><th className="px-4 py-3">{tr("Вид теста")}</th><th className="px-4 py-3">{tr("Тест")}</th><th className="px-4 py-3">{tr("Начали")}</th><th className="px-4 py-3">{tr("Завершили")}</th><th className="px-4 py-3">{tr("Не завершили")}</th><th className="px-4 py-3">{tr("Сдали")}</th><th className="px-4 py-3">{tr("Не сдали")}</th><th className="px-4 py-3">{tr("Средний результат")}</th></tr></thead>
          <tbody>{[...rows].sort((a, b) => (sessionDate(b.session)?.getTime() ?? 0) - (sessionDate(a.session)?.getTime() ?? 0)).map((row) => {
            const date = sessionDate(row.session);
            return <tr className="border-b border-slate-50 last:border-0" key={row.session.id.toString()}>
              <td className="px-4 py-3">{date ? formatSessionDate(date) : "—"}</td><td className="px-4 py-3">{tr(testCategoryTitle(row.session.type))}</td><td className="px-4 py-3 font-medium">{row.session.testTitle}</td>
              <td className="px-4 py-3">{row.statistics.startedCount}</td><td className="px-4 py-3">{row.statistics.completedCount}</td><td className="px-4 py-3">{Math.max(0, row.statistics.startedCount - row.statistics.completedCount)}</td><td className="px-4 py-3 text-emerald-700">{row.passed}</td><td className="px-4 py-3 text-rose-700">{row.failed}</td><td className="px-4 py-3">{Math.round(row.statistics.averageScorePercent)}%</td>
            </tr>;
          })}</tbody>
        </table></div>
      </Card>

      <Card className="overflow-hidden p-0">
        <header className="border-b border-slate-100 px-4 py-3"><h3 className="m-0 text-base font-semibold text-slate-900">{tr("Статистика по вопросам")}</h3><p className="mb-0 mt-1 text-sm text-slate-500">{tr("Показаны вопросы с наименьшей долей правильных ответов.")}</p></header>
        {questions.length ? <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-left text-sm">
          <thead><tr className="border-b border-slate-100 text-xs font-semibold uppercase text-slate-500"><th className="px-4 py-3">{tr("Вопрос")}</th><th className="px-4 py-3">{tr("Раздел")}</th><th className="px-4 py-3">{tr("Ответов")}</th><th className="px-4 py-3">{tr("Правильно")}</th><th className="px-4 py-3">{tr("Сессий")}</th></tr></thead>
          <tbody>{questions.map((question) => <tr className="border-b border-slate-50 last:border-0" key={question.id}><td className="max-w-xl px-4 py-3">{question.prompt}</td><td className="px-4 py-3">{question.section || "—"}</td><td className="px-4 py-3">{question.attempts}</td><td className="px-4 py-3">{Math.round(question.correct / question.attempts * 100)}% ({question.correct}/{question.attempts})</td><td className="px-4 py-3">{question.sessions}</td></tr>)}</tbody>
        </table></div> : <p className="m-0 px-4 py-5 text-sm text-slate-500">{tr("Нет данных по ответам на вопросы за выбранный период.")}</p>}
      </Card>
    </>}
  </div>;
}
