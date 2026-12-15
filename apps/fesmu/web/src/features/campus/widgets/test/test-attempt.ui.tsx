import type { Attempt } from "./test.api";
import { useTestingLanguage } from "./testing-i18n";
import {
  useState,
  useRef,
  useMemo,
  useCallback,
  useEffect,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { remainingSeconds, errorMessage, formatRemaining, retryFailedAnswers, submitWithDeadlineRetry } from "./testing.utils";
import { bytesToDataURL } from "./testing-images";
import { Card } from "@/shared/ui/card";
import { TestingLanguageSelect } from "./testing-language-select.ui";
import { Clock3, CheckCircle2, ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/shared/ui/button";

export function AttemptRunner({
  attempt,
  title,
  singleAnswer,
  autoSubmitOnLeave = false,
  busy,
  onSaveAnswer,
  onSubmit,
}: {
  attempt: Attempt;
  title: string;
  singleAnswer: boolean;
  autoSubmitOnLeave?: boolean;
  busy: boolean;
  onSaveAnswer: (questionId: bigint, optionIds: bigint[]) => Promise<void>;
  onSubmit: (
    attempt: Attempt,
    answers: { questionId: bigint; optionId: bigint }[],
    autoSubmitted: boolean,
  ) => Promise<void>;
}) {
  const { language, setLanguage, t } = useTestingLanguage();
  const [answers, setAnswers] = useState<Record<string, bigint[]>>(() =>
    attempt.answers.reduce<Record<string, bigint[]>>((current, answer) => {
      const key = answer.questionId.toString();
      return { ...current, [key]: [...(current[key] ?? []), answer.optionId] };
    }, {}),
  );
  const [answerSaveErrors, setAnswerSaveErrors] = useState<Record<string, string>>({});
  const answerSaveQueues = useRef(new Map<string, Promise<boolean>>());
  const answerSaveVersions = useRef(new Map<string, number>());
  const failedQuestionIds = useRef(new Set<string>());
  const pendingQuestionIds = useRef(new Set<string>());
  const submitting = useRef<AbortController | null>(null);
  useEffect(() => () => {
    submitting.current?.abort();
  }, [attempt.id]);
  const leaveHandled = useRef(false);
  const leaveTimer = useRef<number | null>(null);
  const screenshotHandled = useRef(false);
  const answersRef = useRef(answers);

  const [currentIndex, setCurrentIndex] = useState(0);

  const [submissionInProgress, setSubmissionInProgress] = useState(false);
  const [savingCount, setSavingCount] = useState(0);
  const [submitError, setSubmitError] = useState("");
  const timeoutHandled = useRef(false);
  const [serverOffsetMs] = useState(() => {
    const serverTime = attempt.serverTime;
    return serverTime
      ? Number(serverTime.seconds) * 1000 + serverTime.nanos / 1_000_000 - Date.now()
      : 0;
  });
  const [secondsLeft, setSecondsLeft] = useState(() => remainingSeconds(attempt, serverOffsetMs));
  const timeoutSubmitting = secondsLeft === 0;
  const inputLocked = busy || submissionInProgress || timeoutSubmitting;
  const goToQuestion = (index: number) => {
    if (submitting.current || inputLocked || index < 0 || index >= attempt.questions.length) return;
    setCurrentIndex(index);
  };
  const questions = attempt.questions;
  const totalQuestions = questions.length;
  const currentQuestion = questions[currentIndex];
  const currentImageUrls = useMemo(
    () =>
      (currentQuestion?.images ?? []).map((image) => bytesToDataURL(image.mimeType, image.content)),
    [currentQuestion],
  );
  const answeredCount = questions.filter(
    (question) => (answers[question.id.toString()]?.length ?? 0) > 0,
  ).length;
  const persistAnswer = useCallback(
    (questionId: bigint, optionIds: bigint[]) => {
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
            setAnswerSaveErrors((current) => {
              const next = { ...current };
              delete next[key];
              return next;
            });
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
    },
    [onSaveAnswer],
  );
  const retryAnswers = useCallback(() => retryFailedAnswers(
    failedQuestionIds.current,
    pendingQuestionIds.current,
    answersRef.current,
    persistAnswer,
  ), [persistAnswer]);

  useEffect(() => {
    if (inputLocked) return;
    const retry = () => {
      if (!submitting.current) void retryAnswers();
    };
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, [inputLocked, retryAnswers]);

  const progressPercent = totalQuestions
    ? Math.round(((currentIndex + 1) / totalQuestions) * 100)
    : 0;

  useEffect(() => {
    const update = () => setSecondsLeft(remainingSeconds(attempt, serverOffsetMs));

    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [attempt, serverOffsetMs]);

  const submitAnswers = useCallback(
    async (autoSubmitted = false) => {
      if (submitting.current || busy) return;
      const controller = new AbortController();
      submitting.current = controller;
      setSubmissionInProgress(true);
      setSubmitError("");
      try {
        await Promise.all([...answerSaveQueues.current.values()]);
        if (controller.signal.aborted) return;
        await retryAnswers();
        if (controller.signal.aborted) return;
        if (failedQuestionIds.current.size && !autoSubmitted) {
          setSubmitError(
            "Не удалось сохранить часть ответов. Проверьте соединение и повторите завершение.",
          );
          return;
        }
        const selected = attempt.questions.flatMap((question) =>
          (answersRef.current[question.id.toString()] ?? []).map((optionId) => ({
            questionId: question.id,
            optionId,
          })),
        );
        await submitWithDeadlineRetry(
          () => onSubmit(attempt, selected, autoSubmitted),
          autoSubmitted && remainingSeconds(attempt, serverOffsetMs) === 0,
          controller.signal,
        );
      } catch (cause) {
        if (!controller.signal.aborted) setSubmitError(errorMessage(cause));
      } finally {
        submitting.current = null;
        setSubmissionInProgress(false);
      }
    },
    [attempt, busy, onSubmit, retryAnswers, serverOffsetMs],
  );

  const submit = (event: FormEvent) => {
    event.preventDefault();
    finishTest();
  };

  const finishTest = () => {
    if (answeredCount < totalQuestions || inputLocked || submitting.current) return;
    if (window.confirm(t("confirmFinish"))) void submitAnswers(false);
  };

  useEffect(() => {
    if (!autoSubmitOnLeave) return;
    const cancelLeaveTimer = () => {
      if (leaveTimer.current !== null) {
        window.clearTimeout(leaveTimer.current);
        leaveTimer.current = null;
      }
    };
    const scheduleLeaveSubmit = () => {
      if (leaveHandled.current || leaveTimer.current !== null) return;
      leaveTimer.current = window.setTimeout(() => {
        leaveTimer.current = null;
        if (document.visibilityState === "visible" && document.hasFocus()) return;
        if (!leaveHandled.current) {
          leaveHandled.current = true;
          void submitAnswers(true);
        }
      }, 3000);
    };
    const handleVisibility = () =>
      document.visibilityState === "hidden" ? scheduleLeaveSubmit() : cancelLeaveTimer();
    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("blur", scheduleLeaveSubmit);
    window.addEventListener("focus", cancelLeaveTimer);
    return () => {
      cancelLeaveTimer();
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("blur", scheduleLeaveSubmit);
      window.removeEventListener("focus", cancelLeaveTimer);
    };
  }, [autoSubmitOnLeave, submitAnswers]);

  useEffect(() => {
    const preventRestrictedAction = (event: Event) => event.preventDefault();
    const preventShortcuts = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      const isAppleDevice = /Mac|iPhone|iPad/.test(window.navigator.platform);
      const screenshotShortcut =
        event.key === "PrintScreen" ||
        (event.shiftKey &&
          event.metaKey &&
          (isAppleDevice ? ["3", "4", "5"].includes(key) : key === "s"));
      if (screenshotShortcut) {
        event.preventDefault();
        if (autoSubmitOnLeave && !screenshotHandled.current) {
          screenshotHandled.current = true;
          void submitAnswers(true);
        }
        return;
      }
      if ((event.ctrlKey || event.metaKey) && ["c", "x", "a", "p", "s"].includes(key))
        event.preventDefault();
    };
    document.addEventListener("copy", preventRestrictedAction);
    document.addEventListener("cut", preventRestrictedAction);
    document.addEventListener("contextmenu", preventRestrictedAction);
    document.addEventListener("dragstart", preventRestrictedAction);
    window.addEventListener("keydown", preventShortcuts, true);
    return () => {
      document.removeEventListener("copy", preventRestrictedAction);
      document.removeEventListener("cut", preventRestrictedAction);
      document.removeEventListener("contextmenu", preventRestrictedAction);
      document.removeEventListener("dragstart", preventRestrictedAction);
      window.removeEventListener("keydown", preventShortcuts, true);
    };
  }, [autoSubmitOnLeave, submitAnswers]);

  const advanceOnEnter = (event: ReactKeyboardEvent<HTMLFormElement>) => {
    if (
      event.key !== "Enter" ||
      !(event.target instanceof HTMLInputElement) ||
      (event.target.type !== "checkbox" && event.target.type !== "radio")
    )
      return;
    event.preventDefault();
    goToQuestion(currentIndex + 1);
  };

  useEffect(() => {
    if (secondsLeft > 0 || timeoutHandled.current || busy || submissionInProgress) return;
    const timer = window.setTimeout(() => {
      if (submitting.current) return;
      timeoutHandled.current = true;
      void submitAnswers(true);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [secondsLeft, submitAnswers, busy, submissionInProgress]);

  return (
    <Card className="select-none p-3.5 sm:p-5">
      <form
        className="select-none space-y-4"
        onCopy={(event) => event.preventDefault()}
        onCut={(event) => event.preventDefault()}
        onContextMenu={(event) => event.preventDefault()}
        onDragStart={(event) => event.preventDefault()}
        onKeyDown={advanceOnEnter}
        onSubmit={submit}
      >
        <header className="space-y-3 border-b border-border pb-3">
          <div className="flex justify-end">
            <TestingLanguageSelect language={language} setLanguage={setLanguage} />
          </div>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="m-0 text-xs font-semibold uppercase tracking-wide text-blue-700 dark:text-blue-300">
                {t("testing")}
              </p>
              <h1 className="mt-1 break-words text-xl font-semibold text-foreground">{title}</h1>
            </div>
            <span
              className={`inline-flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold tabular-nums ${secondsLeft < 60 ? "bg-red-50 dark:bg-red-950 text-red-700 dark:text-red-300" : "bg-blue-50 dark:bg-blue-950 text-blue-700 dark:text-blue-300"}`}
            >
              <Clock3 aria-hidden="true" className="size-4" />
              {formatRemaining(secondsLeft)}
            </span>
          </div>
          <div className="space-y-1.5" aria-label={t("navigation")}>
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="font-medium text-foreground">
                {t("question")} {totalQuestions ? currentIndex + 1 : 0} {t("of")} {totalQuestions}
              </span>
              <span className="text-muted-foreground">
                {t("answered")} {answeredCount} {t("of")} {totalQuestions}
              </span>
            </div>
            <div
              aria-valuemax={100}
              aria-valuemin={0}
              aria-valuenow={progressPercent}
              className="h-2 overflow-hidden rounded-full bg-muted"
              role="progressbar"
            >
              <div
                className="h-full rounded-full bg-blue-700 transition-[width] duration-300 ease-out"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          </div>
        </header>

        {currentQuestion ? (
          <div className="space-y-2.5">
            <aside aria-label={t("navigation")} className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h2 className="m-0 text-sm font-semibold text-foreground">{t("questions")}</h2>
                <span className="text-xs text-muted-foreground">
                  {answeredCount}/{totalQuestions}
                </span>
              </div>
              <div className="grid w-full grid-cols-[repeat(auto-fill,minmax(2rem,2rem))] gap-1">
                {questions.map((question, index) => {
                  const answered = (answers[question.id.toString()]?.length ?? 0) > 0;
                  const current = index === currentIndex;
                  return (
                    <button
                      aria-current={current ? "step" : undefined}
                      aria-label={`Вопрос ${index + 1}${answered ? ", отвечен" : ", без ответа"}`}
                      className={`flex size-8 shrink-0 items-center justify-center gap-0.5 rounded-md border text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 ${current ? "border-blue-700 bg-blue-700 text-white" : answered ? "border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-200 hover:bg-emerald-100 dark:hover:bg-emerald-900" : "border-border bg-muted text-muted-foreground hover:bg-muted"}`}
                      key={question.id.toString()}
                      disabled={inputLocked}
                      onClick={() => goToQuestion(index)}
                      type="button"
                    >
                      {index + 1}
                      {answered && !current && (
                        <CheckCircle2
                          aria-hidden="true"
                          className="size-3 shrink-0 text-emerald-600 dark:text-emerald-300"
                        />
                      )}
                    </button>
                  );
                })}
              </div>
              <div className="flex flex-wrap gap-x-3 gap-y-1 border-t border-border pt-2 text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-1.5">
                  <span className="size-2 rounded-full bg-blue-700" />
                  {t("currentLabel")}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="size-2 rounded-full bg-emerald-500" />
                  {t("answeredLabel")}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="size-2 rounded-full bg-secondary" />
                  {t("noAnswerLabel")}
                </span>
              </div>
            </aside>

            <section
              aria-label={`Вопрос ${currentIndex + 1}`}
              className="min-w-0 border-t border-border pt-3"
            >
              <div className="mb-3 flex items-start gap-2.5">
                <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-blue-50 dark:bg-blue-950 text-sm font-semibold text-blue-700 dark:text-blue-300">
                  {currentIndex + 1}
                </span>
                <h2 className="m-0 whitespace-pre-wrap break-words pt-1 text-base font-semibold leading-6 text-foreground sm:text-lg">
                  {currentQuestion.prompt}
                </h2>
              </div>
              {currentImageUrls.length > 0 && (
                <div className="mb-4 flex flex-wrap gap-3">
                  {currentImageUrls.map((src, index) => (
                    <img
                      alt={`Иллюстрация к вопросу ${currentIndex + 1}`}
                      className="max-h-96 max-w-full rounded-lg border border-border object-contain"
                      key={index}
                      src={src}
                    />
                  ))}
                </div>
              )}
              <fieldset className="min-w-0 space-y-1.5">
                <legend className="sr-only">{t("options")}</legend>
                {currentQuestion.options.map((option, optionIndex) => {
                  const selected =
                    answers[currentQuestion.id.toString()]?.includes(option.id) ?? false;
                  return (
                    <label
                      className={`flex min-h-10 cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-sm transition-colors ${selected ? "border-blue-300 dark:border-blue-800 bg-blue-50 dark:bg-blue-950 text-foreground ring-1 ring-blue-100 dark:ring-blue-800" : "border-border bg-card text-foreground hover:border-border hover:bg-muted"}`}
                      key={option.id.toString()}
                    >
                      <input
                        checked={selected}
                        className="size-4 shrink-0 accent-blue-700"
                        disabled={inputLocked}
                        name={singleAnswer ? `answer-${currentQuestion.id}` : undefined}
                        onChange={(event) => {
                          if (submitting.current || inputLocked) return;
                          const key = currentQuestion.id.toString();
                          const selectedOptions = answersRef.current[key] ?? [];
                          const nextOptions = singleAnswer
                            ? [option.id]
                            : event.target.checked
                              ? [...selectedOptions, option.id]
                              : selectedOptions.filter((id) => id !== option.id);
                          answersRef.current = { ...answersRef.current, [key]: nextOptions };
                          setAnswers(answersRef.current);
                          void persistAnswer(currentQuestion.id, nextOptions);
                        }}
                        type={singleAnswer ? "radio" : "checkbox"}
                      />
                      <span className="min-w-0 whitespace-pre-wrap break-words">{option.text}</span>
                      <span className="ml-auto shrink-0 text-xs text-muted-foreground">
                        {String.fromCharCode(65 + optionIndex)}
                      </span>
                    </label>
                  );
                })}
              </fieldset>
            </section>
            {savingCount > 0 && (
              <p className="m-0 text-xs text-muted-foreground" role="status">
                {t("save")}
              </p>
            )}
            {Object.entries(answerSaveErrors).map(([questionId, error]) => (
              <p
                className="m-0 rounded-lg bg-red-50 dark:bg-red-950 px-3 py-2 text-sm text-red-700 dark:text-red-300"
                key={questionId}
                role="alert"
              >
                {t("saveError")}: {error}
              </p>
            ))}
            {Object.keys(answerSaveErrors).length > 0 && !inputLocked && (
              <Button type="button" variant="outline" disabled={savingCount > 0} onClick={() => void retryAnswers()}>
                {t("retrySave")}
              </Button>
            )}
            {submitError && (
              <p
                className="m-0 rounded-lg bg-amber-50 dark:bg-amber-950 px-3 py-2 text-sm text-amber-800 dark:text-amber-200"
                role="alert"
              >
                {submitError}
              </p>
            )}
          </div>
        ) : (
          <p className="m-0 rounded-xl bg-amber-50 dark:bg-amber-950 p-4 text-sm text-amber-800 dark:text-amber-200">
            {t("emptyAttempt")}
          </p>
        )}

        <footer className="flex flex-wrap items-center justify-between gap-2.5 border-t border-border pt-3">
          <Button
            disabled={inputLocked || currentIndex === 0 || !currentQuestion}
            type="button"
            variant="outline"
            onClick={() => goToQuestion(currentIndex - 1)}
          >
            <ChevronLeft aria-hidden="true" className="mr-1 size-4" />
            {t("back")}
          </Button>
          <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
            {currentIndex < totalQuestions - 1 && (
              <Button
                className="bg-blue-700 text-white hover:bg-blue-800"
                disabled={inputLocked || !currentQuestion}
                type="button"
                onClick={() => goToQuestion(currentIndex + 1)}
              >
                {t("next")}
                <ChevronRight aria-hidden="true" className="ml-1 size-4" />
              </Button>
            )}
            {timeoutSubmitting && submitError && (
              <Button type="button" disabled={busy || submissionInProgress} onClick={() => void submitAnswers(true)}>
                {t("retrySubmit")}
              </Button>
            )}
            {!timeoutSubmitting && totalQuestions > 0 && answeredCount === totalQuestions && (
              <Button
                className="bg-blue-700 text-white hover:bg-blue-800"
                disabled={inputLocked || !currentQuestion}
                onClick={finishTest}
                type="button"
              >
                {busy || submissionInProgress ? t("sending") : t("finish")}
              </Button>
            )}
          </div>
        </footer>
        {answeredCount < totalQuestions && (
          <p className="m-0 text-right text-xs text-amber-700 dark:text-amber-300">{t("answerAll")}</p>
        )}
        {timeoutSubmitting && !submitError && (
          <p className="m-0 text-right text-xs font-medium text-red-700 dark:text-red-300">{t("timeUp")}</p>
        )}
      </form>
    </Card>
  );
}
