import { isExamTestType } from "./testing.utils";
import { memo, useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { create } from "@bufbuild/protobuf";
import { Archive as ArchiveIcon, ArrowLeft, BarChart3, BookOpen, CalendarDays, ChevronDown, Download, Eye, Pencil, RotateCcw, SlidersHorizontal, X } from "lucide-react";
import { SessionMode, SessionScope, SessionStatus, TestType } from "./test.api";
import type { SessionStudentTarget, Test, TestSession, TestSummary } from "./test.api";
import { SessionStudentTargetSchema } from "@fesmu/contract/test/entity/test.entity_pb";
import { useUserProvider } from "@/widgets/session";
import { UserPermission, UserStudentStatus } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { educationCourseTitle, educationFacultyOptionLabels } from "@/widgets/education/education.catalog";
import { Button } from "@/shared/ui/button";
import { CommonPopover } from "@/shared/components/menu";
import { Card } from "@/shared/ui/card";
import { useTestingLanguage } from "@/widgets/test/testing-i18n";
import type { CatalogCategory, SessionTargetDraft, DatePreset } from "./testing.types";
import { EmptyPanel, Field, SessionDatePicker, TestingPagination, TimePicker, inputClass } from "./test-common.ui";
import { TestingSteps } from "./testing-workspace.ui";
import { sectionQuestionPools, initialSectionQuotaValues, dateInputValue, dateMatchesRange, disciplineTitle, errorMessage, formatSessionClock, formatSessionDate, groupCountTitle, groupSessionsByDate, localDateTimeValue, questionCountTitle, sessionCountTitle, sessionDate, sessionWindowState, testCategoryTitle, timeInputValue, timestampDate } from "./testing.utils";
import { EducationFilterSelects } from "./test-catalog.ui";
import { useCommonAccess } from "@/shared/components/wrapper";

export function SessionIssueForm({ test, initialSession, busy, onCancel, onIssue, onUpdate }: { test: TestSummary | Test; initialSession?: TestSession; busy: boolean; onCancel: () => void; onIssue: (test: Test | TestSummary, mode: SessionMode, targetScope: SessionScope, targets: SessionTargetDraft[], durationMinutes: number, questionCount: number, opensAt: Date | null, closesAt: Date | null, showResult: boolean, studentRecordBooks: string[], sectionQuotas: { section: string; questionCount: number }[], randomPerStudent?: boolean) => Promise<void>; onUpdate?: (sessionId: bigint, mode: SessionMode, targetScope: SessionScope, targets: SessionTargetDraft[], durationMinutes: number, questionCount: number, opensAt: Date | null, closesAt: Date | null, status: SessionStatus, showResult: boolean, studentRecordBooks: string[], sectionQuotas: { section: string; questionCount: number }[]) => Promise<void> }) {
  const { tr, language } = useTestingLanguage();
  const [step, setStep] = useState(0);
  const [groupQuery, setGroupQuery] = useState("");
  const [groupPage, setGroupPage] = useState(1);
  const [groupPageSize, setGroupPageSize] = useState(25);
  const listStudentGroups = useUserProvider((state) => state.listStudentGroups);
  const listStudentGroupMembers = useUserProvider((state) => state.listStudentGroupMembers);
  const searchStudentProfiles = useUserProvider((state) => state.searchStudentProfiles);
  const isExam = isExamTestType(test.type);
  const isGiaVariant = test.type === TestType.GIA && test.variantSourceTestId > 0n;
  const isStructured = test.variantSourceTestId === 0n && (initialSession ? initialSession.sectionQuotas.length > 0 && test.sectionQuotas.length > 0 : test.sectionQuotas.length > 0);
  const [mixVariants, setMixVariants] = useState(initialSession?.randomPerStudent ?? false);
  const testQuestionCount = isStructured ? (initialSession?.questionCount ?? test.sectionQuotas.reduce((sum, quota) => sum + quota.questionCount, 0)) : "questions" in test ? test.questions.length : test.questionCount;
  const fullPreExam = test.type === TestType.PRE_EXAM && !isStructured && !initialSession;
  const sectionPools = sectionQuestionPools(test);
  const sectionedTest = test.type === TestType.GIA && !isGiaVariant && !isStructured && Boolean(initialSession) && sectionPools.some((pool) => pool.section !== "");
  const initialOpen = timestampDate(initialSession?.opensAt);
  const initialClose = timestampDate(initialSession?.closesAt);
  const [mode, setMode] = useState<SessionMode>(initialSession?.mode ?? (isExam ? SessionMode.SUPERVISED : SessionMode.SELF));
  const initialHasWindow = initialSession?.mode === SessionMode.SUPERVISED;
  const [targetScope, setTargetScope] = useState<SessionScope>(initialSession?.targetScope ?? SessionScope.UNSPECIFIED);
  const [durationMinutes, setDurationMinutes] = useState(initialSession?.durationMinutes ?? 20);
  const [questionCount, setQuestionCount] = useState(initialSession?.questionCount ?? testQuestionCount);
  const [sectionQuotas, setSectionQuotas] = useState(() => sectionedTest ? initialSectionQuotaValues(sectionPools, initialSession?.sectionQuotas, initialSession?.questionCount ?? testQuestionCount) : []);
  const sectionQuotaTotal = sectionQuotas.reduce((total, quota) => total + quota.questionCount, 0);
  const effectiveQuestionCount = sectionedTest ? sectionQuotaTotal : (isGiaVariant || isStructured || fullPreExam) ? testQuestionCount : questionCount;
  const sectionQuotaInputs = sectionedTest ? sectionQuotas : [];
  const showResult = !isExam;
  const [sessionDate, setSessionDate] = useState(initialHasWindow && initialOpen ? dateInputValue(initialOpen) : "");
  const [openingTime, setOpeningTime] = useState(initialHasWindow && initialOpen ? timeInputValue(initialOpen) : "");
  const [closingTime, setClosingTime] = useState(initialHasWindow && initialClose ? timeInputValue(initialClose) : "");
  const [status, setStatus] = useState<SessionStatus>(initialSession?.status ?? SessionStatus.OPEN);
  const [availableGroups, setAvailableGroups] = useState<string[]>([]);
  const [selectedGroups, setSelectedGroups] = useState<string[]>(initialSession?.targets.map((target) => target.groupCode) ?? []);
  const initialStudents = initialSession?.students.length ? initialSession.students : initialSession?.student ? [initialSession.student] : [];
  const [selectedStudents, setSelectedStudents] = useState<SessionStudentTarget[]>(initialStudents);
  const [studentSearchQuery, setStudentSearchQuery] = useState("");
  const [studentSearchGroup, setStudentSearchGroup] = useState("");
  const [studentResults, setStudentResults] = useState<SessionStudentTarget[]>([]);
  const [studentSearchBusy, setStudentSearchBusy] = useState(false);
  const [addingGroup, setAddingGroup] = useState(false);
  const [studentSearchError, setStudentSearchError] = useState("");
  const studentGroupRequestId = useRef(0);
  const [groupsLoading, setGroupsLoading] = useState(false);
  const [groupsError, setGroupsError] = useState("");
  const hasAudience = targetScope === SessionScope.COURSE || (targetScope === SessionScope.GROUPS && selectedGroups.length > 0) || (targetScope === SessionScope.STUDENT && selectedStudents.length > 0);
  const validTargetSelection = hasAudience;
  const needsAvailabilityWindow = isExam || mode === SessionMode.SUPERVISED;
  const opensAt = needsAvailabilityWindow ? localDateTimeValue(sessionDate, openingTime) : null;
  const closesAt = needsAvailabilityWindow ? localDateTimeValue(sessionDate, closingTime) : null;
  const validWindow = !needsAvailabilityWindow || Boolean(opensAt && closesAt && opensAt < closesAt && (status === SessionStatus.CLOSED || closesAt > new Date()));
  const validQuestionCount = Number.isInteger(effectiveQuestionCount) && effectiveQuestionCount >= 1 && effectiveQuestionCount <= testQuestionCount && (!sectionedTest || sectionQuotaTotal === questionCount);
  const canShowOpening = validTargetSelection && needsAvailabilityWindow && Boolean(sessionDate);
  const canShowClosing = canShowOpening && Boolean(openingTime);
  const canShowAttemptSettings = validTargetSelection && (!needsAvailabilityWindow || Boolean(sessionDate && openingTime && closingTime));
  const matchingGroups = availableGroups.filter((group) => group.toLocaleLowerCase().includes(groupQuery.trim().toLocaleLowerCase()));
  const groupPageCount = Math.max(1, Math.ceil(matchingGroups.length / groupPageSize));
  const currentGroupPage = Math.min(groupPage, groupPageCount);
  const visibleGroups = matchingGroups.slice((currentGroupPage - 1) * groupPageSize, currentGroupPage * groupPageSize);
  const validDuration = Number.isInteger(durationMinutes) && durationMinutes >= 1 && durationMinutes <= 600;
  const canReview = validTargetSelection && !groupsLoading && validWindow && validQuestionCount && validDuration;
  const formattedDate = (date: Date | null) => date ? date.toLocaleString(language === "zh" ? "zh-CN" : language === "en" ? "en-US" : "ru-RU") : "—";

  const searchStudents = async () => {
    const requestId = ++studentGroupRequestId.current;
    setStudentSearchError("");
    setStudentSearchBusy(true);
    try {
      const response = await searchStudentProfiles(studentSearchQuery.trim(), Number(test.faculty), studentSearchGroup);
      if (requestId !== studentGroupRequestId.current) return;
      const candidates = response.students.flatMap((profile) => {
        const student = profile.student;
        const user = profile.user;
        if (!student || !user || student.status !== UserStudentStatus.STUDYING || Number(student.course) !== Number(test.course) || !student.recordBook) return [];
        return [create(SessionStudentTargetSchema, {
          userId: student.userId, fullName: [user.lastName, user.firstName, user.patronymic ?? ""].filter(Boolean).join(" "),
          recordBook: student.recordBook, groupCode: student.group, faculty: student.faculty || educationFacultyOptionLabels[student.facultyCode] || "",
          facultyCode: student.facultyCode, course: student.course, educationForm: "", admissionYear: student.admissionYear,
        })];
      });
      setStudentResults(candidates);
    } catch (cause) {
      if (requestId !== studentGroupRequestId.current) return;
      setStudentResults([]);
      setStudentSearchError(errorMessage(cause));
    } finally {
      if (requestId === studentGroupRequestId.current) setStudentSearchBusy(false);
    }
  };

  const loadStudentGroup = useCallback(async (groupCode: string) => {
    const requestId = ++studentGroupRequestId.current;
    setStudentSearchBusy(true);
    setStudentSearchError("");
    try {
      const members = await listStudentGroupMembers(test.faculty, test.course, groupCode ? [groupCode] : []);
      if (requestId !== studentGroupRequestId.current) return;
      setStudentResults(members.map((member) => create(SessionStudentTargetSchema, {
        userId: member.userId, fullName: member.fullName, recordBook: member.recordBook,
        groupCode: member.groupCode, faculty: educationFacultyOptionLabels[test.faculty] ?? "",
        facultyCode: test.faculty, course: test.course, educationForm: "",
      })));
    } catch (cause) {
      if (requestId !== studentGroupRequestId.current) return;
      setStudentResults([]);
      setStudentSearchError(errorMessage(cause));
    } finally {
      if (requestId === studentGroupRequestId.current) setStudentSearchBusy(false);
    }
  }, [listStudentGroupMembers, test.course, test.faculty]);

  const addWholeStudentGroup = async () => {
    if (!studentSearchGroup) return;
    const requestId = studentGroupRequestId.current;
    setAddingGroup(true);
    setStudentSearchError("");
    try {
      const members = await listStudentGroupMembers(test.faculty, test.course, [studentSearchGroup]);
      if (requestId !== studentGroupRequestId.current) return;
      const targets = members.map((member) => create(SessionStudentTargetSchema, {
        userId: member.userId, fullName: member.fullName, recordBook: member.recordBook,
        groupCode: member.groupCode, faculty: educationFacultyOptionLabels[test.faculty] ?? "",
        facultyCode: test.faculty, course: test.course, educationForm: "",
      }));
      setSelectedStudents((current) => {
        const byId = new Map(current.map((student) => [student.userId, student]));
        for (const student of targets) byId.set(student.userId, student);
        return [...byId.values()];
      });
    } catch (cause) {
      if (requestId === studentGroupRequestId.current) setStudentSearchError(errorMessage(cause));
    } finally {
      setAddingGroup(false);
    }
  };

  useEffect(() => {
    if (targetScope !== SessionScope.GROUPS && targetScope !== SessionScope.STUDENT) return;
    let cancelled = false;
    setGroupsLoading(true);
    setGroupsError("");
    setAvailableGroups([]);
    void listStudentGroups(test.faculty, test.course)
      .then((groups) => { if (!cancelled) setAvailableGroups([...new Set([...groups, ...(initialSession?.targets.map((target) => target.groupCode) ?? [])])]); })
      .catch((cause) => { if (!cancelled) setGroupsError(errorMessage(cause)); })
      .finally(() => { if (!cancelled) setGroupsLoading(false); });
    return () => { cancelled = true; };
  }, [targetScope, test.faculty, test.course, listStudentGroups, initialSession]);

  useEffect(() => {
    if ((targetScope === SessionScope.STUDENT || (targetScope === SessionScope.GROUPS && studentSearchGroup)) && !groupsLoading && availableGroups.length > 0) void loadStudentGroup(studentSearchGroup);
  }, [targetScope, groupsLoading, availableGroups.length, studentSearchGroup, loadStudentGroup]);

  const changeMode = (nextMode: SessionMode) => {
    setMode(nextMode);
    setSessionDate("");
    setOpeningTime("");
    setClosingTime("");
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (step === 0) { if (validTargetSelection && !groupsLoading) setStep(1); return; }
    if (step === 1) { if (canReview) setStep(2); return; }
    if (!canReview) return;
    if (!window.confirm(tr(initialSession ? "Сохранить изменения сессии?" : "Выдать выбранные тесты студентам?"))) return;
    const targets = targetScope === SessionScope.GROUPS ? selectedGroups.map((groupCode) => {
      const previous = initialSession?.targets.find((target) => target.groupCode === groupCode);
      return {
        groupCode, faculty: previous?.faculty || educationFacultyOptionLabels[test.faculty] || "", specialty: previous?.specialty ?? "",
        discipline: previous?.discipline || disciplineTitle(test.discipline, test.subject), semester: previous?.semester ?? "",
      };
    }) : [];
    const studentRecordBooks = targetScope === SessionScope.STUDENT || targetScope === SessionScope.GROUPS ? selectedStudents.map((student) => student.recordBook) : [];
    if (initialSession && onUpdate) {
      void onUpdate(initialSession.id, mode, targetScope, targets, durationMinutes, effectiveQuestionCount, opensAt, closesAt, status, showResult, studentRecordBooks, sectionQuotaInputs);
    } else if ("questions" in test) {
      void onIssue(test, mode, targetScope, targets, durationMinutes, effectiveQuestionCount, opensAt, closesAt, showResult, studentRecordBooks, sectionQuotaInputs, isStructured && mixVariants);
    }
  };

  return <Card className="w-full overflow-visible p-3.5 sm:p-4">
    <form className="space-y-4" onSubmit={submit}>
      <header className="flex items-start justify-between gap-3"><div><h2 className="m-0 text-lg font-semibold text-slate-900">{initialSession ? tr("Редактировать сессию") : tr("Выдать тестирование")}</h2><p className="mb-0 mt-1 text-sm text-slate-500">{test.title} · {tr(disciplineTitle(test.discipline, test.subject))} · {tr(educationFacultyOptionLabels[test.faculty] ?? "Факультет не указан")} · {tr(educationCourseTitle(test.course))}</p></div><Button aria-label={tr("Назад к списку сессий")} className="shrink-0 gap-2" type="button" variant="outline" onClick={onCancel}><ArrowLeft aria-hidden="true" className="size-4" />{tr("Назад")}</Button></header>
      <TestingSteps steps={["Аудитория", "Параметры", "Проверка"]} current={step} />

      {step === 0 && <>
      <div className="pt-1"><Field label={tr("Кому назначить")}><select className={inputClass} required value={targetScope} onChange={(event) => { studentGroupRequestId.current += 1; setStudentSearchBusy(false); setTargetScope(Number(event.target.value) as SessionScope); setSelectedGroups([]); setSelectedStudents([]); setStudentResults([]); setStudentSearchQuery(""); setStudentSearchGroup(""); setStudentSearchError(""); setSessionDate(""); setOpeningTime(""); setClosingTime(""); setGroupQuery(""); setGroupPage(1); }}><option value={SessionScope.UNSPECIFIED}>{tr("Выберите аудиторию")}</option><option value={SessionScope.COURSE}>{tr("Всему курсу")}</option><option value={SessionScope.GROUPS}>{tr("Отдельным группам")}</option><option value={SessionScope.STUDENT}>{tr("Отдельным студентам")}</option></select></Field></div>

      {(targetScope === SessionScope.STUDENT || targetScope === SessionScope.GROUPS) && <section className="space-y-3 rounded-lg border border-slate-200 p-3">
        {targetScope === SessionScope.GROUPS && <h3 className="m-0 text-sm font-semibold text-slate-800">{tr("Дополнительные студенты")}</h3>}
        <div className="grid items-end gap-2 sm:grid-cols-[minmax(12rem,1fr)_minmax(12rem,1.3fr)_auto]">
          <Field label={tr("Группа")}><select className={inputClass} value={studentSearchGroup} onChange={(event) => { studentGroupRequestId.current += 1; setStudentSearchBusy(false); setStudentSearchGroup(event.target.value); setStudentSearchQuery(""); setStudentResults([]); }}><option value="">{tr("Все группы курса")}</option>{availableGroups.map((group) => <option key={group} value={group}>{group}</option>)}</select></Field>
          <Field label={tr("Поиск по ФИО или зачётной книжке")}><input autoComplete="off" className={inputClass} onChange={(event) => setStudentSearchQuery(event.target.value)} placeholder={tr("Фамилия, имя или номер")} value={studentSearchQuery} /></Field>
          <Button className="shrink-0" disabled={studentSearchBusy || (!studentSearchQuery.trim() && !studentSearchGroup)} onClick={() => void searchStudents()} type="button" variant="outline">{studentSearchBusy ? tr("Ищу…") : tr("Найти")}</Button>
        </div>
        {groupsError && <p className="m-0 text-sm text-red-700" role="alert">{tr(groupsError)}</p>}
        {studentSearchError && <p className="m-0 text-sm text-red-700" role="alert">{tr(studentSearchError)}</p>}
        {studentSearchGroup && <Button type="button" variant="outline" disabled={addingGroup || groupsLoading} onClick={() => void addWholeStudentGroup()}>{addingGroup ? tr("Ищу…") : tr("Выбрать всю группу")}</Button>}
        {studentResults.length > 0 ? <div className="grid max-h-56 gap-1.5 overflow-y-auto sm:grid-cols-2">
          {studentResults.map((student) => {
            const selected = selectedStudents.some((item) => item.userId === student.userId);
            return <label className={`flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 text-sm ${selected ? "border-emerald-200 bg-emerald-50" : "border-slate-200 bg-white"}`} key={student.userId.toString()}>
              <input checked={selected} className="mt-0.5 size-4 shrink-0 accent-blue-700" onChange={(event) => setSelectedStudents((current) => event.target.checked ? current.some((item) => item.userId === student.userId) ? current : [...current, student] : current.filter((item) => item.userId !== student.userId))} type="checkbox" />
              <span className="min-w-0"><strong className="block font-medium text-slate-900">{student.fullName}</strong><span className="block text-xs text-slate-500">{tr("Зачётка")} {student.recordBook} {tr("· группа")} {student.groupCode}</span></span>
            </label>;
          })}
        </div> : !studentSearchBusy && (studentSearchQuery.trim() || studentSearchGroup) && !studentSearchError && <p className="m-0 text-sm text-slate-500">{tr("По заданным условиям студенты не найдены.")}</p>}
        {groupsLoading && <p className="m-0 text-xs text-slate-500">{tr("Загружаю список групп…")}</p>}
        {selectedStudents.length > 0 && <div className="space-y-2 border-t border-slate-200 pt-3" aria-label={tr("Выбранные студенты")}>
          <h3 className="m-0 text-sm font-semibold text-slate-800">{tr("Выбранные студенты")} · {selectedStudents.length}</h3>
          <div className="flex flex-wrap gap-1.5">{selectedStudents.map((student) => <button className="rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-900 ring-1 ring-inset ring-emerald-200" key={student.userId.toString()} onClick={() => setSelectedStudents((current) => current.filter((item) => item.userId !== student.userId))} type="button" title={tr("Убрать студента из списка")}>{student.fullName} · {student.recordBook} ×</button>)}</div>
        </div>}
      </section>}

      {targetScope === SessionScope.GROUPS && <section className="space-y-3 rounded-lg border border-slate-200 p-3">
        <header className="flex flex-wrap items-center justify-between gap-2"><h3 className="m-0 text-sm font-semibold text-slate-800">{tr("Выберите группы")}</h3><span className="rounded-full bg-white px-2.5 py-1 text-xs text-slate-600">{tr("Выбрано:")} {selectedGroups.length}</span></header>
        {!groupsLoading && !groupsError && availableGroups.length > 0 && <>
          <Field label={tr("Поиск по группе")}><input className={inputClass} type="search" value={groupQuery} onChange={(event) => { setGroupQuery(event.target.value); setGroupPage(1); }} placeholder={tr("Введите название группы")} /></Field>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => setSelectedGroups((current) => [...new Set([...current, ...matchingGroups])])}>{tr("Выбрать все найденные")}</Button>
            <Button type="button" variant="outline" onClick={() => setSelectedGroups([])}>{tr("Снять выбор")}</Button>
          </div>
        </>}
        {groupsLoading ? <p className="m-0 text-sm text-slate-500">{tr("Загружаю группы из MDM…")}</p>
          : groupsError ? <p className="m-0 text-sm text-red-700" role="alert">{tr(groupsError)}</p>
            : availableGroups.length === 0 ? <p className="m-0 text-sm text-slate-500">{tr("Для этого факультета и курса группы не найдены.")}</p>
              : <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
                {visibleGroups.map((group) => <label className="flex cursor-pointer items-center gap-2 rounded-lg bg-white px-3 py-2 text-sm text-slate-700" key={group}>
                  <input checked={selectedGroups.includes(group)} className="size-4 accent-blue-700" onChange={(event) => setSelectedGroups((current) => event.target.checked ? [...current, group] : current.filter((item) => item !== group))} type="checkbox" />
                  <span>{group}</span>
                </label>)}
              </div>}
        {!groupsLoading && matchingGroups.length === 0 && availableGroups.length > 0 && <p className="m-0 text-sm text-slate-600">{tr("По заданным условиям групп нет.")}</p>}
        {matchingGroups.length > 10 && <TestingPagination page={currentGroupPage} pageCount={groupPageCount} pageSize={groupPageSize} totalItems={matchingGroups.length} onPageChange={setGroupPage} onPageSizeChange={(size) => { setGroupPageSize(size); setGroupPage(1); }} />}
      </section>}
      </>}

      {step === 1 && <>
      {validTargetSelection && !isExam && <section className="space-y-2.5" aria-labelledby="session-mode-title">
        <div><h3 className="m-0 text-sm font-semibold text-slate-800" id="session-mode-title">{tr("Как проходит тестирование")}</h3><p className="mb-0 mt-1 text-xs text-slate-500">{tr("Выберите формат для студентов выбранной аудитории.")}</p></div>
        <div className="grid gap-2 sm:grid-cols-2">
          <button aria-pressed={mode === SessionMode.SELF} className={`rounded-xl border p-3 text-left transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${mode === SessionMode.SELF ? "border-blue-500 bg-blue-50 ring-2 ring-blue-100" : "border-slate-200 bg-white hover:bg-slate-50"}`} onClick={() => changeMode(SessionMode.SELF)} type="button">
            <span className="block text-sm font-semibold text-slate-900">{tr("Самостоятельно")}</span>
          </button>
          <button aria-pressed={mode === SessionMode.SUPERVISED} className={`rounded-xl border p-3 text-left transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${mode === SessionMode.SUPERVISED ? "border-blue-500 bg-blue-50 ring-2 ring-blue-100" : "border-slate-200 bg-white hover:bg-slate-50"}`} onClick={() => changeMode(SessionMode.SUPERVISED)} type="button">
            <span className="block text-sm font-semibold text-slate-900">{tr("Под контролем преподавателя")}</span><span className="mt-1 block text-xs leading-5 text-slate-600">{tr("Укажите дату и время, когда студентам будет разрешено начать тест.")}</span>
          </button>
        </div>
      </section>}

      {validTargetSelection && needsAvailabilityWindow && <div className="grid items-start gap-3 md:grid-cols-3">
        <SessionDatePicker label={tr("Дата сессии")} value={sessionDate} min={!initialSession ? dateInputValue(new Date()) : undefined} onChange={(value) => { setSessionDate(value); setOpeningTime(""); setClosingTime(""); }} />
        {canShowOpening && <TimePicker label={tr("Время открытия")} value={openingTime} onChange={(value) => { setOpeningTime(value); setClosingTime(""); }} />}
        {canShowClosing && <TimePicker label={tr("Время закрытия")} value={closingTime} onChange={setClosingTime} />}
      </div>}

      {canShowAttemptSettings && needsAvailabilityWindow && !validWindow && <p className="m-0 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">{tr("Время закрытия должно быть позже времени открытия и не должно быть в прошлом.")}</p>}

      {(isStructured || isGiaVariant) && <section className="space-y-2" aria-label={tr("Распределение вопросов")}>
        {initialSession || isGiaVariant ? <>
          <h3 className="m-0 text-sm font-semibold text-slate-900">{tr("Распределение вопросов")}</h3>
          <p className="m-0 text-sm text-slate-600">{mixVariants ? tr("Случайные вопросы для каждого студента") : tr("Один набор вопросов для всей сессии")}</p>
        </> : <>
          <Field label={tr("Распределение вопросов")}><select className={inputClass} value={mixVariants ? "individual" : "shared"} onChange={(event) => setMixVariants(event.target.value === "individual")}>
            <option value="shared">{tr("Вариант для сессии")}</option>
            <option value="individual">{tr("Вариант для каждого студента")}</option>
          </select></Field>
        </>}
      </section>}
      {canShowAttemptSettings && <div className={`grid items-start gap-3 ${isGiaVariant || isStructured ? "sm:grid-cols-1" : "sm:grid-cols-2"}`}>
        <div className="space-y-1.5"><label className="block h-5 text-xs font-medium leading-5 text-slate-600" htmlFor="session-duration">{tr("Время на попытку, минут")}</label><input className={inputClass} id="session-duration" type="number" min={1} max={600} required value={durationMinutes} onChange={(event) => setDurationMinutes(Number(event.target.value))} /></div>
        {!isGiaVariant && !isStructured && !fullPreExam && <div className="space-y-1.5">
          <div className="flex h-5 items-center justify-between gap-2 text-xs font-medium leading-5 text-slate-600"><label htmlFor="session-question-count">{sectionedTest ? tr("Максимум вопросов в варианте") : tr("Вопросов в одной попытке")}</label><span className="h-5 rounded-full bg-slate-100 px-2 text-[10px] leading-5 text-slate-500">{tr("Всего в тесте:")} {tr(questionCountTitle(testQuestionCount))}</span></div>
          <input aria-invalid={!validQuestionCount} className={inputClass} id="session-question-count" type="number" min={1} max={testQuestionCount} required value={questionCount} onChange={(event) => {
            const nextCount = Math.max(0, Math.min(testQuestionCount, Number(event.target.value) || 0));
            setQuestionCount(nextCount);
            if (sectionedTest) setSectionQuotas((current) => initialSectionQuotaValues(sectionPools, current, nextCount));
          }} />
        </div>}
      </div>}
      {canShowAttemptSettings && sectionedTest && <section className="space-y-3 rounded-lg border border-slate-200 p-3" aria-label={tr("Формирование варианта")}>
        <header className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="m-0 text-sm font-semibold text-slate-800">{tr("Формирование варианта")}</h3><p className="mb-0 mt-0.5 text-xs text-slate-500">{tr("Выберите, сколько вопросов включить из каждого раздела. Вариант сформируется случайно.")}</p></div><span className="rounded-full bg-white px-2.5 py-1 text-xs font-medium text-slate-600">{tr("Выбрано")} {tr(questionCountTitle(sectionQuotaTotal))} {tr("из")} {tr(questionCountTitle(questionCount))}</span></header>
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full min-w-[34rem] border-collapse text-left text-sm">
            <thead className="bg-slate-100 text-xs font-semibold uppercase tracking-wide text-slate-600"><tr><th className="px-3 py-2" scope="col">{tr("Раздел")}</th><th className="px-3 py-2 text-right" scope="col">{tr("В тесте")}</th><th className="w-40 px-3 py-2" scope="col">{tr("В вариант")}</th></tr></thead>
            <tbody>{sectionPools.map((pool, index) => <tr className="border-t border-slate-100" key={pool.section || "unassigned"}>
              <th className="px-3 py-2 text-left font-medium text-slate-800" scope="row">{pool.label}</th>
              <td className="px-3 py-2 text-right text-slate-500">{pool.available}</td>
              <td className="px-3 py-2"><input aria-label={tr`Число вопросов из раздела ${pool.label}`} className={`${inputClass} h-9 !w-32 px-2.5 text-sm`} type="number" min={0} max={pool.available} step={1} value={sectionQuotas[index]?.questionCount ?? 0} onChange={(event) => {
                const nextCount = Math.max(0, Math.min(pool.available, Number(event.target.value) || 0));
                const nextQuotas = sectionQuotas.map((quota, quotaIndex) => quotaIndex === index ? { ...quota, questionCount: nextCount } : quota);
                setSectionQuotas(nextQuotas);
                setQuestionCount(nextQuotas.reduce((total, quota) => total + quota.questionCount, 0));
              }} /></td>
            </tr>)}</tbody>
          </table>
        </div>
      </section>}

      {canShowAttemptSettings && initialSession && <Field label={tr("Статус сессии")}><select className={inputClass} value={status} onChange={(event) => setStatus(Number(event.target.value) as SessionStatus)}><option value={SessionStatus.OPEN}>{tr("Открыта")}</option><option value={SessionStatus.CLOSED}>{tr("Закрыта")}</option></select></Field>}
      </>}
      {step === 2 && <div className="pt-2"><section className="testing-panel space-y-3">
        <h3 className="m-0 text-base font-semibold">{tr("Проверьте параметры сессии")}</h3>
        <dl className="m-0 grid gap-2 sm:grid-cols-2">
          <div><dt className="testing-help">{tr("Аудитория")}</dt><dd className="m-0 font-semibold">{targetScope === SessionScope.COURSE ? tr("Весь курс") : [...(targetScope === SessionScope.GROUPS ? selectedGroups : []), ...selectedStudents.map((student) => student.fullName)].join(", ")}</dd></div>
          <div><dt className="testing-help">{tr("Формат")}</dt><dd className="m-0 font-semibold">{mode === SessionMode.SUPERVISED ? tr("Под контролем преподавателя") : tr("Самостоятельно")}</dd></div>
          <div><dt className="testing-help">{tr("Время на попытку, минут")}</dt><dd className="m-0 font-semibold">{durationMinutes}</dd></div>
          <div><dt className="testing-help">{tr("Вопросов")}</dt><dd className="m-0 font-semibold">{effectiveQuestionCount}</dd></div>
          {needsAvailabilityWindow && <div className="sm:col-span-2"><dt className="testing-help">{tr("Окно прохождения")}</dt><dd className="m-0 font-semibold">{formattedDate(opensAt)} — {formattedDate(closesAt)}</dd></div>}
          {isStructured && <div className="sm:col-span-2"><dt className="testing-help">{tr("Распределение вопросов")}</dt><dd className="m-0 font-semibold">{mixVariants ? tr("Вариант для каждого студента") : tr("Вариант для сессии")}</dd></div>}
        </dl>
      </section></div>}
      <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-4">
        <Button type="button" variant="outline" onClick={step ? () => setStep(step - 1) : onCancel}>{step ? tr("Назад") : tr("Отмена")}</Button>
        {step < 2 ? <Button type="submit" className="testing-primary" disabled={step === 0 ? !validTargetSelection || groupsLoading : !canReview}>{tr("Далее")}</Button>
          : <Button type="submit" className="testing-primary" disabled={busy || !canReview}>{busy ? tr("Сохраняю…") : initialSession ? tr("Сохранить сессию") : tr("Выдать сессию")}</Button>}
      </div>
    </form>
  </Card>;
}


