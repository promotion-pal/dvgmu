import { createClient } from "@connectrpc/connect";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { TestService } from "@fesmu/contract/test/service/test.service_pb";
import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { TestBankSchema } from "@fesmu/contract/test/entity/test.entity_pb";
import { AttemptStatus, ExamKind, SessionMode, SessionScope, SessionStatus, TestDiscipline, TestType } from "@fesmu/contract/test/entity/test.entity_pb";
import { ENV } from "@/shared/config/env";
import { createAuthenticatedTransport } from "@/shared/lib/connect-transport";

const testClient = createClient(TestService, createAuthenticatedTransport(ENV.TEST));

export { AttemptStatus, ExamKind, SessionMode, SessionScope, SessionStatus, TestDiscipline, TestType };
export type {
  Attempt,
  AttemptResult,
  SessionStatistics,
  StudentSession,
  Test,
  TestSession,
  TestSummary,
} from "@fesmu/contract/test/entity/test.entity_pb";
export type { TestBank, TestBankVariant } from "@fesmu/contract/test/entity/test.entity_pb";

export async function listTests(type = TestType.UNSPECIFIED) {
  return (await testClient.testsList({ type })).tests;
}

export async function listTestBanks() {
  return testClient.banksList({});
}

export async function saveTestBank(bank: MessageInitShape<typeof TestBankSchema>) {
  const response = await testClient.bankSave({ bank: create(TestBankSchema, bank) });
  if (!response.bank) throw new Error("Сервис тестирования не вернул банк вопросов");
  return response.bank;
}

export function deleteTestBank(bankId: bigint, revision: bigint) {
  return testClient.bankDelete({ bankId, revision });
}

export async function generateTestBank(bankId: bigint, revision: bigint) {
  return (await testClient.bankGenerate({ bankId, revision })).variants;
}

type TestInput = {
  title: string;
  discipline: TestDiscipline;
  faculty: number;
  course: number;
  excellentFromPercent: number;
  goodFromPercent: number;
  satisfactoryFromPercent: number;
  type: TestType;
  examKind: ExamKind;
  questions: { prompt: string; options: { text: string; isCorrect: boolean }[] }[];
};

export async function createTest(input: TestInput) {
  const response = await testClient.testCreate({ ...input, subject: "" });
  if (!response.test) throw new Error("Сервис тестирования не вернул созданный тест");
  return response.test;
}

export async function updateTest(testId: bigint, input: TestInput) {
  const response = await testClient.testUpdate({ ...input, testId, subject: "" });
  if (!response.test) throw new Error("Сервис тестирования не вернул обновлённый тест");
  return response.test;
}

export async function fetchTest(testId: bigint) {
  const response = await testClient.testFetch({ testId });
  if (!response.test) throw new Error("Сервис тестирования не вернул тест");
  return response.test;
}

export async function issueTestSession(input: {
  testId: bigint;
  mode: SessionMode;
  targetScope: SessionScope;
  durationMinutes: number;
  questionCount: number;
  opensAt: Date | null;
  closesAt: Date | null;
  targets: { groupCode: string; faculty: string; specialty: string; discipline: string; semester: string }[];
}) {
  const { opensAt, closesAt, ...sessionInput } = input;
  const response = await testClient.testSessionIssue({
    ...sessionInput,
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
  opensAt: Date | null;
  closesAt: Date | null;
  status: SessionStatus;
  targets: { groupCode: string; faculty: string; specialty: string; discipline: string; semester: string }[];
}) {
  const { opensAt, closesAt, ...sessionInput } = input;
  const response = await testClient.testSessionUpdate({
    ...sessionInput,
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
  return (await testClient.publicStudentSessionsList({ recordBook })).sessions;
}

export async function startPublicExamAttempt(recordBook: string, sessionId: bigint) {
  const response = await testClient.publicAttemptStart({ recordBook, sessionId });
  if (!response.attempt) throw new Error("Сервис тестирования не вернул попытку");
  return response.attempt;
}

export async function submitPublicExamAttempt(input: {
  recordBook: string;
  attemptId: bigint;
  answers: { questionId: bigint; optionId: bigint }[];
}) {
  const response = await testClient.publicAttemptSubmit(input);
  if (!response.result) throw new Error("Сервис тестирования не вернул результат");
  return response.result;
}

export async function startAttempt(sessionId: bigint) {
  const response = await testClient.attemptStart({ sessionId });
  if (!response.attempt) throw new Error("Сервис тестирования не вернул попытку");
  return response.attempt;
}

export async function submitAttempt(input: {
  attemptId: bigint;
  answers: { questionId: bigint; optionId: bigint }[];
}) {
  const response = await testClient.attemptSubmit(input);
  if (!response.result) throw new Error("Сервис тестирования не вернул результат");
  return response.result;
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
