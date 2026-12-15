import type { CatalogCategory } from "./testing-filters";
import {
  type StudentSession,
  type AttemptResult,
  type TestSession,
  TestType,
  ExamKind,
  AttemptStatus,
  SessionMode,
} from "./test.api";
import { useTestingLanguage, localizedDateTime, localizedQuestionCount } from "./testing-i18n";
import { useState, useEffect } from "react";
import {
  studentSessionShouldDisplay,
  timestampDate,
  gradeTitle,
  sessionWindowState,
  disciplineTitle,
} from "./testing.utils";
import { TestingLanguageSelect } from "./testing-language-select.ui";
import { CheckCircle2, ArrowLeft, ChevronRight } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { EmptyPanel, SessionTimeBlock } from "./testing-shared.ui";
import { Card } from "@/shared/ui/card";
import { educationCourseTitle } from "@/features/campus/widgets/education/education.catalog";

export function StudentSessions({
  category,
  sessions,
  busy,
  result,
  gradeLabel,
  onStart,
}: {
  category: CatalogCategory;
  sessions: StudentSession[];
  busy: boolean;
  result: AttemptResult | null;
  gradeLabel: string;
  onStart: (sessionId: bigint) => void;
}) {
  const { language, setLanguage, t } = useTestingLanguage();
  const [now, setNow] = useState(() => new Date());
  const [pendingSession, setPendingSession] = useState<TestSession | null>(null);
  const [rulesAccepted, setRulesAccepted] = useState(false);
  const [showFullHistory, setShowFullHistory] = useState(false);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(timer);
  }, []);
  const requestStart = (session: TestSession) => {
    setPendingSession(session);
    setRulesAccepted(false);
  };
  const confirmStart = () => {
    if (!pendingSession || !rulesAccepted || busy) return;
    onStart(pendingSession.id);
    setPendingSession(null);
  };
  const available = sessions.filter((item) => studentSessionShouldDisplay(item, now));
  const completedExam = sessions
    .filter(
      (item) =>
        item.session?.type === TestType.EXAM &&
        item.session.examKind !== ExamKind.GIA &&
        item.attemptStatus === AttemptStatus.COMPLETED,
    )
    .sort(
      (a, b) =>
        (timestampDate(b.completedAt)?.getTime() ?? 0) -
        (timestampDate(a.completedAt)?.getTime() ?? 0),
    );
  const completedGia = sessions
    .filter(
      (item) =>
        item.session?.type === TestType.EXAM &&
        item.session.examKind === ExamKind.GIA &&
        item.attemptStatus === AttemptStatus.COMPLETED,
    )
    .sort(
      (a, b) =>
        (timestampDate(b.completedAt)?.getTime() ?? 0) -
        (timestampDate(a.completedAt)?.getTime() ?? 0),
    );
  const completed =
    category === "gia"
      ? completedGia
      : category === "exam"
        ? completedExam
        : category === "all"
          ? [...completedExam, ...completedGia].sort(
              (a, b) =>
                (timestampDate(b.completedAt)?.getTime() ?? 0) -
                (timestampDate(a.completedAt)?.getTime() ?? 0),
            )
          : [];
  const current = available.filter((item) => item.session?.type === TestType.CURRENT);
  const exam = available.filter(
    (item) => item.session?.type === TestType.EXAM && item.session.examKind !== ExamKind.GIA,
  );
  const gia = available.filter(
    (item) => item.session?.type === TestType.EXAM && item.session.examKind === ExamKind.GIA,
  );
  const historyTitle =
    category === "gia" ? t("giaHistory") : category === "exam" ? t("examHistory") : t("allHistory");
  const emptyDescription =
    category === "current"
      ? t("currentEmpty")
      : category === "gia"
        ? t("giaEmpty")
        : category === "exam"
          ? t("examEmpty")
          : t("allExamEmpty");
  const resultTitle =
    category === "current"
      ? t("currentCompleted")
      : category === "gia"
        ? t("giaCompleted")
        : t("examCompleted");

  return (
    <div className="space-y-5">
      <div className="flex justify-end">
        <TestingLanguageSelect language={language} setLanguage={setLanguage} />
      </div>
      {result && (
        <div
          className="flex items-center gap-3 rounded-2xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950 px-4 py-3"
          role="status"
        >
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-card text-emerald-700 dark:text-emerald-300">
            <CheckCircle2 aria-hidden="true" className="size-5" />
          </span>
          <div>
            <p className="m-0 text-sm font-semibold text-emerald-900 dark:text-emerald-200">
              {resultTitle} · {t("resultPublished")}
            </p>
            <p className="mb-0 mt-0.5 text-sm text-emerald-800 dark:text-emerald-200">
              {t("resultScore")
                .replace("{correct}", String(result.correctCount))
                .replace("{total}", String(result.totalCount))
                .replace("{score}", String(Math.round(result.scorePercent)))}
              {gradeLabel ? " · " + t("grade") + ": " + gradeLabel : ""}
            </p>
          </div>
        </div>
      )}
      {showFullHistory ? (
        <section className="space-y-3" aria-label={historyTitle}>
          <header className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="m-0 text-xl font-semibold text-foreground">{historyTitle}</h2>
              <p className="mb-0 mt-1 text-sm text-muted-foreground">
                {category === "gia"
                  ? t("finishedGia")
                  : category === "exam"
                    ? t("finishedExams")
                    : t("finishedExamsAndGia")}
              </p>
            </div>
            <Button
              className="shrink-0 gap-2"
              type="button"
              variant="outline"
              onClick={() => setShowFullHistory(false)}
            >
              <ArrowLeft aria-hidden="true" className="size-4" />
              {t("backToTests")}
            </Button>
          </header>
          {completed.length ? (
            <StudentHistoryJournal sessions={completed} />
          ) : (
            <EmptyPanel
              title={t("noHistory")}
              description={category === "gia" ? t("noFinishedGia") : t("noFinishedExams")}
            />
          )}
        </section>
      ) : (
        <>
          {category !== "current" && completedExam.length > 0 && (
            <StudentExamOverview
              title={t("myExams")}
              sessions={completedExam}
              onViewHistory={() => setShowFullHistory(true)}
            />
          )}
          {category !== "current" && completedGia.length > 0 && (
            <StudentExamOverview
              title={t("myGiaResults")}
              sessions={completedGia}
              onViewHistory={() => setShowFullHistory(true)}
            />
          )}
          {available.length === 0 && completed.length === 0 ? (
            <EmptyPanel title={t("noAvailable")} description={emptyDescription} />
          ) : (
            <>
              {gia.length > 0 && (
                <StudentSessionGroup
                  title={t("gia")}
                  sessions={gia}
                  busy={busy}
                  now={now}
                  onStart={requestStart}
                />
              )}
              {exam.length > 0 && (
                <StudentSessionGroup
                  title={t("exams")}
                  sessions={exam}
                  busy={busy}
                  now={now}
                  onStart={requestStart}
                />
              )}
              {current.length > 0 && (
                <StudentSessionGroup
                  title={t("current")}
                  sessions={current}
                  busy={busy}
                  now={now}
                  onStart={requestStart}
                />
              )}
            </>
          )}
        </>
      )}
      {pendingSession && (
        <div
          className="fixed inset-0 z-50 overflow-y-auto bg-slate-950/50 p-3 backdrop-blur-[2px] sm:grid sm:place-items-center sm:p-6"
          role="presentation"
        >
          <section
            aria-labelledby="test-rules-title"
            aria-modal="true"
            className="mx-auto my-0 flex max-h-[calc(100dvh-1.5rem)] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-white/60 bg-card shadow-[0_24px_80px_-24px_rgba(15,23,42,0.55)] sm:my-auto sm:max-h-[calc(100dvh-3rem)]"
            role="dialog"
          >
            <div
              aria-hidden="true"
              className="h-1 shrink-0 bg-gradient-to-r from-blue-700 via-indigo-500 to-violet-500"
            />
            <header className="shrink-0 border-b border-border bg-gradient-to-b from-slate-50/80 to-white px-5 py-5 sm:px-7 sm:py-6">
              <p className="m-0 text-xs font-semibold uppercase tracking-[0.14em] text-blue-700 dark:text-blue-300">
                {t("beforeStart")}
              </p>
              <h2
                className="mb-0 mt-1.5 text-2xl font-semibold tracking-tight text-foreground"
                id="test-rules-title"
              >
                {t("rules")}
              </h2>
              <p className="mb-0 mt-1.5 text-sm font-medium text-muted-foreground">
                {pendingSession.testTitle}
              </p>
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-7 sm:py-6">
              <ul className="m-0 list-none space-y-3 p-0">
                <li className="flex items-start gap-3 rounded-2xl border border-blue-100 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950 px-4 py-3.5 text-sm font-medium leading-6 text-foreground">
                  <span
                    aria-hidden="true"
                    className="mt-2 size-2 shrink-0 rounded-full bg-blue-600"
                  />
                  <span>
                    {t("testDuration")}{" "}
                    <strong className="font-semibold text-foreground">
                      {pendingSession.durationMinutes}
                    </strong>{" "}
                    {t("minutes")}
                  </span>
                </li>
                <li className="rounded-2xl border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950 p-4 text-sm leading-6 text-foreground sm:p-5">
                  <p className="m-0 border-l-2 border-amber-400 pl-3.5">{t("rulesInstruction")}</p>
                </li>
              </ul>
              <label
                className={
                  "mt-4 flex cursor-pointer items-center gap-4 rounded-2xl border px-4 py-4 transition-colors " +
                  (rulesAccepted
                    ? "border-blue-300 dark:border-blue-800 bg-blue-50 dark:bg-blue-950 shadow-sm"
                    : "border-border bg-card hover:border-border hover:bg-muted")
                }
              >
                <span className="min-w-0 flex-1 text-sm font-medium leading-6 text-foreground">
                  {t("rulesAgree")}
                </span>
                <input
                  aria-checked={rulesAccepted}
                  checked={rulesAccepted}
                  className="peer sr-only"
                  onChange={(event) => setRulesAccepted(event.target.checked)}
                  role="switch"
                  type="checkbox"
                />
                <span
                  aria-hidden="true"
                  className={
                    "relative h-6 w-11 shrink-0 rounded-full transition-colors after:absolute after:left-0.5 after:top-0.5 after:size-5 after:rounded-full after:bg-white after:shadow after:transition-transform peer-focus-visible:ring-2 peer-focus-visible:ring-blue-500 peer-focus-visible:ring-offset-2 " +
                    (rulesAccepted ? "bg-blue-700 after:translate-x-5" : "bg-secondary")
                  }
                />
              </label>
            </div>
            <div className="flex shrink-0 flex-col gap-2 border-t border-border bg-muted px-5 py-4 sm:flex-row sm:justify-end sm:px-7">
              <Button
                className="h-11 rounded-xl px-5"
                disabled={busy}
                onClick={() => setPendingSession(null)}
                type="button"
                variant="outline"
              >
                {t("cancel")}
              </Button>
              <Button
                className="h-11 rounded-xl bg-blue-700 px-5 text-white shadow-sm hover:bg-blue-800"
                disabled={!rulesAccepted || busy}
                onClick={confirmStart}
                type="button"
              >
                {busy ? t("starting") : t("start")}
              </Button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

function StudentHistoryJournal({ sessions }: { sessions: StudentSession[] }) {
  const { language, t } = useTestingLanguage();
  const rows = sessions.flatMap((item) => (item.session ? [{ item, session: item.session }] : []));
  const resultLabel = (item: StudentSession, session: TestSession) =>
    item.result
      ? Math.round(item.result.scorePercent) +
        "% · " +
        gradeTitle(item.result.scorePercent, session)
      : session.showResult
        ? t("waitApproval")
        : t("completed");
  const resultClass = (item: StudentSession) =>
    item.result
      ? "bg-emerald-50 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-200"
      : item.session?.showResult
        ? "bg-amber-50 dark:bg-amber-950 text-amber-800 dark:text-amber-200"
        : "bg-muted text-muted-foreground";
  return (
    <Card className="overflow-hidden p-0">
      <div className="hidden overflow-x-auto sm:block">
        <table aria-label={t("testHistory")} className="w-full min-w-[680px] text-left text-sm">
          <thead>
            <tr className="border-b border-border bg-muted text-xs font-semibold text-muted-foreground">
              <th className="px-4 py-3">{t("date")}</th>
              <th className="px-4 py-3">{t("testName")}</th>
              <th className="px-4 py-3">{t("testing")}</th>
              <th className="px-4 py-3">{t("status")}</th>
              <th className="px-4 py-3">{t("score")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ item, session }) => (
              <tr className="border-b border-border last:border-0" key={session.id.toString()}>
                <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">
                  {localizedDateTime(timestampDate(item.completedAt), language)}
                </td>
                <td className="px-4 py-3 font-medium text-foreground">{session.testTitle}</td>
                <td className="px-4 py-3">
                  <span
                    className={
                      "inline-flex rounded-full px-2.5 py-1 text-xs font-medium " +
                      (session.examKind === ExamKind.GIA
                        ? "bg-violet-50 dark:bg-violet-950 text-violet-800 dark:text-violet-200"
                        : "bg-blue-50 dark:bg-blue-950 text-blue-800 dark:text-blue-200")
                    }
                  >
                    {session.examKind === ExamKind.GIA ? t("gia") : t("exams")}
                  </span>
                </td>
                <td className="px-4 py-3">
                  <span
                    className={
                      "inline-flex rounded-full px-2.5 py-1 text-xs font-medium " +
                      resultClass(item)
                    }
                  >
                    {item.result
                      ? t("resultPublished")
                      : item.session?.showResult
                        ? t("waitApproval")
                        : t("completed")}
                  </span>
                </td>
                <td className="px-4 py-3 font-semibold tabular-nums text-foreground">
                  {resultLabel(item, session)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="space-y-2 p-3 sm:hidden">
        {rows.map(({ item, session }) => (
          <article
            className="rounded-xl border border-border bg-card p-3"
            key={session.id.toString()}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="m-0 break-words text-sm font-semibold text-foreground">
                  {session.testTitle}
                </h3>
                <p className="mb-0 mt-1 text-xs text-muted-foreground">
                  {localizedDateTime(timestampDate(item.completedAt), language)}
                </p>
              </div>
              <span
                className={
                  "shrink-0 rounded-full px-2 py-1 text-[11px] font-medium " +
                  (session.examKind === ExamKind.GIA
                    ? "bg-violet-50 dark:bg-violet-950 text-violet-800 dark:text-violet-200"
                    : "bg-blue-50 dark:bg-blue-950 text-blue-800 dark:text-blue-200")
                }
              >
                {session.examKind === ExamKind.GIA ? t("gia") : t("exams")}
              </span>
            </div>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2">
              <span
                className={"rounded-full px-2 py-1 text-[11px] font-medium " + resultClass(item)}
              >
                {item.result
                  ? t("resultPublished")
                  : item.session?.showResult
                    ? t("waitApproval")
                    : t("completed")}
              </span>
              <strong className="text-sm text-foreground">{resultLabel(item, session)}</strong>
            </div>
          </article>
        ))}
      </div>
    </Card>
  );
}

function StudentExamOverview({
  title,
  sessions,
  onViewHistory,
}: {
  title: string;
  sessions: StudentSession[];
  onViewHistory: () => void;
}) {
  const { language, t } = useTestingLanguage();
  const published = sessions.flatMap((item) => (item.result ? [item.result] : []));
  const average = published.length
    ? Math.round(published.reduce((total, item) => total + item.scorePercent, 0) / published.length)
    : null;
  return (
    <Card className="gap-3 p-3.5 sm:p-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="m-0 text-lg font-semibold text-foreground">{title}</h2>
          <p className="mb-0 mt-0.5 text-sm text-muted-foreground">{t("finishedExamsAndGia")}</p>
        </div>
        <Button className="shrink-0 gap-2" type="button" variant="outline" onClick={onViewHistory}>
          {t("allHistoryButton")}
          <ChevronRight aria-hidden="true" className="size-4" />
        </Button>
      </header>
      <div className="grid gap-x-6 gap-y-2 border-y border-border py-2 sm:grid-cols-3">
        <p className="m-0 text-xs text-muted-foreground">
          {t("completedTests")}{" "}
          <strong className="ml-1 text-sm text-foreground">{sessions.length}</strong>
        </p>
        <p className="m-0 text-xs text-muted-foreground">
          {t("publishedResults")}{" "}
          <strong className="ml-1 text-sm text-foreground">{published.length}</strong>
        </p>
        <p className="m-0 text-xs text-muted-foreground">
          {t("averageResult")}{" "}
          <strong className="ml-1 text-sm text-foreground">
            {average === null ? "—" : average + "%"}
          </strong>
        </p>
      </div>
      <div className="space-y-1.5" aria-label={t("recentTests")}>
        {sessions.slice(0, 2).map((item) => {
          const session = item.session;
          if (!session) return null;
          return (
            <div
              className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border py-2 last:border-0"
              key={session.id.toString()}
            >
              <div className="min-w-0">
                <p className="m-0 truncate text-sm font-medium text-foreground">
                  {session.testTitle}
                </p>
                <p className="mb-0 mt-0.5 text-xs text-muted-foreground">
                  {session.examKind === ExamKind.GIA ? t("gia") : t("exams")}
                  {timestampDate(item.completedAt)
                    ? " · " + localizedDateTime(timestampDate(item.completedAt), language)
                    : ""}
                </p>
              </div>
              <span
                className={
                  "shrink-0 rounded-full px-2.5 py-1 text-xs font-medium " +
                  (item.result ? "bg-emerald-50 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-200" : "bg-amber-50 dark:bg-amber-950 text-amber-800 dark:text-amber-200")
                }
              >
                {item.result
                  ? Math.round(item.result.scorePercent) +
                    "% · " +
                    gradeTitle(item.result.scorePercent, session)
                  : session.showResult
                    ? t("resultWaiting")
                    : t("noPublishedResult")}
              </span>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

function StudentSessionGroup({
  title,
  sessions,
  busy,
  now,
  onStart,
}: {
  title: string;
  sessions: StudentSession[];
  busy: boolean;
  now: Date;
  onStart: (session: TestSession) => void;
}) {
  const { language, t } = useTestingLanguage();
  return (
    <section aria-label={title} className="space-y-2.5">
      <h2 className="m-0 text-lg font-semibold text-foreground">{title}</h2>
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {sessions.map((item) => {
          const session = item.session;
          if (!session) return null;
          const completed = item.attemptStatus === AttemptStatus.COMPLETED;
          const expired = item.attemptStatus === AttemptStatus.EXPIRED;
          const inProgress = item.attemptStatus === AttemptStatus.IN_PROGRESS;
          const availability = sessionWindowState(session, now);
          const completedTitle =
            session.type === TestType.CURRENT
              ? t("currentCompleted")
              : session.examKind === ExamKind.GIA
                ? t("giaCompleted")
                : t("examCompleted");
          return (
            <Card className="gap-2.5 p-3 shadow-none sm:p-3.5" key={session.id.toString()}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="m-0 break-words text-sm font-semibold text-foreground">
                    {session.testTitle}
                  </h3>
                  <p className="mb-0 mt-1 text-xs text-muted-foreground">
                    {disciplineTitle(session.discipline, session.subject)} ·{" "}
                    {educationCourseTitle(session.course)}
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap justify-end gap-1">
                  <span className="rounded-full bg-blue-50 dark:bg-blue-950 px-2 py-1 text-[11px] text-blue-700 dark:text-blue-300">
                    {session.mode === SessionMode.SUPERVISED ? t("supervised") : t("independent")}
                  </span>
                  {completed && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 dark:bg-emerald-950 px-2 py-1 text-[11px] font-semibold text-emerald-800 dark:text-emerald-200">
                      <CheckCircle2 aria-hidden="true" className="size-3.5" />
                      {session.examKind === ExamKind.GIA ? t("passedGia") : t("passedExam")}
                    </span>
                  )}
                </div>
              </div>
              {session.mode === SessionMode.SUPERVISED && (
                <div className="grid grid-cols-2 gap-1.5">
                  <SessionTimeBlock
                    label={t("opens")}
                    value={localizedDateTime(timestampDate(session.opensAt), language)}
                  />
                  <SessionTimeBlock
                    label={t("closes")}
                    value={localizedDateTime(timestampDate(session.closesAt), language)}
                  />
                </div>
              )}
              <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                <span>{localizedQuestionCount(session.questionCount, language)}</span>
                <span>
                  {session.durationMinutes} {t("minutesPerAttempt")}
                </span>
                {session.type === TestType.EXAM && <span>{t("oneAttempt")}</span>}
              </div>
              {completed ? (
                <div
                  className={
                    "flex items-start gap-2.5 rounded-xl border px-3 py-2.5 " +
                    (item.result
                      ? "border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950 text-emerald-900 dark:text-emerald-200"
                      : "border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950 text-blue-900 dark:text-blue-200")
                  }
                >
                  <CheckCircle2
                    aria-hidden="true"
                    className={
                      "mt-0.5 size-4 shrink-0 " +
                      (item.result ? "text-emerald-700 dark:text-emerald-300" : "text-blue-700 dark:text-blue-300")
                    }
                  />
                  <div className="min-w-0">
                    <p className="m-0 text-sm font-semibold">{completedTitle}</p>
                    {item.result ? (
                      <p className="mb-0 mt-0.5 text-xs">
                        {t("result")}: {item.result.correctCount} {t("of")} {item.result.totalCount}{" "}
                        · {Math.round(item.result.scorePercent)}% · {t("grade")}:{" "}
                        {gradeTitle(item.result.scorePercent, session)}
                      </p>
                    ) : session.showResult ? (
                      <p className="mb-0 mt-0.5 text-xs">{t("resultWaiting")}</p>
                    ) : (
                      <p className="mb-0 mt-0.5 text-xs">{t("resultHidden")}</p>
                    )}
                  </div>
                </div>
              ) : expired ? (
                <p className="m-0 rounded-lg bg-amber-50 dark:bg-amber-950 px-3 py-2 text-sm text-amber-800 dark:text-amber-200">
                  {t("attemptExpired")}
                </p>
              ) : inProgress ? (
                <Button
                  className="w-full bg-blue-700 text-white hover:bg-blue-800"
                  disabled={busy}
                  onClick={() => onStart(session)}
                >
                  {t("continue")}
                </Button>
              ) : availability === "scheduled" ? (
                <p className="m-0 rounded-lg bg-blue-50 dark:bg-blue-950 px-3 py-2 text-xs text-blue-800 dark:text-blue-200">
                  {t("opens")} {localizedDateTime(timestampDate(session.opensAt), language)}
                </p>
              ) : availability === "finished" || availability === "closed" ? (
                <p className="m-0 rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
                  {t("windowClosed")}
                </p>
              ) : (
                <Button
                  className="w-full bg-blue-700 text-white hover:bg-blue-800"
                  disabled={busy}
                  onClick={() => onStart(session)}
                >
                  {t("start")}
                </Button>
              )}
            </Card>
          );
        })}
      </div>
    </section>
  );
}
