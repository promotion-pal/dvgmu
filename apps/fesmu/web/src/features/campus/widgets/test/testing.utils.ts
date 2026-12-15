import {
  TestType,
  ExamKind,
  type TestSummary,
  type Test,
  type TestSession,
  SessionStatus,
  type StudentSession,
  AttemptStatus,
  TestDiscipline,
  type Attempt,
} from "./test.api";
import type { DatePreset } from "./testing-filters";

export function testRequiresSingleAnswer(type?: TestType, examKind?: ExamKind) {
  return type === TestType.EXAM && (examKind === ExamKind.GIA || examKind === ExamKind.PRE_EXAM);
}

type SectionQuestionPool = { section: string; label: string; available: number };

export function sectionQuestionPools(test: TestSummary | Test): SectionQuestionPool[] {
  if (!("questions" in test)) return [];
  const grouped = new Map<string, { section: string; available: number }>();
  for (const question of test.questions) {
    const section = question.section.trim();
    const key = section.toLocaleLowerCase("ru");
    const current = grouped.get(key);
    if (current) current.available += 1;
    else grouped.set(key, { section, available: 1 });
  }
  const pools = [...grouped.values()].map((item) => ({
    ...item,
    label: item.section || "Без раздела",
  }));
  return pools.some((pool) => pool.section !== "") ? pools : [];
}

export function initialSectionQuotaValues(
  pools: SectionQuestionPool[],
  saved: { section: string; questionCount: number }[] | undefined,
  targetCount: number,
) {
  const savedCounts = new Map(
    (saved ?? []).map((quota) => [
      quota.section.trim().toLocaleLowerCase("ru"),
      quota.questionCount,
    ]),
  );
  const quotas = pools.map((pool) => ({
    section: pool.section,
    questionCount: Math.max(
      0,
      Math.min(pool.available, savedCounts.get(pool.section.toLocaleLowerCase("ru")) ?? 0),
    ),
  }));
  let total = quotas.reduce((sum, quota) => sum + quota.questionCount, 0);
  while (total > targetCount) {
    let changed = false;
    for (let index = quotas.length - 1; index >= 0 && total > targetCount; index -= 1) {
      if (quotas[index].questionCount > 0) {
        quotas[index].questionCount -= 1;
        total -= 1;
        changed = true;
      }
    }
    if (!changed) break;
  }
  while (total < targetCount) {
    let changed = false;
    for (let index = 0; index < pools.length && total < targetCount; index += 1) {
      if (quotas[index].questionCount < pools[index].available) {
        quotas[index].questionCount += 1;
        total += 1;
        changed = true;
      }
    }
    if (!changed) break;
  }
  return quotas;
}

export function saveStoredFile(file: { fileName: string; mimeType: string }, content: Uint8Array) {
  const buffer = content.buffer.slice(
    content.byteOffset,
    content.byteOffset + content.byteLength,
  ) as ArrayBuffer;
  const url = URL.createObjectURL(
    new Blob([buffer], { type: file.mimeType || "application/octet-stream" }),
  );
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = file.fileName || "document.docx";
  anchor.click();
  URL.revokeObjectURL(url);
}

export function questionNumber(index: number, padded: boolean) {
  const value = String(index + 1);
  return padded ? value.padStart(3, "0") : value;
}

export const inputClass =
  "h-10 w-full min-w-0 rounded-lg border border-border bg-card px-3 text-sm text-foreground outline-none transition focus:border-blue-600 focus:ring-2 focus:ring-blue-100 dark:focus:ring-blue-800 disabled:opacity-50";

type SessionWindowState = "scheduled" | "open" | "finished" | "closed";

export function timestampDate(value?: { seconds: bigint; nanos: number }) {
  return value ? new Date(Number(value.seconds) * 1000 + value.nanos / 1_000_000) : null;
}

export function sessionDate(session: TestSession) {
  return timestampDate(session.opensAt) ?? timestampDate(session.createdAt);
}

function localDateKey(value: Date) {
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
}

export function groupSessionsByDate(sessions: TestSession[], createdSort: "newest" | "oldest" = "newest") {
  const groups = new Map<string, { key: string; date: Date | null; sessions: TestSession[] }>();
  const createdTime = (session: TestSession) => timestampDate(session.createdAt)?.getTime() ?? 0;
  const createdDifference = (a: TestSession, b: TestSession) =>
    createdSort === "newest" ? createdTime(b) - createdTime(a) : createdTime(a) - createdTime(b);
  const dateTime = (session: TestSession) => sessionDate(session)?.getTime() ?? 0;
  const ordered = [...sessions].sort((a, b) => {
    const difference = dateTime(a) - dateTime(b);
    return difference === 0
      ? createdDifference(a, b)
      : createdSort === "newest"
        ? -difference
        : difference;
  });
  for (const session of ordered) {
    const date = sessionDate(session);
    const key = date ? localDateKey(date) : "undated";
    const group = groups.get(key) ?? { key, date, sessions: [] };
    group.sessions.push(session);
    groups.set(key, group);
  }
  return [...groups.values()]
    .map((group) => ({
      ...group,
      sessions: [...group.sessions].sort(createdDifference),
    }))
    .sort((a, b) => {
      if (!a.date) return b.date ? 1 : 0;
      if (!b.date) return -1;
      return createdSort === "newest"
        ? b.date.getTime() - a.date.getTime()
        : a.date.getTime() - b.date.getTime();
    });
}

