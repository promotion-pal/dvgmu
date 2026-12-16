import type { TestDiscipline, TestType } from "@fesmu/contract/test/entity/test.entity_pb";
import type { UserStudentCourse, UserStudentFaculty } from "@fesmu/contract/mdm/enum/user.enum_pb";
import type { SessionStatistics } from "./test.api";

export type TestDraft = {
  title: string;
  subject: string;
  discipline: TestDiscipline;
  faculty: UserStudentFaculty;
  course: UserStudentCourse;
  excellentFromPercent: number;
  goodFromPercent: number;
  satisfactoryFromPercent: number;
  type: TestType;
  questions: { prompt: string; section: string; imageFileIds: bigint[]; options: { text: string; isCorrect: boolean }[] }[];
};

export type TestCategory = { type: TestType };

export type TestBuilderSectionDraft = { id: string; title: string };

export type TestBuilderQuestionDraft = { id: string; prompt: string; sectionId: string; imageFileIds: bigint[]; imagePreviews: string[]; options: { text: string; isCorrect: boolean }[] };

export type CatalogCategory = "all" | "current" | "exam" | "gia";

export type ManagerTab = "bank" | "builder" | "sessions" | "archive";

export type ExamSessionSection = "preExam" | "legacy";

export type SessionTargetDraft = { groupCode: string; faculty: string; specialty: string; discipline: string; semester: string };

export type SectionQuestionPool = { section: string; label: string; available: number };

export type DatePreset = "all" | "today" | "tomorrow" | "week" | "custom";

export type SessionAttempt = SessionStatistics["attempts"][number];

export type SessionLearner = { userId: bigint; fullName: string; recordBook?: string; groupCode: string; attempt?: SessionAttempt };

export type SessionWindowState = "scheduled" | "open" | "finished" | "closed";
