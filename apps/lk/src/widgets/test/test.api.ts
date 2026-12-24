import { create } from "@bufbuild/protobuf";
import { createClient } from "@connectrpc/connect";
import type { File as StoredFile } from "@fesmu/contract/file/entity/file.entity_pb";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { TestService } from "@fesmu/contract/test/service/test.service_pb";
import { AttemptStatus, SessionMode, SessionScope, SessionStatus, TestDiscipline, TestType, SectionQuestionQuotaSchema } from "@fesmu/contract/test/entity/test.entity_pb";
import type { SessionStudentTarget } from "@fesmu/contract/test/entity/test.entity_pb";
import { ENV } from "@/shared/config/env";
import { createAuthenticatedTransport } from "@/shared/lib/connect-transport";

const testClient = createClient(TestService, createAuthenticatedTransport(ENV.TEST));

export { AttemptStatus, SessionMode, SessionScope, SessionStatus, TestDiscipline, TestType };
export type {
  Attempt,
  AttemptResult,
  PublicStudentProfile,
  SessionStatistics,
  SectionQuestionQuota,
  StudentSession,
  Test,
  TestSession,
  TestSummary,
} from "@fesmu/contract/test/entity/test.entity_pb";
export type { SessionStudentTarget };
export async function listTests(type = TestType.UNSPECIFIED) {
  return (await testClient.testsList({ type })).tests;
}

export async function importTestDocument(filename: string, content: Uint8Array, type: TestType) {
  const response = await testClient.testImport({ filename, content, type });
  return { questions: response.questions, warnings: response.warnings };
}

export async function uploadTestImage(filename: string, content: Uint8Array, type: TestType) {
	const response = await testClient.testImageUpload({ filename, content, type });
	if (!response.file) throw new Error("Files не вернул сохранённое изображение");
	return response.file;
}

type TestInput = {
  cloneSourceTestId?: bigint;
  title: string;
  subject: string;
  discipline: TestDiscipline;
  faculty: number;
  course: number;
  excellentFromPercent: number;
  goodFromPercent: number;
  satisfactoryFromPercent: number;
  type: TestType;
  questions: { prompt: string; section: string; imageFileIds: bigint[]; options: { text: string; isCorrect: boolean }[] }[];
};

export async function copyTestSection(sourceTestId: bigint, section: string) {
  const response = await testClient.testSectionCopy({ sourceTestId, section });
  return response.questions;
}

export async function createTest(input: TestInput) {
  const response = await testClient.testCreate(input);
  if (!response.test) throw new Error("Сервис тестирования не вернул созданный тест");
  return response.test;
}

export async function updateTest(testId: bigint, input: TestInput) {
  const response = await testClient.testUpdate({ ...input, testId });
  if (!response.test) throw new Error("Сервис тестирования не вернул обновлённый тест");
  return response.test;
}

export async function fetchTest(testId: bigint) {
  const response = await testClient.testFetch({ testId });
  if (!response.test) throw new Error("Сервис тестирования не вернул тест");
  return response.test;
}

export async function saveTestStructure(testId: bigint, quotas: { section: string; questionCount: number }[]) {
  const response = await testClient.testStructureSave({ testId, sectionQuotas: quotas.map((quota) => create(SectionQuestionQuotaSchema, quota)) });
  if (!response.test) throw new Error("Сервис тестирования не вернул структуру теста");
  return response.test;
}

export async function lookupStudentByRecordBook(testId: bigint, recordBook: string): Promise<SessionStudentTarget> {
  const response = await testClient.studentLookupByRecordBook({ testId, recordBook });
  if (!response.student) throw new Error("MDM не вернул данные студента");
  return response.student;
}

export async function issueTestSession(input: {
  testId: bigint;
  mode: SessionMode;
  targetScope: SessionScope;
  durationMinutes: number;
  questionCount: number;
  showResult: boolean;
  recordBook: string;
  studentRecordBooks: string[];
  sectionQuotas: { section: string; questionCount: number }[];
  randomPerStudent?: boolean;
  opensAt: Date | null;
  closesAt: Date | null;
  targets: { groupCode: string; faculty: string; specialty: string; discipline: string; semester: string }[];
}) {
  const { opensAt, closesAt, ...sessionInput } = input;
  const response = await testClient.testSessionIssue({
    ...sessionInput,
    sectionQuotas: input.sectionQuotas.map((quota) => create(SectionQuestionQuotaSchema, quota)),
    ...(opensAt ? { opensAt: timestampFromDate(opensAt) } : {}),
    ...(closesAt ? { closesAt: timestampFromDate(closesAt) } : {}),
  });
  if (!response.session) throw new Error("Сервис тестирования не вернул созданную сессию");
  return response.session;
}