export function ManagerSessions({ category, sessions, busy, onClose, onStatistics, onDownloadProtocol, onEditSession, onViewTest, onEditTest, onArchive }: { category: CatalogCategory; sessions: TestSession[]; busy: boolean; onClose: (session: TestSession) => void; onStatistics: (session: TestSession) => void; onDownloadProtocol: (session: TestSession) => void; onEditSession: (session: TestSession) => void; onViewTest: (session: TestSession) => void; onEditTest: (session: TestSession) => void; onArchive: (session: TestSession) => void }) {
  const { tr } = useTestingLanguage();
  const access = useCommonAccess();
  const reviewOnly = ![UserPermission.TEST_MANAGE, UserPermission.TEST_CURRENT_MANAGE, UserPermission.TEST_EXAM_MANAGE].some(access.hasPermission);
  const [datePreset, setDatePreset] = useState<DatePreset>("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [facultyFilter, setFacultyFilter] = useState("all");
  const [courseFilter, setCourseFilter] = useState("all");
  const [createdSort, setCreatedSort] = useState<"newest" | "oldest">("newest");
  const [query, setQuery] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [pageSize, setPageSize] = useState(25);
  const [pageState, setPageState] = useState({ key: "", page: 1 });
  const categorySessions = sessions.filter((session) => {
    if (category === "current") return session.type === TestType.CURRENT;
    if (category === "gia") return session.type === TestType.GIA;
    if (category === "exam") return session.type === TestType.PRE_EXAM || session.type === TestType.EXAM;
    return !isExamTestType(session.type) || session.type !== TestType.GIA;
  });
  const filteredSessions = categorySessions.filter((session) =>
    (facultyFilter === "all" || String(session.faculty) === facultyFilter) &&
    (courseFilter === "all" || String(session.course) === courseFilter),
  ).sort((a, b) => {
    const difference = (timestampDate(a.createdAt)?.getTime() ?? 0) - (timestampDate(b.createdAt)?.getTime() ?? 0);
    return createdSort === "newest" ? -difference : difference;
  });
  const search = query.trim().toLocaleLowerCase();
  const visibleSessions = filteredSessions.filter((session) => dateMatchesRange(sessionDate(session), datePreset, dateFrom, dateTo) &&
    [session.testTitle, ...session.targets.map((target) => target.groupCode), ...session.students.map((student) => student.fullName)].some((value) => value.toLocaleLowerCase().includes(search)));
  const filterKey = [query, facultyFilter, courseFilter, datePreset, dateFrom, dateTo, createdSort].join("\u0000");
  const pageCount = Math.max(1, Math.ceil(visibleSessions.length / pageSize));
  const page = Math.min(pageState.key === filterKey ? pageState.page : 1, pageCount);
  const sessionsToRender = visibleSessions.slice((page - 1) * pageSize, page * pageSize);
  const resetFilters = () => {
    setQuery(""); setFacultyFilter("all"); setCourseFilter("all"); setDatePreset("all");
    setDateFrom(""); setDateTo(""); setCreatedSort("newest");
  };
  const activeFilterCount = Number(facultyFilter !== "all") + Number(courseFilter !== "all") + Number(datePreset !== "all" || Boolean(dateFrom || dateTo)) + Number(createdSort !== "newest");
  const hasAnyFilters = activeFilterCount > 0 || Boolean(query.trim());
  const focusedExamSection = category === "gia";
  const dateGroups = groupSessionsByDate(sessionsToRender, createdSort);

  return <div className="space-y-5" aria-label={tr("Выданные сессии")}>
      <section aria-label={tr("Открытый раздел сессий")} className="space-y-4">
        <div className={focusedExamSection ? "space-y-3 rounded-xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4" : "space-y-2"}>
        {focusedExamSection && <header>
          <h2 className="m-0 flex items-center gap-2 text-base font-semibold text-slate-900"><span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-violet-500" />{tr("ГИА")}</h2>
          <p className="mb-0 mt-1 text-sm text-slate-500">{tr("Сессии государственной итоговой аттестации.")}</p>
        </header>}
      <section aria-label={tr("Фильтры сессий")} className={focusedExamSection ? "space-y-4 border-t border-slate-100 pt-4" : "space-y-4 rounded-xl border border-slate-200 bg-white p-4 sm:p-5"}>
        <div className="flex flex-wrap items-end gap-3">
          <label className="min-w-0 flex-1 basis-52 space-y-1.5 text-sm font-medium text-slate-600">{tr("Поиск по названию")}
            <input className={inputClass} type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={tr("Введите название теста")} />
          </label>
          <button type="button" aria-expanded={filtersOpen} aria-controls="testing-sessions-advanced-filters" onClick={() => setFiltersOpen((open) => !open)}
            className="inline-flex h-10 shrink-0 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500">
            <SlidersHorizontal aria-hidden="true" className="size-4" />
            {tr(filtersOpen ? "Скрыть фильтры" : "Показать фильтры")}
            {activeFilterCount > 0 && <span className="rounded-full bg-sky-100 px-2 py-0.5 text-xs font-semibold text-sky-800">{activeFilterCount}</span>}
            <ChevronDown aria-hidden="true" className={`size-4 transition-transform ${filtersOpen ? "rotate-180" : ""}`} />
          </button>
          {hasAnyFilters && <Button type="button" variant="outline" onClick={resetFilters}><RotateCcw aria-hidden="true" className="size-4" />{tr("Сбросить фильтры")}</Button>}
        </div>
        {filtersOpen && <div id="testing-sessions-advanced-filters" className="flex flex-wrap items-end gap-4 border-t border-slate-200 pt-4">
          <label className="w-44 space-y-1.5 text-sm font-medium text-slate-600">{tr("Даты")}
            <select aria-label={tr("Период сессий")} className={`${inputClass} h-11 !w-full px-3`} value={datePreset} onChange={(event) => setDatePreset(event.target.value as DatePreset)}>
              <option value="all">{tr("Весь период")}</option><option value="today">{tr("Сегодня")}</option><option value="tomorrow">{tr("Завтра")}</option><option value="week">{tr("7 дней")}</option><option value="custom">{tr("Свои даты")}</option>
            </select>
          </label>
          {datePreset === "custom" && <>
            <label className="w-44 space-y-1.5 text-sm font-medium text-slate-600">{tr("С")}
              <input aria-label={tr("Дата начала периода")} className={`${inputClass} h-11 !w-full px-3`} max={dateTo || undefined} type="date" value={dateFrom} onChange={(event) => setDateFrom(event.target.value)} />
            </label>
            <label className="w-44 space-y-1.5 text-sm font-medium text-slate-600">{tr("По")}
              <input aria-label={tr("Дата окончания периода")} className={`${inputClass} h-11 !w-full px-3`} min={dateFrom || undefined} type="date" value={dateTo} onChange={(event) => setDateTo(event.target.value)} />
            </label>
          </>}
          <EducationFilterSelects faculty={facultyFilter} course={courseFilter} onFacultyChange={(value) => { setFacultyFilter(value); setCourseFilter("all"); }} onCourseChange={setCourseFilter} />
          <label className="w-44 space-y-1.5 text-sm font-medium text-slate-600">{tr("Порядок")}
            <select aria-label={tr("Порядок сессий по дате")} className={`${inputClass} h-11 !w-full px-3`} value={createdSort} onChange={(event) => setCreatedSort(event.target.value as "newest" | "oldest")}><option value="newest">{tr("Сначала новые")}</option><option value="oldest">{tr("Сначала старые")}</option></select>
          </label>
        </div>}
      </section>
        </div>
      {!sessions.length && category !== "exam" && category !== "gia" ? <EmptyPanel title={tr("Сессий пока нет")} description={tr("Выдайте тестирование через кнопку в банке вопросов.")} />
        : !categorySessions.length && category !== "exam" && category !== "gia" ? <EmptyPanel title={tr("В этой категории сессий пока нет")} description={tr("Выберите другую категорию или посмотрите все сессии.")} />
          : !sessionsToRender.length ? <EmptyPanel title={category === "gia" ? tr("Сессий ГИА за этот период нет") : tr("За этот период сессий нет")} description={tr("Измените фильтры или выберите другой период.")} />
          : dateGroups.map((group) => <section key={group.key} className="space-y-2">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="m-0 text-base font-semibold capitalize text-slate-900">{group.date ? formatSessionDate(group.date) : tr("Дата не указана")}</h2>
        <span className="rounded-full bg-violet-50 px-2.5 py-1 text-xs font-medium text-violet-700">{tr(sessionCountTitle(group.sessions.length))}</span>
      </header>
      <div className="space-y-2">
        {group.sessions.map((session) => {
          const windowState = sessionWindowState(session);
          const statusLabel = windowState === "scheduled" ? "Запланирована" : windowState === "open" ? "Открыта" : "Закрыта";
          const statusClass = windowState === "open"
            ? "bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200"
            : windowState === "scheduled"
              ? "bg-blue-50 text-blue-700 ring-1 ring-inset ring-blue-200"
              : "bg-slate-100 text-slate-600 ring-1 ring-inset ring-slate-200";
          const targetCount = session.targetScope === SessionScope.STUDENT
            ? Math.max(session.students.length, session.student ? 1 : 0)
            : session.targets.length;
          return <Card key={session.id.toString()} className="gap-2 p-3 shadow-none sm:p-3.5">
            <header className="testing-session-card-header">
              <div className="testing-session-card-heading">
                <span className="testing-card-icon"><CalendarDays aria-hidden="true" /></span>
                <div className="min-w-0 flex-1">
                  <div className="testing-session-card-title">
                    <h3 className="m-0 break-words text-base font-semibold text-slate-900">{session.testTitle}</h3>
                    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${statusClass}`}>
                      <span aria-hidden="true" className={`size-1.5 rounded-full ${windowState === "open" ? "bg-emerald-500" : windowState === "scheduled" ? "bg-blue-500" : "bg-slate-400"}`} />
                      {tr(statusLabel)}
                    </span>
                  </div>
                  <div className="testing-metadata">
                    <span className="testing-metadata-item" data-kind="type">{tr(testCategoryTitle(session.type))}</span>
                    <span className="testing-metadata-item" data-kind="mode">{session.mode === SessionMode.SUPERVISED ? tr("Под контролем") : tr("Самостоятельно")}</span>
                    <span className="testing-metadata-item" data-kind="questions">{tr(questionCountTitle(session.questionCount))}</span>
                    <span className="testing-metadata-item" data-kind="duration">{session.durationMinutes} {tr("мин.")}</span>
                    {session.targetScope !== SessionScope.COURSE && <span className="testing-metadata-item" data-kind="audience">{session.targetScope === SessionScope.STUDENT ? tr(`${targetCount} ${targetCount === 1 ? "студент" : "студентов"}`) : tr(groupCountTitle(targetCount))}</span>}
                  </div>
                </div>
              </div>
              <div className="testing-session-card-actions">
                <Button type="button" variant="default" disabled={busy} onClick={() => onStatistics(session)}>
                  <BarChart3 aria-hidden="true" className="size-4" />{tr("Результаты")}
                </Button>
                <CommonPopover comfortable triggerLabel={tr("Действия")} items={[
                  { label: tr("Скачать протокол"), icon: <Download aria-hidden="true" className="size-4" />, disabled: busy, onClick: () => onDownloadProtocol(session) },
                  ...(!reviewOnly ? [
                  { label: tr("Редактировать сессию"), icon: <Pencil aria-hidden="true" className="size-4" />, disabled: busy, onClick: () => onEditSession(session) },
                  { label: tr("Просмотр теста"), icon: <Eye aria-hidden="true" className="size-4" />, disabled: busy, onClick: () => onViewTest(session) },
                  { label: tr("Редактировать тест"), icon: <BookOpen aria-hidden="true" className="size-4" />, disabled: busy, onClick: () => onEditTest(session) },
                  ...(session.status === SessionStatus.OPEN ? [{ label: tr("Закрыть сессию"), icon: <X aria-hidden="true" className="size-4" />, style: "text-red-700 focus:bg-red-50 focus:text-red-800", disabled: busy, onClick: () => onClose(session) }] : []),
                  { label: tr("В архив"), icon: <ArchiveIcon aria-hidden="true" className="size-4" />, disabled: busy, onClick: () => {
                    if (window.confirm(tr("Переместить сессию в архив?"))) onArchive(session);
                  } },
                  ] : []),
                ]} />
              </div>
            </header>
            {session.type === TestType.GIA && session.variantTestIds.length === 0 && session.sectionQuotas.length > 0 && <p className="m-0 text-xs font-medium text-violet-800">{session.randomPerStudent ? tr("Случайный подбор вопросов для каждого студента") : tr("Один набор вопросов для всей сессии")}</p>}
            {session.type === TestType.GIA && session.variantTestIds.length > 0 && <section aria-label={tr("Бланки ГИА в сессии")} className="mt-2 space-y-1.5">
              <h4 className="m-0 text-[10px] font-semibold uppercase tracking-wide text-slate-500">{tr("Бланки ГИА ·")} {session.variantTestIds.length} · {session.variantTestIds.length > 1 ? tr("Случайное распределение") : tr("Один вариант")}</h4>
              <div className="flex flex-wrap gap-1.5">{session.variantTestIds.map((id, index) => <span className="rounded-full bg-violet-50 px-2.5 py-1 text-xs font-medium text-violet-800 ring-1 ring-inset ring-violet-200" key={id.toString()}>{session.variantTestTitles[index] || tr`Вариант #${id}`}</span>)}</div>
            </section>}
            {session.sectionQuotas.some((quota) => quota.questionCount > 0) && <div aria-label={tr("Распределение вопросов по разделам")} className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="font-medium text-slate-500">{tr("Разделы:")}</span>
              {session.sectionQuotas.filter((quota) => quota.questionCount > 0).map((quota, index) => <span className={`rounded-full px-2 py-0.5 font-medium ring-1 ring-inset ${["bg-fuchsia-50 text-fuchsia-800 ring-fuchsia-200", "bg-violet-50 text-violet-800 ring-violet-200", "bg-blue-50 text-blue-800 ring-blue-200"][index % 3]}`} key={quota.section || "unassigned"}>{quota.section || tr("Без раздела")} · {quota.questionCount}</span>)}
            </div>}

            <div className={`mt-2.5 grid gap-2.5 border-t border-slate-100 pt-2.5 ${session.mode === SessionMode.SUPERVISED ? "sm:grid-cols-[minmax(14rem,0.75fr)_minmax(0,1.25fr)]" : ""}`}>
              {session.mode === SessionMode.SUPERVISED && <section className="min-w-0">
                <h4 className="mb-1 mt-0 text-[10px] font-semibold uppercase tracking-wide text-slate-500">{tr("Окно прохождения")}</h4>
                <div className="grid grid-cols-2 gap-1.5">
                  <div className="min-w-0 rounded-lg bg-blue-50 px-3 py-2"><span className="block text-[10px] font-semibold uppercase tracking-wide text-blue-700">{tr("Открытие")}</span><strong className="mt-1 block text-sm font-semibold tabular-nums text-slate-900">{formatSessionClock(session.opensAt)}</strong></div>
                  <div className="min-w-0 rounded-lg bg-blue-50 px-3 py-2"><span className="block text-[10px] font-semibold uppercase tracking-wide text-blue-700">{tr("Закрытие")}</span><strong className="mt-1 block text-sm font-semibold tabular-nums text-slate-900">{formatSessionClock(session.closesAt)}</strong></div>
                </div>
              </section>}

              <section className="min-w-0">
                <h4 className="mb-1 mt-0 text-[10px] font-semibold uppercase tracking-wide text-slate-500">{tr("Кому назначено")}</h4>
                <SessionAudience session={session} />
              </section>
            </div>
          </Card>;
        })}
      </div>
    </section>)}
      {visibleSessions.length > 10 && <TestingPagination page={page} pageCount={pageCount} pageSize={pageSize} totalItems={visibleSessions.length}
        onPageChange={(next) => setPageState({ key: filterKey, page: next })}
        onPageSizeChange={(size) => { setPageSize(size); setPageState({ key: filterKey, page: 1 }); }} />}
      </section>
  </div>;
}
export const MemoManagerSessions = memo(ManagerSessions);

