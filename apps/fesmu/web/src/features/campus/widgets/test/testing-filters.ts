import { urlCodec, useUrlState, type UrlStateSchema } from "@/features/lib/url-state";
import { dateMatchesRange, sessionDate } from "./testing.utils";
import { ROUTE } from "@/shared/config/path";
import { ExamKind, TestType, type TestSession } from "./test.api";

export type CatalogCategory = "all" | "current" | "exam" | "gia";
export type DatePreset = "all" | "today" | "tomorrow" | "week" | "custom";

export function inCategory(session: Pick<TestSession, "type" | "examKind">, category: CatalogCategory) {
  switch (category) {
    case "all": return true;
    case "current": return session.type === TestType.CURRENT;
    case "exam": return session.type === TestType.EXAM && session.examKind !== ExamKind.GIA;
    case "gia": return session.type === TestType.EXAM && session.examKind === ExamKind.GIA;
  }
}

export type ManagerTab = "bank" | "builder" | "gia" | "sessions" | "archive";

export function managerTabFromUrl(params: URLSearchParams, canManageBank: boolean, canManageExam: boolean) {
  const tab = params.get("tab");
  if (!canManageBank || tab === "sessions") return "sessions";
  if (tab === "archive") return "archive";
  if (canManageExam && (tab === "gia" || (!tab && params.get("category") === "gia"))) return "gia";
  return "bank";
}

export function managerTabParams(params: URLSearchParams, tab: ManagerTab, resetCategory = false) {
  const next = new URLSearchParams(params);
  const target = tab === "builder" ? "bank" : tab;
  next.set("tab", target);
  if (target === "gia") next.set("category", "gia");
  else if (
    resetCategory || target === "archive" ||
    (target === "bank" && (params.get("tab") === "sessions" || next.get("category") === "gia"))
  ) {
    next.delete("category");
  }
  if (next.get("category") !== "exam") next.delete("section");
  return next;
}

export function issuedSessionParams(params: URLSearchParams, session: TestSession) {
  const next = managerTabParams(params, "sessions");
  const category = params.get("category");
  if (category === "exam" || category === "gia" || category === "current") {
    if (!inCategory(session, category)) {
      next.delete("category");
      next.delete("section");
    } else if (category === "exam") {
      next.set("section", session.examKind === ExamKind.PRE_EXAM ? "preExam" : "legacy");
    }
  }
  for (const key of ["faculty", "course"] as const) {
    if (next.get(key) !== String(session[key])) next.delete(key);
  }
  const period = next.get("period");
  if ((period === "today" || period === "tomorrow" || period === "week" || period === "custom") &&
    !dateMatchesRange(sessionDate(session), period, next.get("from") ?? "", next.get("to") ?? "")) {
    next.delete("period");
    next.delete("from");
    next.delete("to");
  }
  return next;
}

export function sessionPath(params: URLSearchParams, id?: bigint) {
  const path = id === undefined ? ROUTE.TESTING : ROUTE.TEST_SESSION_ANALYSIS.replace(":sessionId", String(id));
  const search = new URLSearchParams(params);
  search.set("tab", "sessions");
  return `${path}?${search}`;
}

type SessionFilters = {
  datePreset: DatePreset;
  dateFrom: string;
  dateTo: string;
  facultyFilter: string;
  courseFilter: string;
  createdSort: "newest" | "oldest";
  selectedExamSection: "preExam" | "legacy" | null;
};

const schema: UrlStateSchema<SessionFilters> = {
  datePreset: { key: "period", codec: urlCodec.oneOf(["all", "today", "tomorrow", "week", "custom"]) },
  dateFrom: { key: "from", codec: urlCodec.isoDate },
  dateTo: { key: "to", codec: urlCodec.isoDate },
  facultyFilter: { key: "faculty", codec: urlCodec.text },
  courseFilter: { key: "course", codec: urlCodec.text },
  createdSort: { key: "sort", codec: urlCodec.oneOf(["newest", "oldest"]) },
  selectedExamSection: { key: "section", codec: urlCodec.oneOf(["preExam", "legacy"]) },
};
const defaults: SessionFilters = {
  datePreset: "all",
  dateFrom: "",
  dateTo: "",
  facultyFilter: "all",
  courseFilter: "all",
  createdSort: "newest",
  selectedExamSection: null,
};

export function useSessionFilters() {
  const [values, setValues] = useUrlState(schema, defaults);
  return [values, (patch: Partial<SessionFilters>) => setValues({ ...values, ...patch })] as const;
}
