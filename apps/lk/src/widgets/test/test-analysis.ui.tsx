import { isExamTestType } from "./testing.utils";
import { saveStoredFile } from "./testing.utils";
import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import "./test-results-print.css";
import { ArrowLeft, Download, FileSpreadsheet, Printer, RotateCcw } from "lucide-react";
import { AttemptStatus, SessionMode, SessionScope, TestType, fetchSessionStatistics, generateExamStatementDocument, generateSessionResultsDocument, resetCompletedAttempt } from "./test.api";
import type { SessionStatistics } from "./test.api";
import { useUserProvider } from "@/widgets/session";
import { useCommonAccess } from "@/shared/components/wrapper";
import { UserPermission } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { educationCourseTitle, educationFacultyOptionLabels } from "@/widgets/education/education.catalog";
import { Button } from "@/shared/ui/button";
import { CommonPopover } from "@/shared/components/menu";
import { Card } from "@/shared/ui/card";
import type { StudentGroupMember } from "@/widgets/users";
import { useTestingLanguage } from "@/widgets/test/testing-i18n";
import type { SessionLearner } from "./testing.types";
import { KPI, Notice, TestingPagination } from "./test-common.ui";
import { attemptStatusPresentation, disciplineTitle, durationTitle, errorMessage, formatSessionClock, gradeTitle, questionCountTitle, testCategoryTitle } from "./testing.utils";
import { SessionAudience } from "./test-sessions.ui";
import { PreExamStatementPrint } from "./test-pre-exam-print.ui";
import { GiaStatementPrint } from "./test-gia-print.ui";

