import { canSelectEnrollment, eligibleEnrollments, enrollmentKey, maxSessionStudents, selectEnrollment } from "./testing-students";
import {
  type TestSummary,
  type Test,
  type TestSession,
  SessionMode,
  SessionScope,
  SessionStatus,
  TestType,
  ExamKind,
  type SessionStudentTarget,
} from "./test.api";
import { useUserProvider } from "@/features/campus/widgets/session";
import {
  sectionQuestionPools,
  timestampDate,
  initialSectionQuotaValues,
  dateInputValue,
  timeInputValue,
  localDateTimeValue,
  errorMessage,
  disciplineTitle,
  inputClass,
  questionCountTitle,
  formatSessionDate,
} from "./testing.utils";
import { useState, useEffect, type FormEvent, useRef } from "react";
import { UserStudentStatus } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { create } from "@bufbuild/protobuf";
import {
  SessionStudentTargetSchema,
} from "@fesmu/contract/fesmu/campus/test/entity/test.entity_pb";
import {
  educationFacultyOptionLabels,
  educationCourseTitle,
} from "@/features/campus/widgets/education/education.catalog";
import { Card } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { Calendar } from "@/shared/ui/calendar";
import { TimeColumn } from "@/shared/ui/date-time-input";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover";
import { ArrowLeft, CalendarDays, Clock } from "lucide-react";
import { Field } from "./testing-shared.ui";

export type SessionTargetDraft = {
  groupCode: string;
  faculty: string;
  specialty: string;
  discipline: string;
  semester: string;
};