export async function updateTestSession(input: {
  sessionId: bigint;
  mode: SessionMode;
  targetScope: SessionScope;
  durationMinutes: number;
  questionCount: number;
  showResult: boolean;
  recordBook: string;
  studentRecordBooks: string[];
  sectionQuotas: { section: string; questionCount: number }[];
  opensAt: Date | null;
  closesAt: Date | null;
  status: SessionStatus;
  targets: { groupCode: string; faculty: string; specialty: string; discipline: string; semester: string }[];
}) {
  const { opensAt, closesAt, ...sessionInput } = input;
  const response = await testClient.testSessionUpdate({
    ...sessionInput,
    sectionQuotas: input.sectionQuotas.map((quota) => create(SectionQuestionQuotaSchema, quota)),
    ...(opensAt ? { opensAt: timestampFromDate(opensAt) } : {}),
    ...(closesAt ? { closesAt: timestampFromDate(closesAt) } : {}),
  });
  if (!response.session) throw new Error("Сервис тестирования не вернул обновлённую сессию");
  return response.session;
}

export async function listTestSessions(type = TestType.UNSPECIFIED) {
  return (await testClient.testSessionsList({ type })).sessions;
}

export async function listStudentSessions() {
  return (await testClient.studentSessionsList({})).sessions;
}

export async function listPublicExamSessions(recordBook: string) {
  const response = await testClient.publicStudentSessionsList({ recordBook });
  if (!response.student) throw new Error("Сервис тестирования не вернул данные студента");
  return { sessions: response.sessions, student: response.student };
}

export async function startPublicExamAttempt(recordBook: string, sessionId: bigint, rulesAccepted: boolean) {
  const response = await testClient.publicAttemptStart({ recordBook, sessionId, rulesAccepted });
  if (!response.attempt) throw new Error("Сервис тестирования не вернул попытку");
  return response.attempt;
}

export async function savePublicExamAttemptAnswer(input: { recordBook: string; attemptId: bigint; questionId: bigint; optionIds: bigint[] }) {
  await testClient.publicAttemptAnswerSave(input);
}

export async function submitPublicExamAttempt(input: {
  recordBook: string;
  attemptId: bigint;
  answers: { questionId: bigint; optionId: bigint }[];
  autoSubmitted?: boolean;
  screenshotDetected?: boolean;
}) {
  const response = await testClient.publicAttemptSubmit({ ...input, autoSubmitted: input.autoSubmitted ?? false });
  if (!response.result) throw new Error("Сервис тестирования не вернул результат");
  return response.result;
}

export async function startAttempt(sessionId: bigint, rulesAccepted: boolean) {
  const response = await testClient.attemptStart({ sessionId, rulesAccepted });
  if (!response.attempt) throw new Error("Сервис тестирования не вернул попытку");
  return response.attempt;
}

export async function saveAttemptAnswer(input: { attemptId: bigint; questionId: bigint; optionIds: bigint[] }) {
  await testClient.attemptAnswerSave(input);
}

export async function submitAttempt(input: {
  attemptId: bigint;
  answers: { questionId: bigint; optionId: bigint }[];
  autoSubmitted?: boolean;
  screenshotDetected?: boolean;
}) {
  const response = await testClient.attemptSubmit({ ...input, autoSubmitted: input.autoSubmitted ?? false });
  if (!response.result) throw new Error("Сервис тестирования не вернул результат");
  return response.result;
}

export async function generateTestQuestionDocument(testId: bigint): Promise<StoredFile> {
  const response = await testClient.testQuestionDocumentGenerate({ testId });
  if (!response.file) throw new Error("Сервис тестирования не вернул DOCX-файл");
  return response.file;
}
export async function generateSessionResultsDocument(sessionId: bigint, groupCode = ""): Promise<StoredFile> {
  const response = await testClient.sessionResultsDocumentGenerate({ sessionId, groupCode });
  if (!response.file) throw new Error("Сервис тестирования не вернул DOCX-файл");
  return response.file;
}
export async function generateExamStatementDocument(sessionId: bigint, groupCode = ""): Promise<StoredFile> {
  const response = await testClient.examStatementDocumentGenerate({ sessionId, groupCode });
  if (!response.file) throw new Error("Сервис тестирования не вернул DOCX-файл");
  return response.file;
}
export async function fetchSessionStatistics(sessionId: bigint) {
  const response = await testClient.sessionStatistics({ sessionId });
  if (!response.statistics) throw new Error("Сервис тестирования не вернул статистику");
  return response.statistics;
}

export function resetCompletedAttempt(sessionId: bigint, userId: bigint) {
  return testClient.attemptReset({ sessionId, userId });
}

export function closeTestSession(sessionId: bigint) {
  return testClient.sessionClose({ sessionId });
}

export function archiveTest(testId: bigint, archived: boolean) {
  return testClient.testArchive({ testId, archived });
}

export function archiveTestSession(sessionId: bigint, archived: boolean) {
  return testClient.testSessionArchive({ sessionId, archived });
}

export async function listTeachingAssignments() {
  return testClient.teachingAssignmentsList({});
}
export async function saveTeachingAssignment(subject: string, sectorIds: bigint[]) {
  await testClient.teachingAssignmentSave({ subject, sectorIds });
}
export async function listTeachingSubjects() {
  return (await testClient.teachingSubjectsList({})).subjects;
}
