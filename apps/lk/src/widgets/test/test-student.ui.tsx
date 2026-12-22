import { installAttemptGuard, watchAttemptFocus } from "./attempt-guard";
import { isExamTestType } from "./testing.utils";
import { bytesToDataURL } from "./testing.utils";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { ArrowLeft, CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, Clock3 } from "lucide-react";
import { AttemptStatus, SessionMode, TestType } from "./test.api";
import type { Attempt, AttemptResult, StudentSession, TestSession } from "./test.api";
import { educationCourseTitle } from "@/widgets/education/education.catalog";
import { Button } from "@/shared/ui/button";
import { Card } from "@/shared/ui/card";
import { localizedDateTime, localizedQuestionCount, useTestingLanguage } from "@/widgets/test/testing-i18n";
import type { CatalogCategory } from "./testing.types";
import { EmptyPanel } from "./test-common.ui";
import { disciplineTitle, errorMessage, formatRemaining, gradeTitle, remainingSeconds, sessionWindowState, studentSessionShouldDisplay, timestampDate } from "./testing.utils";
import { SessionTimeBlock } from "./test-sessions.ui";
import "./test-runner.css";

export function StudentSessions({ category, sessions, historySessions = sessions, includePreExam = false, busy, result, gradeLabel, onStart }: { category: CatalogCategory; sessions: StudentSession[]; historySessions?: StudentSession[]; includePreExam?: boolean; busy: boolean; result: AttemptResult | null; gradeLabel: string; onStart: (sessionId: bigint) => void }) {
  const { t, tr } = useTestingLanguage();
  const [now, setNow] = useState(() => new Date());
  const [pendingSession, setPendingSession] = useState<TestSession | null>(null);
  const [rulesAccepted, setRulesAccepted] = useState(false);
  const [showFullHistory, setShowFullHistory] = useState(false);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(timer);
  }, []);
  const requestStart = (session: TestSession) => { setPendingSession(session); setRulesAccepted(false); };
  const confirmStart = () => {
    if (!pendingSession || !rulesAccepted || busy) return;
    onStart(pendingSession.id);
    setPendingSession(null);
  };
  const visible = sessions.filter((item) => {
    const session = item.session;
    if (!session) return false;
    if (session.type === TestType.PRE_EXAM) return includePreExam && (category === "all" || category === "exam");
    if (category === "current") return session.type === TestType.CURRENT;
    if (category === "gia") return session.type === TestType.GIA;
    if (category === "exam") return session.type === TestType.EXAM;
    return isExamTestType(session.type);
  });
  const available = visible.filter((item) => studentSessionShouldDisplay(item, now));
  const completedCurrent = historySessions.filter((item) => item.session?.type === TestType.CURRENT && item.attemptStatus === AttemptStatus.COMPLETED).sort((a, b) => (timestampDate(b.completedAt)?.getTime() ?? 0) - (timestampDate(a.completedAt)?.getTime() ?? 0));
  const completed = category === "current" || category === "all" ? completedCurrent : [];
  const current = available.filter((item) => item.session?.type === TestType.CURRENT);
  const exam = available.filter((item) => item.session?.type === TestType.EXAM);
  const preExam = available.filter((item) => item.session?.type === TestType.PRE_EXAM);
  const gia = available.filter((item) => isExamTestType(item.session?.type) && item.session.type === TestType.GIA);
  const historyTitle = category === "current" ? t("currentHistory") : category === "gia" ? t("giaHistory") : category === "exam" ? t("examHistory") : t("allHistory");
  const historyDescription = category === "current" ? t("finishedCurrent") : category === "gia" ? t("finishedGia") : category === "exam" ? t("finishedExams") : t("finishedExamsAndGia");
  const emptyHistoryDescription = category === "current" ? t("noFinishedCurrent") : category === "gia" ? t("noFinishedGia") : t("noFinishedExams");
  const emptyDescription = category === "current" ? t("currentEmpty") : category === "gia" ? t("giaEmpty") : category === "exam" ? t("examEmpty") : t("allExamEmpty");
  const resultTitle = category === "current" ? t("currentCompleted") : category === "gia" ? t("giaCompleted") : t("examCompleted");

  return <div className="space-y-5">
    {result && (category === "current" || category === "all") && <div className="flex items-center gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3" role="status"><span className="grid size-9 shrink-0 place-items-center rounded-full bg-white text-emerald-700"><CheckCircle2 aria-hidden="true" className="size-5" /></span><div><p className="m-0 text-sm font-semibold text-emerald-900">{resultTitle} · {t("resultPublished")}</p><p className="mb-0 mt-0.5 text-sm text-emerald-800">{t("resultScore").replace("{correct}", String(result.correctCount)).replace("{total}", String(result.totalCount)).replace("{score}", String(Math.round(result.scorePercent)))}{gradeLabel ? " · " + t("grade") + ": " + tr(gradeLabel) : ""}</p></div></div>}
    {showFullHistory ? <section className="space-y-3" aria-label={historyTitle}>
      <header className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="m-0 text-xl font-semibold text-slate-900">{historyTitle}</h2><p className="mb-0 mt-1 text-sm text-slate-500">{historyDescription}</p></div><Button className="shrink-0 gap-2" type="button" variant="outline" onClick={() => setShowFullHistory(false)}><ArrowLeft aria-hidden="true" className="size-4" />{t("backToTests")}</Button></header>
      {completed.length ? <StudentHistoryJournal sessions={completed} /> : <EmptyPanel title={t("noHistory")} description={emptyHistoryDescription} />}
    </section> : <>
      {completedCurrent.length > 0 && (category === "current" || category === "all") && <StudentExamOverview title={t("myCurrentResults")} description={t("finishedCurrent")} sessions={completedCurrent} onViewHistory={() => setShowFullHistory(true)} />}
      {available.length === 0 && completed.length === 0 ? <EmptyPanel title={t("noAvailable")} description={emptyDescription} /> : <>
        {gia.length > 0 && <StudentSessionGroup title={t("gia")} sessions={gia} busy={busy} now={now} onStart={requestStart} />}
        {exam.length > 0 && <StudentSessionGroup title={t("exams")} sessions={exam} busy={busy} now={now} onStart={requestStart} />}
        {preExam.length > 0 && <StudentSessionGroup title={tr("Предэкзаменационное тестирование")} sessions={preExam} busy={busy} now={now} onStart={requestStart} />}
        {current.length > 0 && <StudentSessionGroup title={t("current")} sessions={current} busy={busy} now={now} onStart={requestStart} />}
      </>}
    </>}
    {pendingSession && <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-950/50 p-3 backdrop-blur-[2px] sm:grid sm:place-items-center sm:p-6" role="presentation">
      <section aria-labelledby="test-rules-title" aria-modal="true" className="mx-auto my-0 flex max-h-[calc(100dvh-1.5rem)] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-white/60 bg-white shadow-[0_24px_80px_-24px_rgba(15,23,42,0.55)] sm:my-auto sm:max-h-[calc(100dvh-3rem)]" role="dialog">
        <div aria-hidden="true" className="h-1 shrink-0 bg-gradient-to-r from-blue-700 via-indigo-500 to-violet-500" />
        <header className="shrink-0 border-b border-slate-100 bg-gradient-to-b from-slate-50/80 to-white px-5 py-5 sm:px-7 sm:py-6"><p className="m-0 text-xs font-semibold uppercase tracking-[0.14em] text-blue-700">{t("beforeStart")}</p><h2 className="mb-0 mt-1.5 text-2xl font-semibold tracking-tight text-slate-950" id="test-rules-title">{pendingSession.testTitle}</h2><p className="mb-0 mt-1.5 text-sm font-medium text-slate-500">{t("rules")}</p></header>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-7 sm:py-6"><ul className="m-0 list-none space-y-3 p-0">
          <li className="flex items-start gap-3 rounded-2xl border border-blue-100 bg-blue-50/70 px-4 py-3.5 text-sm font-medium leading-6 text-slate-700"><span aria-hidden="true" className="mt-2 size-2 shrink-0 rounded-full bg-blue-600" /><span>{t("testDuration")} <strong className="font-semibold text-slate-950">{pendingSession.durationMinutes}</strong> {t("minutes")}</span></li>
          <li className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 text-sm leading-6 text-slate-700 sm:p-5"><p className="m-0 border-l-2 border-amber-400 pl-3.5">{t("rulesInstruction")}</p><p className="mb-0 mt-2 pl-3.5 font-semibold">{t("rulesScreenshot")}</p></li>
          <li className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm leading-6 text-slate-700">{t(pendingSession.type === TestType.CURRENT ? "rulesCurrentLeave" : "rulesTimedLeave")}</li>
        </ul>
        <label className={"mt-4 flex cursor-pointer items-center gap-4 rounded-2xl border px-4 py-4 transition-colors " + (rulesAccepted ? "border-blue-300 bg-blue-50 shadow-sm" : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50")}><span className="min-w-0 flex-1 text-sm font-medium leading-6 text-slate-800">{t("rulesAgree")}</span><input aria-checked={rulesAccepted} checked={rulesAccepted} className="peer sr-only" onChange={(event) => setRulesAccepted(event.target.checked)} role="switch" type="checkbox" /><span aria-hidden="true" className={"relative h-6 w-11 shrink-0 rounded-full transition-colors after:absolute after:left-0.5 after:top-0.5 after:size-5 after:rounded-full after:bg-white after:shadow after:transition-transform peer-focus-visible:ring-2 peer-focus-visible:ring-blue-500 peer-focus-visible:ring-offset-2 " + (rulesAccepted ? "bg-blue-700 after:translate-x-5" : "bg-slate-300")} /></label></div>
        <div className="flex shrink-0 flex-col gap-2 border-t border-slate-100 bg-slate-50/70 px-5 py-4 sm:flex-row sm:justify-end sm:px-7"><Button className="h-11 rounded-xl px-5" disabled={busy} onClick={() => setPendingSession(null)} type="button" variant="outline">{t("cancel")}</Button><Button className="h-11 rounded-xl bg-blue-700 px-5 text-white shadow-sm hover:bg-blue-800" disabled={!rulesAccepted || busy} onClick={confirmStart} type="button">{busy ? t("starting") : t("start")}</Button></div>
      </section>
    </div>}
  </div>;
}

function StudentHistoryJournal({ sessions }: { sessions: StudentSession[] }) {
  const { language, t, tr } = useTestingLanguage();
  const rows = sessions.flatMap((item) => item.session ? [{ item, session: item.session }] : []);
  const resultLabel = (item: StudentSession, session: TestSession) => session.type === TestType.CURRENT && item.result ? Math.round(item.result.scorePercent) + "% · " + tr(gradeTitle(item.result.scorePercent, session)) : t("completed");
  const resultClass = (item: StudentSession) => item.session?.type === TestType.CURRENT && item.result ? "bg-emerald-50 text-emerald-800" : "bg-slate-100 text-slate-600";
  return <Card className="overflow-hidden p-0">
    <div className="hidden overflow-x-auto sm:block"><table aria-label={t("testHistory")} className="w-full min-w-[680px] text-left text-sm"><thead><tr className="border-b border-slate-100 bg-slate-50 text-xs font-semibold text-slate-500"><th className="px-4 py-3">{t("date")}</th><th className="px-4 py-3">{t("testName")}</th><th className="px-4 py-3">{t("testing")}</th><th className="px-4 py-3">{t("status")}</th><th className="px-4 py-3">{t("score")}</th></tr></thead><tbody>
      {rows.map(({ item, session }) => <tr className="border-b border-slate-50 last:border-0" key={session.id.toString()}><td className="whitespace-nowrap px-4 py-3 text-slate-600">{localizedDateTime(timestampDate(item.completedAt), language)}</td><td className="px-4 py-3 font-medium text-slate-900">{session.testTitle}</td><td className="px-4 py-3"><span className={"inline-flex rounded-full px-2.5 py-1 text-xs font-medium " + (session.type === TestType.GIA ? "bg-violet-50 text-violet-800" : "bg-blue-50 text-blue-800")}>{session.type === TestType.GIA ? t("gia") : session.type === TestType.CURRENT ? t("current") : t("exams")}</span></td><td className="px-4 py-3"><span className={"inline-flex rounded-full px-2.5 py-1 text-xs font-medium " + resultClass(item)}>{item.result ? t("resultPublished") : t("completed")}</span></td><td className="px-4 py-3 font-semibold tabular-nums text-slate-800">{resultLabel(item, session)}</td></tr>)}
    </tbody></table></div>
    <div className="space-y-2 p-3 sm:hidden">{rows.map(({ item, session }) => <article className="rounded-xl border border-slate-200 bg-white p-3" key={session.id.toString()}><div className="flex items-start justify-between gap-2"><div className="flex min-w-0 flex-1 items-start gap-2"><span className="testing-card-icon"><CalendarDays aria-hidden="true" /></span><div className="min-w-0"><h3 className="m-0 break-words text-sm font-semibold text-slate-900">{session.testTitle}</h3><p className="mb-0 mt-1 text-xs text-slate-500">{localizedDateTime(timestampDate(item.completedAt), language)}</p></div></div><span className={"shrink-0 rounded-full px-2 py-1 text-[11px] font-medium " + (session.type === TestType.GIA ? "bg-violet-50 text-violet-800" : "bg-blue-50 text-blue-800")}>{session.type === TestType.GIA ? t("gia") : session.type === TestType.CURRENT ? t("current") : t("exams")}</span></div><div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2"><span className={"rounded-full px-2 py-1 text-[11px] font-medium " + resultClass(item)}>{item.result ? t("resultPublished") : t("completed")}</span><strong className="text-sm text-slate-800">{resultLabel(item, session)}</strong></div></article>)}</div>
  </Card>;
}

function StudentExamOverview({ title, description, sessions, onViewHistory }: { title: string; description: string; sessions: StudentSession[]; onViewHistory: () => void }) {
  const { language, t, tr } = useTestingLanguage();
  const published = sessions.flatMap((item) => item.result ? [item.result] : []);
  const average = published.length ? Math.round(published.reduce((total, item) => total + item.scorePercent, 0) / published.length) : null;
  return <Card className="gap-3 p-3.5 sm:p-4"><header className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="m-0 text-lg font-semibold text-slate-900">{title}</h2><p className="mb-0 mt-0.5 text-sm text-slate-500">{description}</p></div><Button className="shrink-0 gap-2" type="button" variant="outline" onClick={onViewHistory}>{t("allHistoryButton")}<ChevronRight aria-hidden="true" className="size-4" /></Button></header>
    <div className="grid gap-x-6 gap-y-2 border-y border-slate-100 py-2 sm:grid-cols-3"><p className="m-0 text-xs text-slate-500">{t("completedTests")} <strong className="ml-1 text-sm text-slate-900">{sessions.length}</strong></p><p className="m-0 text-xs text-slate-500">{t("publishedResults")} <strong className="ml-1 text-sm text-slate-900">{published.length}</strong></p><p className="m-0 text-xs text-slate-500">{t("averageResult")} <strong className="ml-1 text-sm text-slate-900">{average === null ? "—" : average + "%"}</strong></p></div>
    <div className="space-y-1.5" aria-label={t("recentTests")}>{sessions.slice(0, 2).map((item) => { const session = item.session; if (!session) return null; return <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-slate-100 py-2 last:border-0" key={session.id.toString()}><div className="min-w-0"><p className="m-0 truncate text-sm font-medium text-slate-900">{session.testTitle}</p><p className="mb-0 mt-0.5 text-xs text-slate-500">{session.type === TestType.GIA ? t("gia") : t("exams")}{timestampDate(item.completedAt) ? " · " + localizedDateTime(timestampDate(item.completedAt), language) : ""}</p></div><span className={"shrink-0 rounded-full px-2.5 py-1 text-xs font-medium " + (item.result ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-800")}>{item.result ? Math.round(item.result.scorePercent) + "% · " + tr(gradeTitle(item.result.scorePercent, session)) : t("noPublishedResult")}</span></div>; })}</div>
  </Card>;
}

function StudentSessionGroup({ title, sessions, busy, now, onStart }: { title: string; sessions: StudentSession[]; busy: boolean; now: Date; onStart: (session: TestSession) => void }) {
  const { language, t, tr } = useTestingLanguage();
  return <section aria-label={title} className="space-y-2.5"><h2 className="m-0 text-lg font-semibold text-slate-900">{title}</h2><div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
    {sessions.map((item) => {
      const session = item.session;
      if (!session) return null;
      const completed = item.attemptStatus === AttemptStatus.COMPLETED;
      const expired = item.attemptStatus === AttemptStatus.EXPIRED;
      const inProgress = item.attemptStatus === AttemptStatus.IN_PROGRESS;
      const availability = sessionWindowState(session, now);
      const completedTitle = session.type === TestType.CURRENT ? t("currentCompleted") : session.type === TestType.GIA ? t("giaCompleted") : t("examCompleted");
      return <Card className="gap-2.5 p-3 shadow-none sm:p-3.5" key={session.id.toString()}>
        <div className="flex flex-wrap items-start justify-between gap-2"><div className="flex min-w-0 flex-1 items-start gap-2.5"><span className="testing-card-icon"><CalendarDays aria-hidden="true" /></span><div className="min-w-0"><h3 className="m-0 break-words text-sm font-semibold text-slate-900">{session.testTitle}</h3><p className="mb-0 mt-1 text-xs text-slate-500">{tr(disciplineTitle(session.discipline, session.subject))} · {tr(educationCourseTitle(session.course))}</p></div></div><div className="flex shrink-0 flex-wrap justify-end gap-1"><span className="rounded-full bg-blue-50 px-2 py-1 text-[11px] text-blue-700">{session.mode === SessionMode.SUPERVISED ? t("supervised") : t("independent")}</span>{completed && <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-800"><CheckCircle2 aria-hidden="true" className="size-3.5" />{session.type === TestType.GIA ? t("passedGia") : t("passedExam")}</span>}</div></div>
        {session.mode === SessionMode.SUPERVISED && <div className="grid grid-cols-2 gap-1.5"><SessionTimeBlock label={t("opens")} value={localizedDateTime(timestampDate(session.opensAt), language)} /><SessionTimeBlock label={t("closes")} value={localizedDateTime(timestampDate(session.closesAt), language)} /></div>}
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-500"><span>{localizedQuestionCount(session.questionCount, language)}</span><span>{session.durationMinutes} {t("minutesPerAttempt")}</span></div>
        {completed ? <div className={"flex items-start gap-2.5 rounded-xl border px-3 py-2.5 " + (item.result ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-blue-200 bg-blue-50 text-blue-900")}><CheckCircle2 aria-hidden="true" className={"mt-0.5 size-4 shrink-0 " + (item.result ? "text-emerald-700" : "text-blue-700")} /><div className="min-w-0"><p className="m-0 text-sm font-semibold">{completedTitle}</p>{session.type === TestType.CURRENT && item.result ? <p className="mb-0 mt-0.5 text-xs">{t("result")}: {item.result.correctCount} {t("of")} {item.result.totalCount} · {Math.round(item.result.scorePercent)}% · {t("grade")}: {tr(gradeTitle(item.result.scorePercent, session))}</p> : null}</div></div>
          : expired ? <p className="m-0 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">{t("attemptExpired")}</p> : inProgress ? <Button className="w-full bg-blue-700 text-white hover:bg-blue-800" disabled={busy} onClick={() => onStart(session)}>{t("continue")}</Button> : availability === "scheduled" ? <p className="m-0 rounded-lg bg-blue-50 px-3 py-2 text-xs text-blue-800">{t("opens")} {localizedDateTime(timestampDate(session.opensAt), language)}</p> : availability === "finished" || availability === "closed" ? <p className="m-0 rounded-lg bg-slate-100 px-3 py-2 text-xs text-slate-600">{t("windowClosed")}</p> : <Button className="w-full bg-blue-700 text-white hover:bg-blue-800" disabled={busy} onClick={() => onStart(session)}>{t("start")}</Button>}
      </Card>;
    })}
  </div></section>;
}
export function AttemptRunner({ attempt, title, singleAnswer, autoSubmitOnLeave = false, busy, onSaveAnswer, onSubmit }: { attempt: Attempt; title: string; singleAnswer: boolean; autoSubmitOnLeave?: boolean; busy: boolean; onSaveAnswer: (questionId: bigint, optionIds: bigint[]) => Promise<void>; onSubmit: (attempt: Attempt, answers: { questionId: bigint; optionId: bigint }[], autoSubmitted: boolean, screenshotDetected?: boolean) => Promise<boolean> }) {
  const { t, tr } = useTestingLanguage();
  const [answers, setAnswers] = useState<Record<string, bigint[]>>(() => attempt.answers.reduce<Record<string, bigint[]>>((current, answer) => {
    const key = answer.questionId.toString();
    return { ...current, [key]: [...(current[key] ?? []), answer.optionId] };
  }, {}));
  const [answerSaveErrors, setAnswerSaveErrors] = useState<Record<string, string>>({});
  const answerSaveQueues = useRef(new Map<string, Promise<boolean>>());
  const answerSaveVersions = useRef(new Map<string, number>());
  const failedQuestionIds = useRef(new Set<string>());
  const pendingQuestionIds = useRef(new Set<string>());
  const submitting = useRef(false);
  const violation = useRef<"leave" | "screenshot" | null>(null);
  const [away, setAway] = useState(false);
  const [screenshotPending, setScreenshotPending] = useState(false);
  const [leavePending, setLeavePending] = useState(false);
  const answersRef = useRef(answers);
  answersRef.current = answers;
  const [currentIndex, setCurrentIndex] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState(() => remainingSeconds(attempt));
  const [timeoutSubmitting, setTimeoutSubmitting] = useState(false);
  const [submissionInProgress, setSubmissionInProgress] = useState(false);
  const [savingCount, setSavingCount] = useState(0);
  const [submitError, setSubmitError] = useState("");
  const timeoutHandled = useRef(false);
  const questionRef = useRef<HTMLElement>(null);
  const serverOffsetMs = useMemo(() => {
    const serverTime = attempt.serverTime;
    return serverTime ? Number(serverTime.seconds) * 1000 + serverTime.nanos / 1_000_000 - Date.now() : 0;
  }, [attempt.serverTime]);
  const questions = attempt.questions;
  const totalQuestions = questions.length;
  const currentQuestion = questions[currentIndex];
  const currentImageUrls = useMemo(() => (currentQuestion?.images ?? []).map((image) => bytesToDataURL(image.mimeType, image.content)), [currentQuestion]);
  const answeredCount = questions.filter((question) => (answers[question.id.toString()]?.length ?? 0) > 0).length;
  const persistAnswer = useCallback((questionId: bigint, optionIds: bigint[]) => {
    const key = questionId.toString();
    const version = (answerSaveVersions.current.get(key) ?? 0) + 1;
    answerSaveVersions.current.set(key, version);
    pendingQuestionIds.current.add(key);
    setSavingCount(pendingQuestionIds.current.size);
    const previous = answerSaveQueues.current.get(key) ?? Promise.resolve(true);
    const saving = previous.catch(() => false).then(() => onSaveAnswer(questionId, optionIds));
    const completed = saving.then(
      () => {
        if (answerSaveVersions.current.get(key) === version) {
          failedQuestionIds.current.delete(key);
          pendingQuestionIds.current.delete(key);
          setSavingCount(pendingQuestionIds.current.size);
          setAnswerSaveErrors((current) => { const next = { ...current }; delete next[key]; return next; });
        }
        return true;
      },
      (cause) => {
        if (answerSaveVersions.current.get(key) === version) {
          failedQuestionIds.current.add(key);
          pendingQuestionIds.current.delete(key);
          setSavingCount(pendingQuestionIds.current.size);
          setAnswerSaveErrors((current) => ({ ...current, [key]: errorMessage(cause) }));
        }
        return false;
      },
    );
    answerSaveQueues.current.set(key, completed);
    return completed;
  }, [onSaveAnswer]);

  useEffect(() => {
    const update = () => setSecondsLeft(remainingSeconds(attempt, serverOffsetMs));
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [attempt, serverOffsetMs]);

  const submitAnswers = useCallback(async (autoSubmitted = false, screenshotDetected = false) => {
    if (submitting.current || busy) return false;
    submitting.current = true;
    setSubmissionInProgress(true);
    setSubmitError("");
    try {
      await Promise.all([...answerSaveQueues.current.values()]);
      const failed = [...failedQuestionIds.current];
      const retryResults = await Promise.all(failed.map(async (questionId) => {
        const question = attempt.questions.find((item) => item.id.toString() === questionId);
        if (!question) return { questionId, error: t("questionMissing") };
        try {
          await onSaveAnswer(question.id, answersRef.current[questionId] ?? []);
          failedQuestionIds.current.delete(questionId);
          setAnswerSaveErrors((current) => { const next = { ...current }; delete next[questionId]; return next; });
          return { questionId, error: "" };
        } catch (cause) {
          const message = errorMessage(cause);
          setAnswerSaveErrors((current) => ({ ...current, [questionId]: message }));
          return { questionId, error: message };
        }
      }));
      const failedRetries = retryResults.filter((item) => item.error);
      if (failedRetries.length && !autoSubmitted) {
        setSubmitError("Не удалось сохранить часть ответов. Проверьте соединение и повторите завершение.");
        return false;
      }
      const selected = attempt.questions.flatMap((question) =>
        (answersRef.current[question.id.toString()] ?? []).map((optionId) => ({ questionId: question.id, optionId })),
      );
      const success = await onSubmit(attempt, selected, autoSubmitted, screenshotDetected);
      if (!success) setSubmitError("Не удалось завершить попытку. Повторите отправку.");
      return success;
    } finally {
      submitting.current = false;
      setSubmissionInProgress(false);
    }
  }, [attempt, busy, onSaveAnswer, onSubmit, t]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    finishTest();
  };

  const finishTest = () => {
    if (away || answeredCount < totalQuestions || busy || timeoutSubmitting || screenshotPending || leavePending || submitting.current) return;
    if (window.confirm(t("confirmFinish"))) void submitAnswers(false);
  };

  useEffect(() => {
    const lock = (reason: "leave" | "screenshot") => {
      if (violation.current || timeoutHandled.current) return;
      violation.current = reason;
      if (reason === "leave") setLeavePending(true);
      else setScreenshotPending(true);
    };
    const cleanupGuard = installAttemptGuard(() => lock("screenshot"));
    const cleanupFocus = watchAttemptFocus((hidden) => {
      if (autoSubmitOnLeave && hidden) lock("leave");
      else setAway(hidden);
    });
    return () => {
      cleanupFocus();
      cleanupGuard();
    };
  }, [autoSubmitOnLeave]);

  useEffect(() => {
    if ((!leavePending && !screenshotPending) || busy || submissionInProgress) return;
    const finish = () => void submitAnswers(true, screenshotPending);
    if (!submitError) {
      finish();
      return;
    }
    const timer = window.setTimeout(finish, 5000);
    window.addEventListener("online", finish);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("online", finish);
    };
  }, [leavePending, screenshotPending, busy, submissionInProgress, submitError, submitAnswers]);

  const navigateToQuestion = (index: number) => {
    setCurrentIndex(index);
    window.requestAnimationFrame(() => {
      questionRef.current?.focus({ preventScroll: true });
      questionRef.current?.scrollIntoView({ block: "nearest", behavior: "auto" });
    });
  };

  const advanceOnEnter = (event: ReactKeyboardEvent<HTMLFormElement>) => {
    if (event.key !== "Enter" || !(event.target instanceof HTMLInputElement) || (event.target.type !== "checkbox" && event.target.type !== "radio")) return;
    event.preventDefault();
    if (!busy && !timeoutSubmitting && !screenshotPending && !leavePending && currentIndex < totalQuestions - 1) {
      navigateToQuestion(currentIndex + 1);
    }
  };

  useEffect(() => {
    if (secondsLeft > 0 || timeoutHandled.current || violation.current) return;
    timeoutHandled.current = true;
    setTimeoutSubmitting(true);
    void submitAnswers(true);
  }, [secondsLeft, submitAnswers]);

  return <form className="testing-runner" style={{ userSelect: "none", WebkitUserSelect: "none" }} onCopy={(event) => event.preventDefault()} onCut={(event) => event.preventDefault()} onContextMenu={(event) => event.preventDefault()} onDragStart={(event) => event.preventDefault()} onKeyDown={advanceOnEnter} onSubmit={submit}>
    <header className="testing-runner-header">
      <div className="testing-runner-heading">
        <div className="min-w-0"><p className="testing-runner-eyebrow">{t("testing")}</p><h1>{title}</h1></div>
        <div className={`testing-runner-clock${secondsLeft < 60 ? " is-urgent" : ""}`} role="timer" aria-label={`${tr("Осталось времени")}: ${formatRemaining(secondsLeft)}`}>
          <Clock3 aria-hidden="true" className="size-5" />
          <div><span>{tr("Осталось времени")}</span><strong>{formatRemaining(secondsLeft)}</strong></div>
        </div>
      </div>
      <div className="testing-runner-progress">
        <div><strong>{t("answered")} {answeredCount} {t("of")} {totalQuestions}</strong><span>{totalQuestions ? Math.round(answeredCount / totalQuestions * 100) : 0}%</span></div>
        <div className="testing-runner-track" role="progressbar" aria-label={t("answered")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={totalQuestions ? Math.round(answeredCount / totalQuestions * 100) : 0}>
          <span style={{ width: `${totalQuestions ? answeredCount / totalQuestions * 100 : 0}%` }} />
        </div>
      </div>
    </header>

    {away || leavePending || screenshotPending || timeoutSubmitting ? null : currentQuestion ? <div className="testing-runner-content">
      <section ref={questionRef} tabIndex={-1} aria-label={`${tr("Вопрос")} ${currentIndex + 1}`} className="testing-runner-question">
        <p className="testing-runner-eyebrow">{t("question")} {currentIndex + 1} {t("of")} {totalQuestions}</p>
        <h2>{currentQuestion.prompt}</h2>
        {currentImageUrls.length > 0 && <div className="testing-runner-images">{currentImageUrls.map((src, index) => <img alt={tr`Иллюстрация к вопросу ${currentIndex + 1}`} key={index} src={src} />)}</div>}
        <fieldset className="testing-runner-options">
          <legend>{t("options")}</legend>
          {currentQuestion.options.map((option, optionIndex) => {
            const selected = answers[currentQuestion.id.toString()]?.includes(option.id) ?? false;
            return <label className="testing-runner-option" data-selected={selected} key={option.id.toString()}>
              <input checked={selected} disabled={busy || timeoutSubmitting || screenshotPending || leavePending} name={singleAnswer ? `answer-${currentQuestion.id}` : undefined} onChange={(event) => {
                const key = currentQuestion.id.toString();
                const selectedOptions = answers[key] ?? [];
                const nextOptions = singleAnswer ? [option.id] : event.target.checked ? [...selectedOptions, option.id] : selectedOptions.filter((id) => id !== option.id);
                setAnswers((current) => ({ ...current, [key]: nextOptions }));
                void persistAnswer(currentQuestion.id, nextOptions);
              }} type={singleAnswer ? "radio" : "checkbox"} />
              <span className="testing-runner-option-text">{option.text}</span>
              <span className="testing-runner-option-letter" aria-hidden="true">{optionIndex < 26 ? String.fromCharCode(65 + optionIndex) : optionIndex + 1}</span>
            </label>;
          })}
        </fieldset>
        {savingCount > 0 ? <p className="testing-runner-save" role="status">{t("save")}</p> : answeredCount > 0 && !Object.keys(answerSaveErrors).length ? <p className="testing-runner-save is-saved" role="status"><CheckCircle2 aria-hidden="true" className="size-4" />{tr("Ответы сохранены")}</p> : null}
        {Object.entries(answerSaveErrors).map(([questionId, error]) => <p className="testing-runner-error" key={questionId} role="alert">{t("saveError")}: {error}</p>)}
        <footer className="testing-runner-actions">
          <Button disabled={busy || submissionInProgress || timeoutSubmitting || screenshotPending || leavePending || currentIndex === 0} type="button" variant="outline" onClick={() => navigateToQuestion(currentIndex - 1)}><ChevronLeft aria-hidden="true" className="size-4" />{t("back")}</Button>
          <div>
            {currentIndex < totalQuestions - 1 && <Button className="testing-runner-primary" disabled={busy || submissionInProgress || timeoutSubmitting || screenshotPending || leavePending} type="button" onClick={() => navigateToQuestion(currentIndex + 1)}>{t("next")}<ChevronRight aria-hidden="true" className="size-4" /></Button>}
            {totalQuestions > 0 && answeredCount === totalQuestions && <Button className="testing-runner-primary" disabled={busy || submissionInProgress || timeoutSubmitting || screenshotPending || leavePending} onClick={finishTest} type="button">{busy || submissionInProgress ? t("sending") : t("finish")}</Button>}
          </div>
        </footer>
        {answeredCount < totalQuestions && <p className="testing-runner-hint">{t("answerAll")}</p>}
      </section>

      <aside className="testing-runner-navigation" aria-label={t("navigation")}>
        <h2>{t("questions")}</h2>
        <div className="testing-runner-number-grid">
          {questions.map((question, index) => {
            const answered = (answers[question.id.toString()]?.length ?? 0) > 0;
            const current = index === currentIndex;
            return <button aria-current={current ? "step" : undefined} aria-label={`${tr("Вопрос")} ${index + 1}, ${answered ? t("answeredStatus") : t("unansweredStatus")}`} data-state={current ? "current" : answered ? "answered" : "unanswered"} key={question.id.toString()} disabled={busy || timeoutSubmitting || screenshotPending || leavePending || submissionInProgress} onClick={() => navigateToQuestion(index)} type="button">{index + 1}</button>;
          })}
        </div>
        <div className="testing-runner-legend">
          <span><i data-state="current" />{t("currentLabel")}</span>
          <span><i data-state="answered" />{t("answeredLabel")}</span>
          <span><i data-state="unanswered" />{t("noAnswerLabel")}</span>
        </div>
      </aside>
    </div> : <p className="testing-runner-warning">{t("emptyAttempt")}</p>}

    {submitError && <p className="testing-runner-warning" role="alert">{tr(submitError)}</p>}
    {screenshotPending && <div className="testing-runner-warning" role="alert">
      <span>{tr("Обнаружена попытка снимка экрана. Тестирование завершается.")}</span>
      <Button disabled={busy || submissionInProgress} type="button" variant="outline" onClick={() => void submitAnswers(true, true)}>{tr("Повторить")}</Button>
    </div>}
    {(leavePending && !screenshotPending || timeoutSubmitting && !screenshotPending) && <div className="testing-runner-warning" role="status">
      <span>{timeoutSubmitting ? t("timeUp") : tr("Попытка завершается после выхода со страницы.")}</span>
      <Button disabled={busy || submissionInProgress} type="button" variant="outline" onClick={() => void submitAnswers(true)}>{tr("Повторить")}</Button>
    </div>}
  </form>;
}