export function dateMatchesRange(
  date: Date | null,
  preset: DatePreset,
  dateFrom: string,
  dateTo: string,
  now = new Date(),
) {
  if (preset === "all") return true;
  if (!date) return false;
  let from: Date | null;
  let until: Date | null;
  if (preset === "today" || preset === "tomorrow" || preset === "week") {
    const offset = preset === "tomorrow" ? 1 : 0;
    from = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() + offset - (preset === "week" ? 6 : 0),
    );
    until = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset + 1);
  } else {
    from = dateFrom ? new Date(`${dateFrom}T00:00:00`) : null;
    until = dateTo ? new Date(`${dateTo}T00:00:00`) : null;
    if (until) until.setDate(until.getDate() + 1);
    if (!from && !until) return true;
  }
  return (!from || date >= from) && (!until || date < until);
}

export function formatSessionDate(value: Date) {
  return value.toLocaleDateString("ru-RU", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

export function formatSessionClock(value?: { seconds: bigint; nanos: number }) {
  const date = timestampDate(value);
  return date ? date.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }) : "—";
}

export function formatSessionDateTime(value?: { seconds: bigint; nanos: number }) {
  const date = timestampDate(value);
  return date
    ? date.toLocaleString("ru-RU", {
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "—";
}

export function sessionWindowState(session: TestSession, now = new Date()): SessionWindowState {
  if (session.status === SessionStatus.CLOSED) return "closed";
  const opensAt = timestampDate(session.opensAt);
  const closesAt = timestampDate(session.closesAt);
  if (opensAt && now < opensAt) return "scheduled";
  if (closesAt && now >= closesAt) return "finished";
  return "open";
}

export function studentSessionShouldDisplay(item: StudentSession, now = new Date()) {
  const session = item.session;
  if (
    !session ||
    item.attemptStatus === AttemptStatus.COMPLETED ||
    item.attemptStatus === AttemptStatus.EXPIRED
  )
    return false;
  if (item.attemptStatus === AttemptStatus.IN_PROGRESS) {
    const startedAt = timestampDate(item.startedAt);
    return Boolean(
      startedAt && now.getTime() < startedAt.getTime() + session.durationMinutes * 60_000,
    );
  }
  return true;
}

export function sessionCountTitle(count: number) {
  const n = Math.abs(count) % 100;
  const last = n % 10;
  return `${count} ${n > 10 && n < 20 ? "сессий" : last === 1 ? "сессия" : last >= 2 && last <= 4 ? "сессии" : "сессий"}`;
}

export function groupCountTitle(count: number) {
  const n = Math.abs(count) % 100;
  const last = n % 10;
  return `${count} ${n > 10 && n < 20 ? "групп" : last === 1 ? "группа" : last >= 2 && last <= 4 ? "группы" : "групп"}`;
}

export function examKindTitle(kind: ExamKind) {
  if (kind === ExamKind.GIA) return "ГИА";
  if (kind === ExamKind.PRE_EXAM) return "Предэкзаменационное тестирование";
  return "Вид экзамена не указан";
}

export function disciplineTitle(value: TestDiscipline, fallback = "") {
  if (value === TestDiscipline.ANATOMY) return "Анатомия";
  if (value === TestDiscipline.PATHOPHYSIOLOGY) return "Патофизиология";
  if (value === TestDiscipline.PHYSIOLOGY) return "Физиология";
  if (value === TestDiscipline.PEDAGOGY) return "Педагогика и методика преподавания";
  return fallback || "Дисциплина не указана";
}

export function testDisciplineCode(subject: string): TestDiscipline {
  const normalized = subject.trim().toLocaleLowerCase("ru");
  if (normalized === "анатомия") return TestDiscipline.ANATOMY;
  if (normalized === "патофизиология") return TestDiscipline.PATHOPHYSIOLOGY;
  if (normalized === "физиология") return TestDiscipline.PHYSIOLOGY;
  if (normalized === "педагогика и методика преподавания") return TestDiscipline.PEDAGOGY;
  return TestDiscipline.UNSPECIFIED;
}

export function testCategoryTitle(type: TestType, examKind: ExamKind) {
  return type === TestType.EXAM ? examKindTitle(examKind) : "Текущий контроль";
}

export function questionCountTitle(count: number) {
  const lastTwoDigits = count % 100;
  const lastDigit = count % 10;
  const noun =
    lastTwoDigits >= 11 && lastTwoDigits <= 14
      ? "вопросов"
      : lastDigit === 1
        ? "вопрос"
        : lastDigit >= 2 && lastDigit <= 4
          ? "вопроса"
          : "вопросов";
  return `${count} ${noun}`;
}

export function gradeTitle(
  scorePercent: number,
  thresholds?: Pick<
    TestSession,
    "excellentFromPercent" | "goodFromPercent" | "satisfactoryFromPercent"
  >,
) {
  if (!thresholds) return "";
  if (scorePercent >= thresholds.excellentFromPercent) return "Отлично";
  if (scorePercent >= thresholds.goodFromPercent) return "Хорошо";
  if (scorePercent >= thresholds.satisfactoryFromPercent) return "Удовлетворительно";
  return "Неудовлетворительно";
}

export function attemptStatusPresentation(status?: AttemptStatus) {
  if (status === AttemptStatus.IN_PROGRESS)
    return { title: "Проходит", className: "bg-blue-50 dark:bg-blue-950 text-blue-700 dark:text-blue-300" };
  if (status === AttemptStatus.COMPLETED)
    return { title: "Завершил", className: "bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300" };
  if (status === AttemptStatus.EXPIRED)
    return { title: "Время истекло", className: "bg-amber-50 dark:bg-amber-950 text-amber-800 dark:text-amber-200" };
  return { title: "Не начинал", className: "bg-muted text-muted-foreground" };
}

export function durationTitle(seconds: number) {
  const safeSeconds = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(safeSeconds / 60);
  const rest = safeSeconds % 60;
  return minutes ? `${minutes} мин. ${rest} сек.` : `${rest} сек.`;
}

export function errorMessage(cause: unknown) {
  return cause instanceof Error
    ? cause.message
    : "Не удалось выполнить запрос к сервису тестирования.";
}

export function isAttemptExpired(cause: unknown) {
  return errorMessage(cause).toLowerCase().includes("test attempt time has expired");
}

function isAttemptTimeRemaining(cause: unknown) {
  return errorMessage(cause)
    .toLowerCase()
    .includes("test attempt cannot be submitted before the timer ends");
}

export async function retryFailedAnswers(
  failed: ReadonlySet<string>,
  pending: ReadonlySet<string>,
  answers: Readonly<Record<string, bigint[]>>,
  save: (questionId: bigint, optionIds: bigint[]) => Promise<boolean>,
) {
  const keys = [...failed].filter((key) => !pending.has(key));
  await Promise.all(keys.map((key) => save(BigInt(key), answers[key] ?? [])));
}

export async function submitWithDeadlineRetry(send: () => Promise<void>, atDeadline: boolean, signal: AbortSignal) {
  if (signal.aborted) return;
  try {
    await send();
  } catch (cause) {
    if (!atDeadline || !isAttemptTimeRemaining(cause)) throw cause;
    if (signal.aborted) return;
    await new Promise<void>((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", finish);
        resolve();
      };
      const timer = setTimeout(finish, 1000);
      signal.addEventListener("abort", finish, { once: true });
    });
    if (!signal.aborted) await send();
  }
}

export function remainingSeconds(attempt: Attempt, serverOffsetMs = 0) {
  const deadline = attempt.deadlineAt;
  if (deadline) {
    const deadlineMs = Number(deadline.seconds) * 1000 + deadline.nanos / 1_000_000;
    return Math.max(0, Math.ceil((deadlineMs - (Date.now() + serverOffsetMs)) / 1000));
  }
  const start = attempt.startedAt;
  if (!start) return attempt.durationSeconds;
  const startedAtMs = Number(start.seconds) * 1000 + start.nanos / 1_000_000;
  return Math.max(
    0,
    Math.ceil(
      (startedAtMs + attempt.durationSeconds * 1000 - (Date.now() + serverOffsetMs)) / 1000,
    ),
  );
}

export function formatRemaining(seconds: number) {
  return `${Math.floor(seconds / 60)
    .toString()
    .padStart(2, "0")}:${(seconds % 60).toString().padStart(2, "0")}`;
}

export function dateInputValue(value: Date) {
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
}

export function timeInputValue(value: Date) {
  return `${String(value.getHours()).padStart(2, "0")}:${String(value.getMinutes()).padStart(2, "0")}`;
}

export function localDateTimeValue(date: string, time: string) {
  if (!date || !time) return null;
  const value = new Date(`${date}T${time}:00`);
  return Number.isNaN(value.getTime()) ? null : value;
}
