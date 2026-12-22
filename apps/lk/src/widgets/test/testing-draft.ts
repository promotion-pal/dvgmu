import type { UserStudentCourse, UserStudentFaculty } from "@fesmu/contract/mdm/enum/user.enum_pb";
import type { TestBuilderQuestionDraft, TestBuilderSectionDraft } from "./testing.types";

export type BuilderDraft = {
  title: string;
  subject: string;
  faculty: UserStudentFaculty | "";
  course: UserStudentCourse | "";
  excellent: number;
  good: number;
  satisfactory: number;
  sections: TestBuilderSectionDraft[];
  questions: TestBuilderQuestionDraft[];
  structure: Record<string, number>;
  structureEnabled: boolean;
  step: number;
};

type StoredDraft = Omit<BuilderDraft, "questions"> & {
  version: 1;
  questions: (Omit<TestBuilderQuestionDraft, "imageFileIds" | "imagePreviews"> & { imageFileIds: string[] })[];
};

export function serializeBuilderDraft(draft: BuilderDraft): string {
  const stored: StoredDraft = {
    ...draft, version: 1,
    questions: draft.questions.map(({ imageFileIds, imagePreviews: _previews, ...question }) => ({
      ...question, imageFileIds: imageFileIds.map(String),
    })),
  };
  return JSON.stringify(stored);
}

export function readBuilderDraft(key: string): BuilderDraft | null {
  if (!key) return null;
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const stored = JSON.parse(raw) as StoredDraft;
    if (stored.version !== 1 || typeof stored.title !== "string" || !Array.isArray(stored.sections) ||
      !Array.isArray(stored.questions) || !stored.structure || typeof stored.structureEnabled !== "boolean") return null;
    return {
      ...stored,
      questions: stored.questions.map((question) => ({
        ...question, imageFileIds: question.imageFileIds.map((id) => BigInt(id)), imagePreviews: [],
      })),
    };
  } catch {
    return null;
  }
}

export function writeBuilderDraft(key: string, value: string | null): boolean {
  if (!key) return false;
  try {
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}