export function SessionAnalysisPage({ sessionId, onBack, onTitleChange, isAdmin = false }: { sessionId: bigint; onBack: () => void; onTitleChange: (title: string) => void; isAdmin?: boolean }) {
  const { tr } = useTestingLanguage();
  const listStudentGroupMembers = useUserProvider((state) => state.listStudentGroupMembers);
  const downloadUserDocument = useUserProvider((state) => state.downloadUserDocument);
  const access = useCommonAccess();
  const [exportingDocument, setExportingDocument] = useState<"results" | "statement" | null>(null);
  const [exportError, setExportError] = useState("");
  const [statistics, setStatistics] = useState<SessionStatistics | null>(null);
  const [students, setStudents] = useState<StudentGroupMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [rosterError, setRosterError] = useState("");
  const [resetError, setResetError] = useState("");
  const [notice, setNotice] = useState("");
  const [resettingUserId, setResettingUserId] = useState<bigint | null>(null);
  const [groupFilter, setGroupFilter] = useState("");
  const [adminResultFilter, setAdminResultFilter] = useState<"all" | "passed" | "failed" | "unfinished">("all");
  const [resultsPage, setResultsPage] = useState(1);
  const [resultsPageSize, setResultsPageSize] = useState(25);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    setRosterError("");
    try {
      const nextStatistics = await fetchSessionStatistics(sessionId);
      setStatistics(nextStatistics);
      const session = nextStatistics.session;
      if (!session) throw new Error("Сервис тестирования не вернул сессию");
      if (session.type !== TestType.CURRENT) throw new Error("Доступно только текущее тестирование");
      if (session.targetScope === SessionScope.STUDENT) {
        const targets = session.students.length > 0 ? session.students : session.student ? [session.student] : [];
        setStudents(targets.map((student) => ({ userId: student.userId, fullName: student.fullName, recordBook: student.recordBook, groupCode: student.groupCode })));
      } else {
        const groupCodes = session.targetScope === SessionScope.GROUPS ? session.targets.map((target) => target.groupCode) : [];
        try {
          setStudents(await listStudentGroupMembers(Number(session.faculty), Number(session.course), groupCodes));
        } catch (cause) {
          setStudents([]);
          setRosterError(errorMessage(cause));
        }
      }
    } catch (cause) {
      setError(errorMessage(cause));
      setStatistics(null);
      setStudents([]);
    } finally {
      setLoading(false);
    }
  }, [listStudentGroupMembers, sessionId]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (statistics?.session?.type !== TestType.PRE_EXAM) return;
    let active = true;
    let pending = false;
    const refresh = async () => {
      if (!active || pending || document.hidden) return;
      pending = true;
      try {
        const next = await fetchSessionStatistics(sessionId);
        if (active) setStatistics(next);
      } catch {
        // Keep the last successful results until the next refresh.
      } finally {
        pending = false;
      }
    };
    const onVisible = () => { if (!document.hidden) void refresh(); };
    const timer = window.setInterval(() => void refresh(), 5000);
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [sessionId, statistics?.session?.type]);

  const rows = new Map<string, SessionLearner>();
  for (const student of students) rows.set(student.userId.toString(), { ...student });
  for (const attempt of statistics?.attempts ?? []) {
    const key = attempt.userId.toString();
    const row = rows.get(key);
    if (row) row.attempt = attempt;
    else rows.set(key, { userId: attempt.userId, fullName: `Студент · ID ${key}`, groupCode: attempt.groupCode, attempt });
  }
  const learners = [...rows.values()].sort((a, b) => a.groupCode.localeCompare(b.groupCode, "ru") || a.fullName.localeCompare(b.fullName, "ru"));
  const groups = [...new Set(learners.map((learner) => learner.groupCode).filter(Boolean))].sort((a, b) => a.localeCompare(b, "ru"));
  const groupFilteredLearners = groupFilter ? learners.filter((learner) => learner.groupCode === groupFilter) : learners;
  const isPassed = (learner: SessionLearner) => learner.attempt?.status === AttemptStatus.COMPLETED
    && learner.attempt.scorePercent >= (statistics?.session?.satisfactoryFromPercent ?? 0);
  const filteredLearners = adminResultFilter === "passed" ? groupFilteredLearners.filter(isPassed)
    : adminResultFilter === "failed" ? groupFilteredLearners.filter((learner) => learner.attempt?.status === AttemptStatus.COMPLETED && !isPassed(learner))
      : adminResultFilter === "unfinished" ? groupFilteredLearners.filter((learner) => learner.attempt?.status !== AttemptStatus.COMPLETED)
        : groupFilteredLearners;
  const resultsPageCount = Math.max(1, Math.ceil(filteredLearners.length / resultsPageSize));
  const printLearners = groupFilteredLearners.filter((learner) => learner.attempt?.status === AttemptStatus.COMPLETED);
  const currentResultsPage = Math.min(resultsPage, resultsPageCount);
  const visibleLearners = filteredLearners.slice((currentResultsPage - 1) * resultsPageSize, currentResultsPage * resultsPageSize);
  const session = statistics?.session;
  useEffect(() => { if (session?.testTitle) onTitleChange(session.testTitle); }, [session?.testTitle, onTitleChange]);
  const canManageSession = access.hasPermission(UserPermission.TEST_MANAGE) || (session?.type === TestType.CURRENT
    ? access.hasPermission(UserPermission.TEST_CURRENT_MANAGE)
    : isExamTestType(session?.type) && access.hasPermission(UserPermission.TEST_EXAM_MANAGE));

  async function exportSessionDocument(kind: "results" | "statement") {
    setExportingDocument(kind);
    setExportError("");
    try {
      const file = kind === "statement" ? await generateExamStatementDocument(sessionId, groupFilter) : await generateSessionResultsDocument(sessionId, groupFilter);
      saveStoredFile(file, await downloadUserDocument(file.id));
      setNotice(tr`Файл «${file.fileName}» передан на скачивание.`);
    } catch (cause) { setExportError(errorMessage(cause)); }
    finally { setExportingDocument(null); }
  }

  function printResults() {
    const previous = document.title;
    document.title = session?.testTitle || previous;
    try { window.print(); } finally { document.title = previous; }
    setNotice(tr`Файл «${session?.testTitle || previous}» передан в диалог печати.`);
  }

  async function resetAttempt(learner: SessionLearner) {
    if (!learner.attempt || learner.attempt.status !== AttemptStatus.COMPLETED) return;
    const confirmed = window.confirm(tr`Удалить результат студента «${learner.fullName}»? Ответы и оценка будут удалены. Он сможет начать заново, пока сессия доступна.`);
    if (!confirmed) return;
    setResettingUserId(learner.userId);
    setResetError("");
    setNotice("");
    try {
      await resetCompletedAttempt(sessionId, learner.userId);
      setNotice(`Результат студента «${learner.fullName}» удалён. Попытку можно начать заново, пока сессия открыта.`);
      await load();
    } catch (cause) {
      setResetError(errorMessage(cause));
    } finally {
      setResettingUserId(null);
    }
  }

  return <div className="space-y-3">
    {session && createPortal(<div className="test-results-print">
      {session.type === TestType.GIA && statistics ? <GiaStatementPrint statistics={statistics} learners={printLearners} /> : session.type === TestType.PRE_EXAM ? <PreExamStatementPrint session={session} learners={printLearners} /> : <>
      <h1>{session.testTitle}</h1>
      <p>{disciplineTitle(session.discipline, session.subject)} · {educationFacultyOptionLabels[session.faculty]} · {educationCourseTitle(session.course)}{groupFilter ? " · " + groupFilter : ""}</p>
      <table><thead><tr><th>{tr("Студент")}</th><th>{tr("Зачётка")}</th><th>{tr("Группа")}</th><th>{tr("Статус")}</th><th>{tr("Результат")}</th></tr></thead>
      <tbody>{printLearners.map((learner) => <tr key={learner.userId.toString()}>
        <td>{learner.fullName}</td><td>{learner.recordBook || "—"}</td><td>{learner.groupCode || "—"}</td>
        <td>{tr(attemptStatusPresentation(learner.attempt?.status).title)}</td>
        <td>{learner.attempt?.status === AttemptStatus.COMPLETED ? Math.round(learner.attempt.scorePercent) + "% · " + tr(gradeTitle(learner.attempt.scorePercent, session)) : "—"}</td>
      </tr>)}</tbody></table>
      </>}
    </div>, document.body)}
    <Card className="space-y-2 p-3 sm:p-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap gap-1.5 text-xs"><span className="rounded-full bg-violet-50 px-2.5 py-1 font-medium text-violet-800">{session ? tr(testCategoryTitle(session.type)) : tr("Сессия")}</span>{session && <span className="rounded-full bg-slate-100 px-2.5 py-1 font-medium text-slate-600">{session.mode === SessionMode.SUPERVISED ? tr("Под контролем") : tr("Самостоятельно")}</span>}</div>
          <h2 className="mb-0 mt-1 text-lg font-semibold text-slate-900">{session?.testTitle ?? "Анализ сессии"}</h2>
          {session && <p className="mb-0 mt-0.5 text-sm text-slate-500">{tr(disciplineTitle(session.discipline, session.subject))} · {tr(educationFacultyOptionLabels[session.faculty] ?? "Факультет не указан")} · {tr(educationCourseTitle(session.course))}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {session && <CommonPopover comfortable triggerLabel={tr("Действия")} items={[
            ...(session.type === TestType.PRE_EXAM ? [{ label: tr("Распечатать ведомость"), icon: <Printer aria-hidden="true" className="size-4" />, disabled: !statistics || loading || !printLearners.length, onClick: printResults }] : [
            { label: tr("Печать результатов"), icon: <Printer aria-hidden="true" className="size-4" />, disabled: !statistics || loading || !printLearners.length, onClick: printResults },
            { label: exportingDocument === "results" ? tr("Формирую ведомость…") : tr("Ведомость результатов (DOCX)"), icon: <Download aria-hidden="true" className="size-4" />, disabled: exportingDocument !== null || !printLearners.length, onClick: () => void exportSessionDocument("results") },
            ...(isExamTestType(session.type) ? [{ label: exportingDocument === "statement" ? tr("Формирую экзаменационную ведомость…") : session.type === TestType.GIA ? tr("Ведомость ГИА (DOCX)") : tr("Экзаменационная ведомость по образцу"), icon: <FileSpreadsheet aria-hidden="true" className="size-4" />, disabled: exportingDocument !== null || !printLearners.length, onClick: () => void exportSessionDocument("statement") }] : []),
            ]),
          ]} />}
          <Button type="button" variant="outline" className="gap-2" onClick={onBack}><ArrowLeft aria-hidden="true" className="size-4" />{tr("К сессиям")}</Button>
        </div>
      </header>
      {exportError && <p role="alert" className="m-0 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{tr(exportError)}</p>}
    </Card>

    {error && <Notice tone="error" onClose={() => setError("")}>{error}</Notice>}
    {rosterError && <Notice tone="error" onClose={() => setRosterError("")}>{tr`Не удалось получить список студентов MDM. Показаны сохранённые попытки: ${rosterError}`}</Notice>}
    {resetError && <Notice tone="error" onClose={() => setResetError("")}>{resetError}</Notice>}
    {notice && <Notice tone="success" onClose={() => setNotice("")}>{notice}</Notice>}

    {loading ? <Card className="p-5"><p className="m-0 text-sm text-slate-500" role="status">{tr("Загружаю студентов и результаты…")}</p></Card> : statistics && <>
      <div className="testing-kpis">
        <KPI label={tr("Назначено студентам")} value={String(learners.length)} />
        <KPI label={tr("Начали")} value={String(statistics.startedCount)} />
        <KPI label={tr("Завершили")} value={String(statistics.completedCount)} />
        <KPI label={tr("Средний результат")} value={`${Math.round(statistics.averageScorePercent)}%`} />
      </div>
      {isAdmin && <Card className="space-y-3 p-4">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="m-0 text-base font-semibold text-slate-900">{tr("Статистика тестирования")}</h3>
          <label className="inline-flex items-center gap-2 text-sm font-medium text-slate-600">{tr("Группа")}
            <select aria-label={tr("Фильтр по группе")} className="h-9 min-w-36 rounded-lg border border-slate-200 bg-white px-2.5 text-sm font-medium text-slate-700" value={groupFilter} onChange={(event) => { setGroupFilter(event.target.value); setResultsPage(1); }}><option value="">{tr("Все группы")}</option>{groups.map((group) => <option key={group} value={group}>{group}</option>)}</select>
          </label>
        </header>
        <div className="grid gap-2 sm:grid-cols-3">
          <KPI label={tr("Сдали")} value={String(groupFilteredLearners.filter(isPassed).length)} />
          <KPI label={tr("Не сдали")} value={String(groupFilteredLearners.filter((learner) => learner.attempt?.status === AttemptStatus.COMPLETED && !isPassed(learner)).length)} />
          <KPI label={tr("Не завершили")} value={String(groupFilteredLearners.filter((learner) => learner.attempt?.status !== AttemptStatus.COMPLETED).length)} />
        </div>
      </Card>}
      <Card className="space-y-3 p-4">
        <header>
          <h3 className="m-0 text-base font-semibold text-slate-900">{tr("Аналитика вопросов")}</h3>
          <p className="mb-0 mt-1 text-sm text-slate-500">{tr("Доля правильных ответов показывает сложность вопроса. Часто выбранный неверный вариант может быть сильным отвлекающим; варианты, которые почти не выбирают, стоит пересмотреть.")}</p>
        </header>
        {statistics.questionAnalysis.length > 0 ? <div className="space-y-2">
          {statistics.questionAnalysis.map((question) => {
            const distractors = question.options.filter((option) => !option.correct);
            const mostSelectedDistractor = distractors.reduce((max, option) => option.selectedCount > max.selectedCount ? option : max, distractors[0]);
            const difficultyClass = question.correctPercent >= 80 ? "bg-emerald-50 text-emerald-800" : question.correctPercent < 50 ? "bg-rose-50 text-rose-800" : "bg-amber-50 text-amber-800";
            return <article key={question.questionId.toString()} className="rounded-xl border border-slate-200 p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-1"><h4 className="m-0 text-sm font-semibold text-slate-900">{question.position}. {question.prompt}</h4>{question.section && <p className="mb-0 mt-1 text-xs text-slate-500">{tr("Раздел:")} {question.section}</p>}</div>
                <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${difficultyClass}`}>{question.attemptCount ? tr`Верно: ${Math.round(question.correctPercent)}% · ${question.correctCount}/${question.attemptCount}` : tr("Нет завершённых ответов")}</span>
              </div>
              {question.attemptCount > 0 && <ul className="mb-0 mt-2 space-y-1.5 pl-0 text-sm" aria-label={tr("Анализ вариантов ответа")}>
                {question.options.map((option) => <li key={option.optionId.toString()} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-2">
                  <span className="min-w-0 flex-1">{option.text}{option.correct && <span className="ml-2 text-xs font-medium text-emerald-700">{tr("Правильный")}</span>}</span>
                  <span className="text-xs text-slate-600">{tr`${option.selectedCount}/${question.attemptCount} · ${Math.round(option.selectedPercent)}%`}{!option.correct && <strong className={`ml-2 ${option.selectedCount > 0 && option.optionId === mostSelectedDistractor?.optionId ? "text-amber-800" : "text-slate-500"}`}>{tr(option.selectedCount > 0 && option.optionId === mostSelectedDistractor?.optionId ? "Эффективный отвлекающий" : option.selectedCount === 0 ? "Не выбран" : "Менее частый")}</strong>}</span>
                </li>)}
              </ul>}
            </article>;
          })}
        </div> : <p className="m-0 text-sm text-slate-500">{tr("Аналитика появится после завершения первой попытки.")}</p>}
      </Card>
      <Card className="overflow-hidden p-0">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-4 py-3 sm:px-5">
          <div><h3 className="m-0 text-base font-semibold text-slate-900">{tr("Студенты и результаты")}</h3><p className="mb-0 mt-0.5 text-xs text-slate-500">{canManageSession ? tr("Завершённую попытку можно сбросить, чтобы студент прошёл сессию повторно.") : tr("Результаты завершённых попыток.")}</p></div>
          <div className="flex flex-wrap items-center gap-2">{!isAdmin && <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-500">{tr("Группа")}
            <select aria-label={tr("Фильтр по группе")} className="h-9 min-w-36 rounded-lg border border-slate-200 bg-white px-2.5 text-sm font-medium text-slate-700" value={groupFilter} onChange={(event) => { setGroupFilter(event.target.value); setResultsPage(1); }}><option value="">{tr("Все группы")}</option>{groups.map((group) => <option key={group} value={group}>{group}</option>)}</select>
          </label>}{isAdmin && <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-500">{tr("Результат")}
            <select aria-label={tr("Фильтр по результату")} className="h-9 min-w-40 rounded-lg border border-slate-200 bg-white px-2.5 text-sm font-medium text-slate-700" value={adminResultFilter} onChange={(event) => { setAdminResultFilter(event.target.value as typeof adminResultFilter); setResultsPage(1); }}>
              <option value="all">{tr("Все результаты")}</option><option value="passed">{tr("Сдали")}</option><option value="failed">{tr("Не сдали")}</option><option value="unfinished">{tr("Не завершили")}</option>
            </select>
          </label>}<span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600">{filteredLearners.length}/{groupFilteredLearners.length}</span></div>
        </header>
        {learners.length ? <>
        <div className="testing-results-list space-y-3 p-4">
          {visibleLearners.map((learner) => {
            const status = attemptStatusPresentation(learner.attempt?.status);
            const completed = learner.attempt?.status === AttemptStatus.COMPLETED;
            return <article className="testing-panel space-y-2" key={learner.userId.toString()}>
              <h4 className="m-0 text-base font-semibold">{learner.fullName}</h4>
              <dl className="m-0 grid gap-2 sm:grid-cols-2">
                <div><dt className="testing-help">{tr("Зачётка")}</dt><dd className="m-0 font-medium">{learner.recordBook || "—"}</dd></div>
                <div><dt className="testing-help">{tr("Группа")}</dt><dd className="m-0 font-medium">{learner.groupCode || "—"}</dd></div>
                <div><dt className="testing-help">{tr("Статус")}</dt><dd className="m-0"><span className={`inline-flex rounded-full px-2.5 py-1 font-medium ${status.className}`}>{tr(status.title)}</span></dd></div>
                <div><dt className="testing-help">{tr("Результат")}</dt><dd className="m-0 font-medium">{completed && learner.attempt
                  ? `${learner.attempt.correctCount}/${learner.attempt.totalCount} · ${Math.round(learner.attempt.scorePercent)}% · ${tr(gradeTitle(learner.attempt.scorePercent, statistics.session))}`
                  : learner.attempt?.status === AttemptStatus.IN_PROGRESS ? tr`В процессе · ${tr(durationTitle(Number(learner.attempt.durationSeconds)))}`
                    : learner.attempt?.status === AttemptStatus.EXPIRED ? tr("Время попытки истекло") : "—"}</dd></div>
              </dl>
              {learner.attempt && learner.attempt.questionAnswers.length > 0 && <details className="rounded-lg border border-slate-200 px-3 py-2">
                <summary className="cursor-pointer text-sm font-medium text-violet-800">{tr("Ответы по вопросам")}</summary>
                <ol className="mb-0 mt-3 space-y-3 pl-5">
                  {learner.attempt.questionAnswers.map((question) => <li key={question.questionId.toString()}>
                    <p className="mb-1 text-sm font-medium">{question.prompt} <span className={question.correct ? "text-emerald-700" : "text-rose-700"}>{tr(question.correct ? "Верно" : "Неверно")}</span></p>
                    <ul className="space-y-1 pl-0 text-sm">
                      {question.options.map((option) => <li key={option.optionId.toString()} className={`rounded-md px-2 py-1 ${option.selected && option.correct ? "bg-emerald-50 text-emerald-900" : option.selected ? "bg-rose-50 text-rose-900" : option.correct ? "bg-emerald-50/60 text-emerald-800" : "text-slate-600"}`}>
                        <span>{option.selected ? "✓ " : ""}{option.text}</span>
                        {option.selected && <span className="ml-2 text-xs">{tr(option.correct ? "выбран — верно" : "выбран — неверно")}</span>}
                        {!option.selected && option.correct && <span className="ml-2 text-xs">{tr("правильный ответ")}</span>}
                      </li>)}
                    </ul>
                  </li>)}
                </ol>
              </details>}
              {canManageSession && completed && learner.attempt && <Button type="button" variant="outline" disabled={resettingUserId !== null} onClick={() => void resetAttempt(learner)}>
                <RotateCcw aria-hidden="true" className="size-4" />{tr("Сбросить попытку")}
              </Button>}
            </article>;
          })}
          {!filteredLearners.length && <p className="m-0 testing-help">{tr("В этой группе нет записей.")}</p>}
        </div>
        <div className="testing-results-table testing-table-region" tabIndex={0} role="region" aria-label={tr("Студенты и результаты")}><table className="w-full text-left text-sm">
          <thead><tr className="border-b border-slate-100 text-[11px] font-semibold uppercase tracking-wide text-slate-500"><th scope="col" className="px-4 py-2.5 sm:px-5">{tr("Студент")}</th><th scope="col" className="px-4 py-2.5">{tr("Зачётка")}</th><th scope="col" className="px-4 py-2.5">{tr("Группа")}</th><th scope="col" className="px-4 py-2.5">{tr("Статус")}</th><th scope="col" className="px-4 py-2.5">{tr("Результат")}</th><th scope="col" className="w-14 px-4 py-2.5"><span className="sr-only">{tr("Действия")}</span></th></tr></thead>
          <tbody>{visibleLearners.map((learner) => {
            const status = attemptStatusPresentation(learner.attempt?.status);
            const completed = learner.attempt?.status === AttemptStatus.COMPLETED;
            return <tr className="border-b border-slate-50 last:border-0" key={learner.userId.toString()}>
              <td className="px-4 py-3 sm:px-5"><span className="block font-medium text-slate-900">{learner.fullName}</span><span className="block text-xs text-slate-500">{tr("Студент")}</span>
                {learner.attempt && learner.attempt.questionAnswers.length > 0 && <details className="mt-2 max-w-sm rounded-lg border border-slate-200 px-2.5 py-2">
                  <summary className="cursor-pointer text-xs font-medium text-violet-800">{tr("Ответы по вопросам")}</summary>
                  <ol className="mb-0 mt-2 space-y-2 pl-4 text-xs">
                    {learner.attempt.questionAnswers.map((question) => <li key={question.questionId.toString()}>
                      <p className="mb-1 font-medium">{question.prompt} <span className={question.correct ? "text-emerald-700" : "text-rose-700"}>{tr(question.correct ? "Верно" : "Неверно")}</span></p>
                      <ul className="space-y-1 pl-0">
                        {question.options.map((option) => <li key={option.optionId.toString()} className={option.selected && !option.correct ? "text-rose-700" : option.correct ? "text-emerald-700" : "text-slate-500"}>
                          {option.selected ? "✓ " : ""}{option.text}{option.selected && !option.correct ? ` · ${tr("выбран неверно")}` : !option.selected && option.correct ? ` · ${tr("правильный ответ")}` : ""}
                        </li>)}
                      </ul>
                    </li>)}
                  </ol>
                </details>}
              </td>
              <td className="px-4 py-3 text-slate-600">{learner.recordBook || "—"}</td><td className="px-4 py-3 text-slate-600">{learner.groupCode || "—"}</td>
              <td className="px-4 py-3"><span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium ${status.className}`}>{tr(status.title)}</span></td>
              <td className="px-4 py-3 text-slate-600">{completed && learner.attempt ? <><strong className="text-slate-800">{learner.attempt.correctCount}/{learner.attempt.totalCount} · {Math.round(learner.attempt.scorePercent)}%</strong><span className="ml-1 text-xs">{tr(gradeTitle(learner.attempt.scorePercent, statistics.session))}</span></> : learner.attempt?.status === AttemptStatus.IN_PROGRESS ? tr`В процессе · ${tr(durationTitle(Number(learner.attempt.durationSeconds)))}` : learner.attempt?.status === AttemptStatus.EXPIRED ? tr("Время попытки истекло") : "—"}</td>
              <td className="px-3 py-2 text-right">{canManageSession && completed && learner.attempt && <CommonPopover comfortable triggerLabel={tr("Действия")} items={[{ label: resettingUserId === learner.userId ? tr("Сбрасываю…") : tr("Сбросить попытку"), icon: <RotateCcw aria-hidden="true" className="size-4" />, style: "text-red-700 focus:bg-red-50 focus:text-red-800", disabled: resettingUserId !== null, onClick: () => void resetAttempt(learner) }]} />}</td>
            </tr>;
          })}{filteredLearners.length === 0 && <tr><td className="px-4 py-8 text-center text-sm text-slate-500" colSpan={6}>{tr("В этой группе нет записей.")}</td></tr>}</tbody>
        </table></div></> : <p className="m-0 px-4 py-6 text-sm text-slate-500 sm:px-5">{tr("В назначенных группах пока нет активных студентов.")}</p>}
        {filteredLearners.length > 10 && <div className="px-4 pb-4 sm:px-5"><TestingPagination page={currentResultsPage} pageCount={resultsPageCount} pageSize={resultsPageSize} totalItems={filteredLearners.length} onPageChange={setResultsPage} onPageSizeChange={(size) => { setResultsPageSize(size); setResultsPage(1); }} /></div>}
      </Card>
    </>}
    {session && <Card className="flex flex-wrap items-start gap-1.5 p-3 text-xs sm:p-4">
      <span className="rounded-lg bg-blue-50 px-2.5 py-1.5 font-medium text-blue-800">{tr("Окно:")} {formatSessionClock(session.opensAt)} — {formatSessionClock(session.closesAt)}</span>
      <span className="rounded-lg bg-violet-50 px-2.5 py-1.5 font-medium text-violet-800">{tr(questionCountTitle(session.questionCount))}</span>
      <span className="rounded-lg bg-violet-50 px-2.5 py-1.5 font-medium text-violet-800">{session.durationMinutes} {tr("мин. на попытку")}</span>
      <SessionAudience session={session} />
    </Card>}
  </div>;
}