export function SessionIssueForm({
  test,
  initialSession,
  busy,
  onCancel,
  onIssue,
  onUpdate,
}: {
  test: TestSummary | Test;
  initialSession?: TestSession;
  busy: boolean;
  onCancel: () => void;
  onIssue: (
    test: Test,
    mode: SessionMode,
    targetScope: SessionScope,
    targets: SessionTargetDraft[],
    durationMinutes: number,
    questionCount: number,
    opensAt: Date | null,
    closesAt: Date | null,
    showResult: boolean,
    studentRecordBooks: string[],
    sectionQuotas: { section: string; questionCount: number }[],
  ) => Promise<void>;
  onUpdate?: (
    sessionId: bigint,
    mode: SessionMode,
    targetScope: SessionScope,
    targets: SessionTargetDraft[],
    durationMinutes: number,
    questionCount: number,
    opensAt: Date | null,
    closesAt: Date | null,
    status: SessionStatus,
    showResult: boolean,
    studentRecordBooks: string[],
    sectionQuotas: { section: string; questionCount: number }[],
  ) => Promise<void>;
}) {
  const listStudentGroups = useUserProvider((state) => state.listStudentGroups);
  const searchStudentProfiles = useUserProvider((state) => state.searchStudentProfiles);
  const isExam = test.type === TestType.EXAM;
  const testQuestionCount = "questions" in test ? test.questions.length : test.questionCount;
  const sectionPools = sectionQuestionPools(test);
  const isGiaVariant =
    test.type === TestType.EXAM &&
    test.examKind === ExamKind.GIA &&
    "variantSourceTestId" in test &&
    test.variantSourceTestId > 0n;
  const sectionedTest =
    test.type === TestType.EXAM &&
    test.examKind === ExamKind.GIA &&
    !isGiaVariant &&
    Boolean(initialSession) &&
    sectionPools.some((pool) => pool.section !== "");
  const initialOpen = timestampDate(initialSession?.opensAt);
  const initialClose = timestampDate(initialSession?.closesAt);
  const [mode, setMode] = useState<SessionMode>(
    initialSession?.mode ?? (isExam ? SessionMode.SUPERVISED : SessionMode.SELF),
  );
  const initialHasWindow = initialSession?.mode === SessionMode.SUPERVISED;
  const [targetScope, setTargetScope] = useState<SessionScope>(
    initialSession?.targetScope ?? SessionScope.UNSPECIFIED,
  );
  const [durationMinutes, setDurationMinutes] = useState(initialSession?.durationMinutes ?? 20);
  const [questionCount, setQuestionCount] = useState(
    initialSession?.questionCount ?? testQuestionCount,
  );
  const [sectionQuotas, setSectionQuotas] = useState(() =>
    sectionedTest
      ? initialSectionQuotaValues(
          sectionPools,
          initialSession?.sectionQuotas,
          initialSession?.questionCount ?? testQuestionCount,
        )
      : [],
  );
  const sectionQuotaTotal = sectionQuotas.reduce((total, quota) => total + quota.questionCount, 0);
  const effectiveQuestionCount = sectionedTest
    ? sectionQuotaTotal
    : isGiaVariant
      ? testQuestionCount
      : questionCount;
  const sectionQuotaInputs = sectionedTest ? sectionQuotas : [];
  const [showResult, setShowResult] = useState(
    () => isExam && (initialSession?.showResult ?? true),
  );
  const [sessionDate, setSessionDate] = useState(
    initialHasWindow && initialOpen ? dateInputValue(initialOpen) : "",
  );
  const [openingTime, setOpeningTime] = useState(
    initialHasWindow && initialOpen ? timeInputValue(initialOpen) : "",
  );
  const [closingTime, setClosingTime] = useState(
    initialHasWindow && initialClose ? timeInputValue(initialClose) : "",
  );
  const [status, setStatus] = useState<SessionStatus>(initialSession?.status ?? SessionStatus.OPEN);
  const [groups, setGroups] = useState<string[]>();
  const availableGroups = groups ?? [];
  const [selectedGroups, setSelectedGroups] = useState<string[]>(
    initialSession?.targets.map((target) => target.groupCode) ?? [],
  );
  const initialStudents = initialSession?.students.length
    ? initialSession.students
    : initialSession?.student
      ? [initialSession.student]
      : [];
  const [selectedStudents, setSelectedStudents] = useState<SessionStudentTarget[]>(initialStudents);
  const [studentSearchQuery, setStudentSearchQuery] = useState("");
  const [studentSearchGroup, setStudentSearchGroup] = useState("");
  const [studentResults, setStudentResults] = useState<SessionStudentTarget[]>();
  const studentSearchId = useRef(0);
  const [studentSearchBusy, setStudentSearchBusy] = useState(false);
  const [studentSearchError, setStudentSearchError] = useState("");
  const [groupsError, setGroupsError] = useState("");
  const needsGroups = targetScope === SessionScope.GROUPS || targetScope === SessionScope.STUDENT;
  const groupsLoading = needsGroups && !groups && !groupsError;
  const hasAudience =
    targetScope === SessionScope.COURSE ||
    (targetScope === SessionScope.GROUPS && selectedGroups.length > 0) ||
    (targetScope === SessionScope.STUDENT && selectedStudents.length > 0);
  const validTargetSelection = hasAudience &&
    (targetScope !== SessionScope.STUDENT || selectedStudents.length <= maxSessionStudents);
  const needsAvailabilityWindow = isExam || mode === SessionMode.SUPERVISED;
  const opensAt = needsAvailabilityWindow ? localDateTimeValue(sessionDate, openingTime) : null;
  const closesAt = needsAvailabilityWindow ? localDateTimeValue(sessionDate, closingTime) : null;
  const validWindow =
    !needsAvailabilityWindow ||
    Boolean(
      opensAt &&
      closesAt &&
      opensAt < closesAt &&
      (status === SessionStatus.CLOSED || closesAt > new Date()),
    );
  const validQuestionCount =
    Number.isInteger(effectiveQuestionCount) &&
    effectiveQuestionCount >= 1 &&
    effectiveQuestionCount <= testQuestionCount &&
    (!sectionedTest || sectionQuotaTotal === questionCount);
  const canShowOpening = validTargetSelection && needsAvailabilityWindow && Boolean(sessionDate);
  const canShowClosing = canShowOpening && Boolean(openingTime);
  const canShowAttemptSettings =
    validTargetSelection &&
    (!needsAvailabilityWindow || Boolean(sessionDate && openingTime && closingTime));

  const resetSearch = () => {
    studentSearchId.current += 1;
    setStudentResults(undefined);
    setStudentSearchBusy(false);
    setStudentSearchError("");
  };

  const searchStudents = async () => {
    if (studentSearchBusy || (!studentSearchQuery.trim() && !studentSearchGroup)) return;
    const searchId = ++studentSearchId.current;
    setStudentResults(undefined);
    setStudentSearchError("");
    setStudentSearchBusy(true);
    try {
      const response = await searchStudentProfiles(
        studentSearchQuery.trim(),
        Number(test.faculty),
        studentSearchGroup,
      );
      if (searchId !== studentSearchId.current) return;
      const candidates = response.students.flatMap((profile) => {
        const student = profile.student;
        const user = profile.user;
        if (
          !student ||
          !user ||
          (student.status !== UserStudentStatus.STUDYING && student.status !== UserStudentStatus.RESTORED) ||
          Number(student.course) !== Number(test.course) ||
          student.userId !== user.id
        )
          return [];
        return [
          create(SessionStudentTargetSchema, {
            userId: student.userId,
            fullName: [user.lastName, user.firstName, user.patronymic ?? ""]
              .filter(Boolean)
              .join(" "),
            recordBook: student.recordBook.trim(),
            groupCode: student.group,
            faculty: student.faculty || educationFacultyOptionLabels[student.facultyCode] || "",
            facultyCode: student.facultyCode,
            course: student.course,
            educationForm: "",
            admissionYear: student.admissionYear,
          }),
        ];
      });
      const available = eligibleEnrollments(candidates);
      setStudentResults(available);
      if (available.length !== candidates.length) {
        setStudentSearchError("В результатах поиска есть некорректные или повторяющиеся номера зачёток. Эти зачисления недоступны для выдачи.");
      }
    } catch (cause) {
      if (searchId === studentSearchId.current) setStudentSearchError(errorMessage(cause));
    } finally {
      if (searchId === studentSearchId.current) setStudentSearchBusy(false);
    }
  };

  useEffect(() => {
    if (!needsGroups || groups) return;
    let cancelled = false;
    void listStudentGroups(test.faculty, test.course)
      .then((groups) => {
        if (!cancelled)
          setGroups([
            ...new Set([
              ...groups,
              ...(initialSession?.targets.map((target) => target.groupCode) ?? []),
            ]),
          ]);
      })
      .catch((cause) => {
        if (!cancelled) setGroupsError(errorMessage(cause));

      });
    return () => {
      cancelled = true;
    };
  }, [needsGroups, groups, test.faculty, test.course, listStudentGroups, initialSession]);

  const changeMode = (nextMode: SessionMode) => {
    setMode(nextMode);
    setSessionDate("");
    setOpeningTime("");
    setClosingTime("");
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (busy || !validWindow || !validQuestionCount || !validTargetSelection || groupsLoading) return;
    const targets =
      targetScope === SessionScope.GROUPS
        ? selectedGroups.map((groupCode) => {
            const previous = initialSession?.targets.find(
              (target) => target.groupCode === groupCode,
            );
            return {
              groupCode,
              faculty: previous?.faculty || educationFacultyOptionLabels[test.faculty] || "",
              specialty: previous?.specialty ?? "",
              discipline: previous?.discipline || disciplineTitle(test.discipline, test.subject),
              semester: previous?.semester ?? "",
            };
          })
        : [];
    const studentRecordBooks =
      targetScope === SessionScope.STUDENT
        ? selectedStudents.map((student) => student.recordBook)
        : [];
    if (initialSession && onUpdate) {
      void onUpdate(
        initialSession.id,
        mode,
        targetScope,
        targets,
        durationMinutes,
        effectiveQuestionCount,
        opensAt,
        closesAt,
        status,
        showResult,
        studentRecordBooks,
        sectionQuotaInputs,
      );
    } else if ("questions" in test) {
      void onIssue(
        test,
        mode,
        targetScope,
        targets,
        durationMinutes,
        effectiveQuestionCount,
        opensAt,
        closesAt,
        showResult,
        studentRecordBooks,
        sectionQuotaInputs,
      );
    }
  };

  return (
    <Card className="w-full overflow-visible p-3.5 sm:p-4">
      <form className="space-y-4" onSubmit={submit}>
        <header className="flex items-start justify-between gap-3">
          <div>
            <h2 className="m-0 text-lg font-semibold text-foreground">
              {initialSession ? "Редактировать сессию" : "Выдать тестирование"}
            </h2>
            <p className="mb-0 mt-1 text-sm text-muted-foreground">
              {test.title} · {disciplineTitle(test.discipline, test.subject)} ·{" "}
              {educationFacultyOptionLabels[test.faculty]} · {educationCourseTitle(test.course)}
            </p>
          </div>
          <Button
            aria-label="Назад к списку сессий"
            className="shrink-0 gap-2"
            type="button"
            variant="outline"
            onClick={onCancel}
          >
            <ArrowLeft aria-hidden="true" className="size-4" />
            Назад
          </Button>
        </header>

        <Field label="Кому назначить">
          <select
            className={inputClass}
            required
            value={targetScope}
            onChange={(event) => {
              setTargetScope(Number(event.target.value) as SessionScope);
              setSelectedGroups([]);
              setSelectedStudents([]);
              resetSearch();
              setStudentSearchQuery("");
              setStudentSearchGroup("");
              setSessionDate("");
              setOpeningTime("");
              setClosingTime("");
            }}
          >
            <option value={SessionScope.UNSPECIFIED}>Выберите аудиторию</option>
            <option value={SessionScope.COURSE}>Всему курсу</option>
            <option value={SessionScope.GROUPS}>Отдельным группам</option>
            <option value={SessionScope.STUDENT}>Отдельным студентам</option>
          </select>
        </Field>

        {targetScope === SessionScope.STUDENT && (
          <section className="space-y-3 rounded-lg border border-border p-3">
            <div className="grid items-end gap-2 sm:grid-cols-[minmax(12rem,1fr)_minmax(12rem,1.3fr)_auto]">
              <Field label="Группа">
                <select
                  className={inputClass}
                  value={studentSearchGroup}
                  onChange={(event) => { resetSearch(); setStudentSearchGroup(event.target.value); }}
                >
                  <option value="">Все группы курса</option>
                  {availableGroups.map((group) => (
                    <option key={group} value={group}>
                      {group}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Поиск по ФИО или зачётной книжке">
                <input
                  autoComplete="off"
                  className={inputClass}
                  onChange={(event) => { resetSearch(); setStudentSearchQuery(event.target.value); }}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                    event.preventDefault();
                    void searchStudents();
                  }}
                  placeholder="Фамилия, имя или номер"
                  value={studentSearchQuery}
                />
              </Field>
              <Button
                className="shrink-0"
                disabled={studentSearchBusy || (!studentSearchQuery.trim() && !studentSearchGroup)}
                onClick={() => void searchStudents()}
                type="button"
                variant="outline"
              >
                {studentSearchBusy ? "Ищу…" : "Найти"}
              </Button>
            </div>
            {groupsError && (
              <p className="m-0 text-sm text-red-700 dark:text-red-300" role="alert">
                {groupsError}
              </p>
            )}
            {studentSearchError && (
              <p className="m-0 text-sm text-red-700 dark:text-red-300" role="alert">
                {studentSearchError}
              </p>
            )}
            {selectedStudents.length > 0 && (
              <div className="flex flex-wrap gap-1.5" aria-label="Выбранные студенты">
                {selectedStudents.map((student) => (
                  <button
                    className="rounded-full bg-emerald-50 dark:bg-emerald-950 px-2.5 py-1 text-xs font-medium text-emerald-900 dark:text-emerald-200 ring-1 ring-inset ring-emerald-200 dark:ring-emerald-800"
                    key={enrollmentKey(student)}
                    onClick={() =>
                      setSelectedStudents((current) =>
                        selectEnrollment(current, student, false),
                      )
                    }
                    type="button"
                    title="Убрать студента из списка"
                  >
                    {student.fullName} · {student.recordBook} ×
                  </button>
                ))}
              </div>
            )}
            {selectedStudents.length >= maxSessionStudents && (
              <p className="text-sm text-muted-foreground" role="status">
                В одну сессию можно включить до {maxSessionStudents} студентов.
              </p>
            )}
            {studentResults?.length ? (
              <div className="grid max-h-56 gap-1.5 overflow-y-auto sm:grid-cols-2">
                {studentResults.map((student) => {
                  const key = enrollmentKey(student);
                  const selected = selectedStudents.some((item) => enrollmentKey(item) === key);
                  const selectable = canSelectEnrollment(selectedStudents, student);
                  return (
                    <label
                      className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-sm ${selectable ? "cursor-pointer" : "cursor-not-allowed"} ${selected ? "border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950" : selectable ? "portal-action-card border-border bg-card" : "border-border bg-card"}`}
                      key={key}
                    >
                      <input
                        checked={selected}
                        disabled={!selectable}
                        className="mt-0.5 size-4 shrink-0 accent-blue-700"
                        onChange={(event) => {
                          const checked = event.currentTarget.checked;
                          setSelectedStudents((current) => selectEnrollment(current, student, checked));
                        }}
                        type="checkbox"
                      />
                      <span className="min-w-0">
                        <strong className="block font-medium text-foreground">
                          {student.fullName}
                        </strong>
                        <span className="block text-xs text-muted-foreground">
                          Зачётка {student.recordBook} · группа {student.groupCode}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
            ) : (
              studentResults && !studentSearchError && (
                <p className="m-0 text-sm text-muted-foreground">
                  По заданным условиям студенты не найдены.
                </p>
              )
            )}
            {groupsLoading && <p className="m-0 text-xs text-muted-foreground">Загружаю список групп…</p>}
          </section>
        )}

        {targetScope === SessionScope.GROUPS && (
          <section className="space-y-3 rounded-lg border border-border p-3">
            <header className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="m-0 text-sm font-semibold text-foreground">Выберите группы</h3>
              <span className="rounded-full bg-card px-2.5 py-1 text-xs text-muted-foreground">
                Выбрано: {selectedGroups.length}
              </span>
            </header>
            {groupsLoading ? (
              <p className="m-0 text-sm text-muted-foreground">Загружаю группы из MDM…</p>
            ) : groupsError ? (
              <p className="m-0 text-sm text-red-700 dark:text-red-300" role="alert">
                {groupsError}
              </p>
            ) : availableGroups.length === 0 ? (
              <p className="m-0 text-sm text-muted-foreground">
                Для этого факультета и курса группы не найдены.
              </p>
            ) : (
              <div className="grid max-h-56 gap-1.5 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
                {availableGroups.map((group) => (
                  <label
                    className="flex cursor-pointer items-center gap-2 rounded-lg bg-card px-3 py-2 text-sm text-foreground"
                    key={group}
                  >
                    <input
                      checked={selectedGroups.includes(group)}
                      className="size-4 accent-blue-700"
                      onChange={(event) =>
                        setSelectedGroups((current) =>
                          event.target.checked
                            ? [...current, group]
                            : current.filter((item) => item !== group),
                        )
                      }
                      type="checkbox"
                    />
                    <span>{group}</span>
                  </label>
                ))}
              </div>
            )}
          </section>
        )}

        {validTargetSelection && !isExam && (
          <section className="space-y-2.5" aria-labelledby="session-mode-title">
            <div>
              <h3 className="m-0 text-sm font-semibold text-foreground" id="session-mode-title">
                Как проходит тестирование
              </h3>
              <p className="mb-0 mt-1 text-xs text-muted-foreground">
                Выберите формат для студентов выбранной аудитории.
              </p>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <button
                aria-pressed={mode === SessionMode.SELF}
                className={`rounded-xl border p-3 text-left transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${mode === SessionMode.SELF ? "border-brand bg-muted" : "portal-action-card bg-card"}`}
                onClick={() => changeMode(SessionMode.SELF)}
                type="button"
              >
                <span className="block text-sm font-semibold text-foreground">Самостоятельно</span>
              </button>
              <button
                aria-pressed={mode === SessionMode.SUPERVISED}
                className={`rounded-xl border p-3 text-left transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${mode === SessionMode.SUPERVISED ? "border-brand bg-muted" : "portal-action-card bg-card"}`}
                onClick={() => changeMode(SessionMode.SUPERVISED)}
                type="button"
              >
                <span className="block text-sm font-semibold text-foreground">
                  Под контролем преподавателя
                </span>
                <span className="mt-1 block text-xs leading-5 text-muted-foreground">
                  Укажите дату и время, когда студентам будет разрешено начать тест.
                </span>
              </button>
            </div>
          </section>
        )}

        {validTargetSelection && needsAvailabilityWindow && (
          <div className="grid items-start gap-3 md:grid-cols-3">
            <SessionDatePicker
              label="Дата сессии"
              value={sessionDate}
              min={!initialSession ? dateInputValue(new Date()) : undefined}
              onChange={(value) => {
                setSessionDate(value);
                setOpeningTime("");
                setClosingTime("");
              }}
            />
            {canShowOpening && (
              <TimePicker
                label="Время открытия"
                value={openingTime}
                onChange={(value) => {
                  setOpeningTime(value);
                  setClosingTime("");
                }}
              />
            )}
            {canShowClosing && (
              <TimePicker label="Время закрытия" value={closingTime} onChange={setClosingTime} />
            )}
          </div>
        )}

        {canShowAttemptSettings && needsAvailabilityWindow && !validWindow && (
          <p className="m-0 rounded-lg bg-amber-50 dark:bg-amber-950 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
            Время закрытия должно быть позже времени открытия и не должно быть в прошлом.
          </p>
        )}

        {canShowAttemptSettings && isGiaVariant && (
          <p className="m-0 rounded-lg bg-violet-50 dark:bg-violet-950 px-3 py-2 text-sm text-violet-800 dark:text-violet-200">
            Вариант содержит фиксированный набор из {questionCountTitle(testQuestionCount)}. Для
            сессии будет выдан весь вариант.
          </p>
        )}
        {canShowAttemptSettings && (
          <div
            className={`grid items-start gap-3 ${isGiaVariant ? "sm:grid-cols-1" : "sm:grid-cols-2"}`}
          >
            <div className="space-y-1.5">
              <label
                className="block h-5 text-xs font-medium leading-5 text-muted-foreground"
                htmlFor="session-duration"
              >
                Время на попытку, минут
              </label>
              <input
                className={inputClass}
                id="session-duration"
                type="number"
                min={1}
                max={600}
                required
                value={durationMinutes}
                onChange={(event) => setDurationMinutes(Number(event.target.value))}
              />
            </div>
            {!isGiaVariant && (
              <div className="space-y-1.5">
                <div className="flex h-5 items-center justify-between gap-2 text-xs font-medium leading-5 text-muted-foreground">
                  <label htmlFor="session-question-count">
                    {sectionedTest ? "Максимум вопросов в варианте" : "Вопросов в одной попытке"}
                  </label>
                  <span className="h-5 rounded-full bg-muted px-2 text-[10px] leading-5 text-muted-foreground">
                    Всего в тесте: {questionCountTitle(testQuestionCount)}
                  </span>
                </div>
                <input
                  aria-invalid={!validQuestionCount}
                  className={inputClass}
                  id="session-question-count"
                  type="number"
                  min={1}
                  max={testQuestionCount}
                  required
                  value={questionCount}
                  onChange={(event) => {
                    const nextCount = Math.max(
                      0,
                      Math.min(testQuestionCount, Number(event.target.value) || 0),
                    );
                    setQuestionCount(nextCount);
                    if (sectionedTest)
                      setSectionQuotas((current) =>
                        initialSectionQuotaValues(sectionPools, current, nextCount),
                      );
                  }}
                />
              </div>
            )}
          </div>
        )}
        {canShowAttemptSettings && sectionedTest && (
          <section
            className="space-y-3 rounded-lg border border-border p-3"
            aria-label="Формирование варианта"
          >
            <header className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="m-0 text-sm font-semibold text-foreground">Формирование варианта</h3>
                <p className="mb-0 mt-0.5 text-xs text-muted-foreground">
                  Выберите, сколько вопросов включить из каждого раздела. Вариант сформируется
                  случайно.
                </p>
              </div>
              <span className="rounded-full bg-card px-2.5 py-1 text-xs font-medium text-muted-foreground">
                Выбрано {questionCountTitle(sectionQuotaTotal)} из{" "}
                {questionCountTitle(questionCount)}
              </span>
            </header>
            <div className="overflow-x-auto rounded-lg border border-border bg-card">
              <table className="w-full min-w-[34rem] border-collapse text-left text-sm">
                <thead className="bg-muted text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2" scope="col">
                      Раздел
                    </th>
                    <th className="px-3 py-2 text-right" scope="col">
                      В тесте
                    </th>
                    <th className="w-40 px-3 py-2" scope="col">
                      В вариант
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {sectionPools.map((pool, index) => (
                    <tr className="border-t" key={pool.section || "unassigned"}>
                      <th className="px-3 py-2 text-left font-medium text-foreground" scope="row">
                        {pool.label}
                      </th>
                      <td className="px-3 py-2 text-right text-muted-foreground">{pool.available}</td>
                      <td className="px-3 py-2">
                        <input
                          aria-label={`Число вопросов из раздела ${pool.label}`}
                          className={`${inputClass} h-9 !w-32 px-2.5 text-sm`}
                          type="number"
                          min={0}
                          max={pool.available}
                          step={1}
                          value={sectionQuotas[index]?.questionCount ?? 0}
                          onChange={(event) => {
                            const nextCount = Math.max(
                              0,
                              Math.min(pool.available, Number(event.target.value) || 0),
                            );
                            const nextQuotas = sectionQuotas.map((quota, quotaIndex) =>
                              quotaIndex === index ? { ...quota, questionCount: nextCount } : quota,
                            );
                            setSectionQuotas(nextQuotas);
                            setQuestionCount(
                              nextQuotas.reduce((total, quota) => total + quota.questionCount, 0),
                            );
                          }}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {canShowAttemptSettings && isExam && (
          <label className="portal-action-card flex cursor-pointer items-start gap-2.5 rounded-lg border border-border bg-card px-3 py-2.5 text-sm text-foreground">
            <input
              checked={showResult}
              className="mt-0.5 size-4 shrink-0 accent-blue-700"
              onChange={(event) => setShowResult(event.target.checked)}
              type="checkbox"
            />
            <span>
              <strong className="block font-medium text-foreground">
                Показывать результат в личном кабинете
              </strong>
              <span className="mt-0.5 block text-xs text-muted-foreground">
                Завершённый экзаменационный тест появится в кабинете после подтверждения отделом
                тестирования.
              </span>
            </span>
          </label>
        )}
        {canShowAttemptSettings && initialSession && (
          <Field label="Статус сессии">
            <select
              className={inputClass}
              value={status}
              onChange={(event) => setStatus(Number(event.target.value) as SessionStatus)}
            >
              <option value={SessionStatus.OPEN}>Открыта</option>
              <option value={SessionStatus.CLOSED}>Закрыта</option>
            </select>
          </Field>
        )}
        {canShowAttemptSettings && (
          <div className="flex justify-end gap-2 border-t pt-4">
            <Button type="button" variant="outline" onClick={onCancel}>
              Отмена
            </Button>
            <Button
              disabled={
                busy ||
                !validWindow ||
                !validQuestionCount ||
                !validTargetSelection ||
                groupsLoading
              }
            >
              {busy ? "Сохраняю…" : initialSession ? "Сохранить сессию" : "Выдать сессию"}
            </Button>
          </div>
        )}
      </form>
    </Card>
  );
}

function TimePicker({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const hour = value ? Number(value.slice(0, 2)) : new Date().getHours();
  const minute = value ? Number(value.slice(3, 5)) : 0;
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    <div className="min-w-0">
      <span className="mb-1.5 block text-xs font-medium text-muted-foreground">{label}</span>
      <Popover>
        <PopoverTrigger asChild>
          <button
            aria-label={`${label}: ${value || "выберите время"}`}
            className={`${inputClass} flex items-center justify-between gap-1.5 text-left`}
            type="button"
          >
            <span className={value ? "tabular-nums" : "text-muted-foreground"}>{value || "Выберите время"}</span>
            <Clock aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" aria-label={label}
          className="max-h-(--radix-popover-content-available-height) w-(--radix-popover-trigger-width) min-w-44 flex-row gap-2 overflow-auto p-3">
          <TimeColumn label="Часы" min={0} max={23} value={hour} choose={(h) => onChange(`${pad(h)}:${pad(minute)}`)} />
          <TimeColumn label="Минуты" min={0} max={59} value={minute} choose={(m) => onChange(`${pad(hour)}:${pad(m)}`)} />
        </PopoverContent>
      </Popover>
    </div>
  );
}

function SessionDatePicker({
  label,
  value,
  min,
  onChange,
}: {
  label: string;
  value: string;
  min?: string;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const selected = value ? new Date(value + "T00:00:00") : undefined;
  const earliest = min ? new Date(min + "T00:00:00") : undefined;
  const today = new Date();
  const tomorrow = new Date(today);
  tomorrow.setDate(today.getDate() + 1);
  const selectDate = (date: Date) => {
    onChange(dateInputValue(date));
    setOpen(false);
  };

  return (
    <Field label={label}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button type="button" className={`${inputClass} flex items-center justify-between gap-2 text-left font-normal`}>
            <span className={selected ? "truncate" : "truncate text-muted-foreground"}>
              {selected ? formatSessionDate(selected) : "Выберите дату"}
            </span>
            <CalendarDays aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" aria-label="Выбор даты сессии"
          className="max-h-(--radix-popover-content-available-height) w-fit max-w-[calc(100vw-1rem)] gap-0 overflow-auto p-0">
          <div className="flex gap-2 px-3 pt-3">
            {[today, tomorrow].map((date, index) => (
              <Button key={index} type="button" size="sm" className="flex-1"
                variant={value === dateInputValue(date) ? "default" : "outline"}
                disabled={!!earliest && date < earliest} onClick={() => selectDate(date)}>
                {index ? "Завтра" : "Сегодня"}
              </Button>
            ))}
          </div>
          <Calendar mode="single" required autoFocus selected={selected} defaultMonth={selected ?? earliest}
            startMonth={earliest} disabled={earliest ? { before: earliest } : undefined} onSelect={selectDate} />
        </PopoverContent>
      </Popover>
    </Field>
  );
}
