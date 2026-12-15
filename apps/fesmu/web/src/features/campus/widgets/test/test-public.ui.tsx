import { useTestingLanguage } from "./testing-i18n";
import { useSearchParams } from "react-router-dom";
import type { CatalogCategory } from "./testing-filters";
import {
  type StudentSession,
  TestType,
  ExamKind,
  type PublicStudentProfile,
  type Attempt,
  type AttemptResult,
  listPublicExamSessions,
  startPublicExamAttempt,
  submitPublicExamAttempt,
  savePublicExamAttemptAnswer,
} from "./test.api";
import { useState, type FormEvent } from "react";
import {
  gradeTitle,
  isAttemptExpired,
  testRequiresSingleAnswer,
  inputClass,
  errorMessage,
} from "./testing.utils";
import {
  CommonWrapper,
  CommonWrapperTitle,
} from "@/features/campus/shared/components/common-wrapper";
import { TestingLanguageSelect } from "./testing-language-select.ui";
import { Notice } from "./testing-shared.ui";
import { AttemptRunner } from "./test-attempt.ui";
import { Card } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { StudentSessions } from "./test-student.ui";
import { educationCourseTitle } from "@/features/campus/widgets/education/education.catalog";

export function PublicExamTestPage() {
  const { language, setLanguage, t } = useTestingLanguage();
  const [searchParams] = useSearchParams();
  const studentCategory: CatalogCategory =
    searchParams.get("category") === "gia"
      ? "gia"
      : searchParams.get("category") === "exam"
        ? "exam"
        : "all";
  const filterPublicSessions = (items: StudentSession[]) =>
    items.filter((item) => {
      const session = item.session;
      return (
        session?.type === TestType.EXAM &&
        session.examKind !== ExamKind.PRE_EXAM &&
        (studentCategory === "all" ||
          (studentCategory === "gia"
            ? session.examKind === ExamKind.GIA
            : session.examKind !== ExamKind.GIA))
      );
    });
  const [recordBook, setRecordBook] = useState("");
  const [sessions, setSessions] = useState<StudentSession[]>([]);
  const [studentProfile, setStudentProfile] = useState<PublicStudentProfile>();
  const [searched, setSearched] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [activeAttempt, setActiveAttempt] = useState<Attempt | null>(null);
  const [lastResult, setLastResult] = useState<AttemptResult | null>(null);
  const [lastResultGrade, setLastResultGrade] = useState("");

  const search = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!/^\d{7}$/.test(recordBook)) return;
    setLoading(true);
    setError("");
    setLastResult(null);
    setActiveAttempt(null);
    setStudentProfile(undefined);
    try {
      const result = await listPublicExamSessions(recordBook);
      setSessions(filterPublicSessions(result.sessions));
      setStudentProfile(result.student);
      setSearched(true);
    } catch (cause) {
      setSearched(false);
      setError(publicExamError(cause));
    } finally {
      setLoading(false);
    }
  };

  const beginAttempt = async (sessionId: bigint) => {
    setBusy(true);
    setError("");
    try {
      setActiveAttempt(await startPublicExamAttempt(recordBook, sessionId, true));
    } catch (cause) {
      setError(publicExamError(cause));
    } finally {
      setBusy(false);
    }
  };

  const finishAttempt = async (
    attempt: Attempt,
    answers: { questionId: bigint; optionId: bigint }[],
    autoSubmitted: boolean,
  ) => {
    setBusy(true);
    setError("");
    try {
      const resultSession = sessions.find(
        (item) => item.session?.id === attempt.sessionId,
      )?.session;
      const result = await submitPublicExamAttempt({
        recordBook,
        attemptId: attempt.id,
        answers,
        autoSubmitted,
      });
      if (
        resultSession?.type === TestType.EXAM &&
        resultSession.showResult &&
        resultSession.resultsApproved
      ) {
        setLastResult(result);
        setLastResultGrade(resultSession ? gradeTitle(result.scorePercent, resultSession) : "");
      } else {
        setLastResult(null);
        setLastResultGrade("");
      }
      setActiveAttempt(null);
      const refreshed = await listPublicExamSessions(recordBook);
      setSessions(filterPublicSessions(refreshed.sessions));
      setStudentProfile(refreshed.student);
    } catch (cause) {
      if (isAttemptExpired(cause)) {
        setActiveAttempt(null);
        setError("Время вышло. Попытка завершена.");
        try {
          const refreshed = await listPublicExamSessions(recordBook);
          setSessions(filterPublicSessions(refreshed.sessions));
          setStudentProfile(refreshed.student);
        } catch {
          // Keep the expired attempt closed even if refreshing the public list fails.
        }
      } else {
        throw cause;
      }
    } finally {
      setBusy(false);
    }
  };

  const activeAttemptSession = activeAttempt
    ? sessions.find((item) => item.session?.id === activeAttempt.sessionId)?.session
    : undefined;

  return (
    <CommonWrapper>
      {!activeAttempt && (
        <div className="mb-2 flex justify-end">
          <TestingLanguageSelect language={language} setLanguage={setLanguage} />
        </div>
      )}
      <CommonWrapperTitle
        title={
          studentCategory === "gia"
            ? t("giaByRecordBook")
            : studentCategory === "all"
              ? t("examsAndGiaByRecordBook")
              : t("examByRecordBook")
        }
      />
      {error && (
        <Notice tone="error" onClose={() => setError("")}>
          {error}
        </Notice>
      )}
      {activeAttempt ? (
        <>
          <PublicStudentIdentity student={studentProfile} />
          <AttemptRunner
            key={activeAttempt.id.toString()}
            attempt={activeAttempt}
            title={activeAttemptSession?.testTitle ?? "Тестирование"}
            singleAnswer={testRequiresSingleAnswer(
              activeAttemptSession?.type,
              activeAttemptSession?.examKind,
            )}
            busy={busy}
            onSaveAnswer={(questionId, optionIds) =>
              savePublicExamAttemptAnswer({
                recordBook,
                attemptId: activeAttempt.id,
                questionId,
                optionIds,
              })
            }
            onSubmit={finishAttempt}
          />
        </>
      ) : (
        <>
          <Card className="max-w-3xl gap-4 p-4 sm:p-5">
            <form className="flex flex-col gap-3 sm:flex-row sm:items-end" onSubmit={search}>
              <label className="min-w-0 flex-1 space-y-1.5 text-sm font-medium text-foreground">
                {t("recordBook")}
                <input
                  autoComplete="off"
                  className={inputClass}
                  inputMode="numeric"
                  maxLength={7}
                  onChange={(event) => {
                    setRecordBook(event.target.value.replace(/\D/g, "").slice(0, 7));
                    setSearched(false);
                    setSessions([]);
                    setStudentProfile(undefined);
                    setLastResult(null);
                  }}
                  pattern="[0-9]{7}"
                  placeholder={t("sevenDigits")}
                  required
                  value={recordBook}
                />
              </label>
              <Button
                className="shrink-0 bg-blue-700 text-white hover:bg-blue-800"
                disabled={loading || recordBook.length !== 7}
                type="submit"
              >
                {loading ? t("searching") : t("findTests")}
              </Button>
            </form>
          </Card>
          {searched && studentProfile && <PublicStudentIdentity student={studentProfile} />}
          {searched && (
            <StudentSessions
              category={studentCategory}
              sessions={sessions}
              busy={busy}
              result={lastResult}
              gradeLabel={lastResultGrade}
              onStart={(sessionId) => void beginAttempt(sessionId)}
            />
          )}
        </>
      )}
    </CommonWrapper>
  );
}

function publicExamError(cause: unknown) {
  const message = errorMessage(cause);
  if (message.includes("active student profile is required"))
    return "Не найден активный студенческий профиль с таким номером зачётной книжки.";
  if (message.includes("record book number must contain"))
    return "Введите номер зачётной книжки из 7 цифр.";
  return message;
}

function PublicStudentIdentity({ student }: { student?: PublicStudentProfile }) {
  const { t } = useTestingLanguage();
  if (!student) return null;
  const details = [
    t("recordBook") + " " + student.recordBook,
    student.groupCode ? t("groupName") + " " + student.groupCode : "",
    student.faculty,
    educationCourseTitle(student.course),
    student.educationForm,
    student.admissionYear ? student.admissionYear : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <Card className="mt-3 max-w-3xl gap-1 border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950 p-4 shadow-none">
      <p className="m-0 text-xs font-medium uppercase tracking-wide text-emerald-700 dark:text-emerald-300">
        {t("student")}
      </p>
      <h2 className="m-0 text-base font-semibold text-emerald-950 dark:text-emerald-200">{student.fullName}</h2>
      <p className="m-0 break-words text-sm text-emerald-900 dark:text-emerald-200">{details}</p>
    </Card>
  );
}