export function SessionTimeBlock({ label, value, compact = false }: { label: string; value: string; compact?: boolean }) {
  return <div className={`flex min-w-0 items-baseline justify-between gap-2 border-b border-slate-100 py-1 last:border-0 ${compact ? "text-xs" : "text-sm"}`}>
    <span className="shrink-0 text-slate-500">{label}</span>
    <strong className="min-w-0 break-words text-right font-medium text-slate-900">{value}</strong>
  </div>;
}

export function SessionAudience({ session }: { session: TestSession }) {
  const { tr } = useTestingLanguage();
  if (session.targetScope === SessionScope.COURSE) {
    return <div className="flex flex-wrap gap-2"><span className="inline-flex max-w-full items-center rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium leading-5 text-emerald-900">{tr("Весь курс ·")} {tr(educationFacultyOptionLabels[session.faculty] ?? "Факультет не указан")} · {tr(educationCourseTitle(session.course))}</span></div>;
  }
  if (session.targetScope === SessionScope.STUDENT && session.student) {
    const students = session.students.length > 0 ? session.students : [session.student];
    return <div className="flex flex-wrap gap-2">
      {students.map((student) => <div className="min-w-0 max-w-full rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2" key={student.userId.toString()}>
        <strong className="block text-xs font-semibold text-emerald-950">{student.fullName || "Студент"}</strong>
        <span className="mt-0.5 block break-words text-[11px] leading-4 text-emerald-900">{tr("Зачётная книжка")} {student.recordBook} {tr("· группа")} {student.groupCode || "—"} · {tr(student.faculty || "Факультет не указан")} · {tr(educationCourseTitle(student.course))}</span>
      </div>)}
    </div>;
  }
  const targets = session.targets;
  if (targets.length === 0) return <p className="m-0 text-xs text-slate-500">{tr("Группы не указаны")}</p>;
  const targetDetails = [...new Set(targets.map((target) =>
    [target.faculty || educationFacultyOptionLabels[session.faculty], target.specialty, target.discipline, target.semester].filter(Boolean).join(" · "),
  ).filter(Boolean))];
  return <div className="space-y-2">
    {targetDetails.length === 1 && <p className="m-0 text-xs leading-5 text-slate-500">{tr(targetDetails[0])}</p>}
    <div className="flex flex-wrap gap-1.5">
      {targets.map((target) => <span className="rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-900" key={target.id.toString()}>{tr("Группа")} {target.groupCode}</span>)}
    </div>
    {session.students.length > 0 && <div className="flex flex-wrap gap-1.5">
      {session.students.map((student) => <span className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-900" key={student.userId.toString()}>{student.fullName} · {student.recordBook}</span>)}
    </div>}
    {targetDetails.length > 1 && <details className="text-xs text-slate-500">
      <summary className="w-fit cursor-pointer select-none font-medium text-blue-700">{tr("Подробнее о группах")}</summary>
      <ul className="mb-0 mt-1 list-disc space-y-1 pl-5">{targets.map((target) => {
        const details = [target.faculty || educationFacultyOptionLabels[session.faculty], target.specialty, target.discipline, target.semester].filter(Boolean).join(" · ");
        return <li key={target.id.toString()}>{tr("Группа")} {target.groupCode}{details ? " · " + tr(details) : ""}</li>;
      })}</ul>
    </details>}
  </div>;
}
