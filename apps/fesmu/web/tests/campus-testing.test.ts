import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { createServer } from "vite";
import { questionImages, testImageTypes, testImageSizeMiB } from "../src/features/campus/widgets/test/testing-images.ts";

import {
  canSelectEnrollment,
  eligibleEnrollments,
  enrollmentKey,
  selectEnrollment,
  sessionLearners,
} from "../src/features/campus/widgets/test/testing-students.ts";

test("выдача по одной из двух зачёток сохраняет только выбранное зачисление", () => {
  const first = { userId: 7n, recordBook: "1026001" };
  const second = { userId: 7n, recordBook: "1026002" };
  const other = { userId: 8n, recordBook: "1026003" };
  assert.notEqual(enrollmentKey(first), enrollmentKey(second));
  const selected = selectEnrollment([first, other], second, true);
  assert.deepEqual(selected, [second, other]);
  assert.deepEqual(selectEnrollment(selected, first, false), selected);
  assert.deepEqual(selectEnrollment(selected, second, false), [other]);
});

test("выдача не использует неоднозначные зачётки и допускает замену в списке из 100 студентов", () => {
  const candidates = [
    { userId: 7n, recordBook: "1026001" },
    { userId: 8n, recordBook: "1026001" },
    { userId: 7n, recordBook: "1026002" },
    { userId: 9n, recordBook: "000777" },
  ];
  assert.deepEqual(eligibleEnrollments(candidates), [candidates[2]]);
  const full = Array.from({ length: 100 }, (_, id) => ({ userId: BigInt(id + 1), recordBook: String(1026200 + id) }));
  assert.ok(canSelectEnrollment(full, candidates[2]));
  assert.ok(!canSelectEnrollment(full, { userId: 101n, recordBook: "1026300" }));
});

test("анализ выбирает первое зачисление до начала и группу попытки после начала", () => {
  const first = { userId: 7n, fullName: "Студент", groupCode: "10101", recordBook: "1026001" };
  const second = { ...first, groupCode: "10102", recordBook: "1026002" };
  const members = [first, second];
  assert.deepEqual(sessionLearners(members, []), [first]);
  const attempt = { userId: 7n, groupCode: "10102" };
  assert.deepEqual(sessionLearners(members, [attempt]), [{ ...second, attempt }]);
  assert.equal(sessionLearners(members, [{ ...attempt, groupCode: "" }])[0].groupCode, "10101");
  const moved = sessionLearners(members, [{ ...attempt, groupCode: "10103" }]);
  assert.equal(moved[0].groupCode, "10103");
  assert.equal(moved[0].recordBook, "");
  assert.equal(sessionLearners([], [attempt])[0].fullName, "Студент · ID 7");
});

test("иллюстрации открытого банка сохраняют связь с ID при добавлении и удалении", () => {
  const images = questionImages({
    imageFileIds: [17n, 18n],
    previewImages: [{ mimeType: "image/png", content: Uint8Array.of(1) }],
  });
  assert.equal(images[0].preview, "data:image/png;base64,AQ==");
  images.push({ id: 20n, preview: "new" });
  assert.deepEqual(images.slice(1), [{ id: 18n, preview: "" }, { id: 20n, preview: "new" }]);
  assert.deepEqual(testImageTypes, ["image/jpeg", "image/png", "image/webp"]);
  assert.equal(testImageSizeMiB, 10);
});

test("список, возврат из анализа и снимок сессии", async (t) => {
  const vite = await createServer({
    root: fileURLToPath(new URL("../", import.meta.url)),
    cacheDir: "node_modules/.vite-campus-testing-test",
    server: { middlewareMode: true, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  });
  t.after(() => vite.close());
  const base = "/src/features/campus/widgets/test/";
  const { sessionPath, inCategory, managerTabFromUrl, managerTabParams } =
    await vite.ssrLoadModule(base + "testing-filters.ts");
  await t.test("вкладки сотрудника восстанавливаются из URL без фильтра другой категории", () => {
    const initial = new URLSearchParams("tab=sessions&category=exam&section=legacy&faculty=10");
    for (const category of ["exam", "current"]) {
      const sessions = new URLSearchParams(initial);
      sessions.set("category", category);
      assert.deepEqual(Object.fromEntries(managerTabParams(sessions, "bank")), {
        tab: "bank", faculty: "10",
      });
      assert.equal(sessions.get("category"), category);
    }
    const giaTab = managerTabParams(initial, "gia");
    assert.equal(managerTabFromUrl(giaTab, true, true), "gia");
    assert.equal(giaTab.get("category"), "gia");
    assert.equal(giaTab.get("section"), null);
    for (const tab of ["bank", "archive"]) {
      const next = managerTabParams(giaTab, tab);
      assert.equal(managerTabFromUrl(next, true, true), tab);
      assert.equal(next.get("category"), null);
      assert.equal(next.get("faculty"), "10");
      assert.equal(managerTabFromUrl(next, false, false), "sessions");
    }
  });
  const { retryFailedAnswers } = await vite.ssrLoadModule(base + "testing.utils.ts");
  await t.test("после обрыва связи повторяем последние изменения, включая снятие ответа, без дублей запросов", async () => {
    const calls: [bigint, bigint[]][] = [];
    const failed = new Set(["3", "4", "5"]);
    const pending = new Set(["4"]);
    const save = async (id: bigint, options: bigint[]) => {
      calls.push([id, options]);
      failed.delete(String(id));
      return true;
    };
    await retryFailedAnswers(failed, pending, { 3: [8n, 9n], 4: [2n], 5: [] }, save);
    assert.deepEqual(calls, [[3n, [8n, 9n]], [5n, []]]);
    pending.clear();
    await retryFailedAnswers(failed, pending, { 4: [11n] }, save);
    assert.deepEqual(calls.at(-1), [4n, [11n]]);
    assert.equal(failed.size, 0);
  });
  const { submitWithDeadlineRetry } = await vite.ssrLoadModule(base + "testing.utils.ts");
  await t.test("только один повтор у дедлайна, отмена при закрытии и явная сетевая ошибка", async () => {
    const controller = new AbortController();
    const early = new Error("test attempt cannot be submitted before the timer ends");
    let requests = 0;
    const send = async () => { requests++; throw early; };
    await assert.rejects(submitWithDeadlineRetry(send, false, controller.signal), early);
    assert.equal(requests, 1);
    await assert.rejects(submitWithDeadlineRetry(send, true, controller.signal), early);
    assert.equal(requests, 3);
    const network = async () => { requests++; throw new Error("network"); };
    await assert.rejects(submitWithDeadlineRetry(network, true, controller.signal), /network/);
    assert.equal(requests, 4);
    const pending = submitWithDeadlineRetry(send, true, controller.signal);
    await Promise.resolve();
    controller.abort();
    await pending;
    assert.equal(requests, 5);
  });
  const { AttemptRunner } = await vite.ssrLoadModule(base + "test-attempt.ui.tsx");
  await t.test("во время отправки ответы и навигация недоступны", () => {
    const attempt = {
      id: 11n, durationSeconds: 100, answers: [],
      questions: [1n, 2n].map(id => ({ id, prompt: "Вопрос", images: [], options: [{ id, text: "Да" }] })),
    };
    for (const busy of [false, true]) {
      const html = renderToStaticMarkup(createElement(AttemptRunner, { attempt, busy, title: "Тест" }));
      const controls = html.match(/<(?:input|button) [^>]+>/g) ?? [];
      assert.ok(controls.length >= 5);
      assert.equal(controls.filter(item => item.includes(' disabled=""')).length, busy ? controls.length : 1);
    }
  });
  const { TestType, ExamKind, AttemptStatus, fetchTest, lookupStudentByRecordBook } =
    await vite.ssrLoadModule(base + "test.api.ts");
  const current = { type: TestType.CURRENT, examKind: ExamKind.UNSPECIFIED };
  const exam = { type: TestType.EXAM, examKind: ExamKind.PRE_EXAM };
  const gia = { type: TestType.EXAM, examKind: ExamKind.GIA };
  const sessions = [current, exam, gia];
  const { issuedSessionParams } = await vite.ssrLoadModule(base + "testing-filters.ts");
  await t.test("новая сессия видна при переходе из банка с фильтрами другой выдачи", () => {
    const previous = new URLSearchParams("tab=bank&category=exam&faculty=10&course=2&period=custom&from=2025-01-01&to=2025-01-31&sort=oldest&section=legacy");
    const issued = { ...exam, faculty: 20, course: 2, opensAt: { seconds: 1797379200n, nanos: 0 } };
    const next = issuedSessionParams(previous, issued);
    assert.deepEqual(Object.fromEntries(next), {
      tab: "sessions", category: "exam", section: "preExam", course: "2", sort: "oldest",
    });
    const updated = issuedSessionParams(previous, { ...issued, ...gia });
    assert.equal(updated.get("category"), null);
    assert.equal(updated.get("section"), null);
    assert.equal(previous.get("faculty"), "10");
  });
  assert.deepEqual(sessions.filter(s => inCategory(s, "all")), sessions);
  assert.deepEqual(sessions.filter(s => inCategory(s, "exam")), [exam]);
  assert.deepEqual(sessions.filter(s => inCategory(s, "gia")), [gia]);
  const filters = "category=exam&faculty=10&course=2&period=custom&from=2026-10-10&to=2026-10-20&sort=oldest&section=preExam";
  const detail = sessionPath(new URLSearchParams(filters), 5n);
  assert.equal(detail, "/lk/testing/session/5?" + filters + "&tab=sessions");
  assert.equal(sessionPath(new URL(detail, "https://example.test").searchParams), "/lk/testing?" + filters + "&tab=sessions");
  const { MemoManagerSessions, SessionAudience } = await vite.ssrLoadModule(base + "test-sessions.ui.tsx");
  await t.test("у персональной сессии список зачислений отображается без дублирующего поля student", async () => {
    const { SessionScope } = await vite.ssrLoadModule(base + "test.api.ts");
    const html = renderToStaticMarkup(createElement(SessionAudience, { session: {
      targetScope: SessionScope.STUDENT, targets: [],
      students: [{ userId: 7n, recordBook: "1026002", groupCode: "10102", course: 1 }],
    } }));
    assert.match(html, /1026002/);
    assert.match(html, /10102/);
  });
  const render = (search: string) => renderToStaticMarkup(
    createElement(MemoryRouter, { initialEntries: ["/lk/testing?" + search] },
      createElement(MemoManagerSessions, {
        category: "all", canManageCurrent: false, canManageExam: false, canApproveResults: true,
        sessions: [
          { ...gia, id: 1n, testTitle: "Вариант ГИА", targets: [], students: [], sectionQuotas: [], faculty: 10, course: 2, showResult: false },
          { ...exam, id: 2n, testTitle: "Экзамен по химии", targets: [], students: [], sectionQuotas: [], faculty: 20, course: 2, showResult: true },
        ],
      })),
  );
  const all = render("tab=sessions");
  assert.match(all, /Вариант ГИА/);
  assert.match(all, /Результат скрыт/);
  assert.match(all, /Экзамен по химии/);
  assert.doesNotMatch(render("tab=sessions&faculty=10&course=2"), /Экзамен по химии/);
  const { StudentSessions } = await vite.ssrLoadModule(base + "test-student.ui.tsx");
  const student = renderToStaticMarkup(createElement(StudentSessions, {
    category: "all", busy: false, result: null, gradeLabel: "",
    sessions: [{
      session: { ...gia, id: 1n, testTitle: "Скрытый результат ГИА", showResult: false },
      attemptStatus: AttemptStatus.COMPLETED,
    }],
  }));
  assert.match(student, /Скрытый результат ГИА/);
  assert.doesNotMatch(student, /Ожидает|После подтверждения|%/i);
  const requests: object[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    requests.push(JSON.parse(new TextDecoder().decode(init.body as Uint8Array)));
    return _url.toString().endsWith("StudentLookupByRecordBook")
      ? Response.json({ student: { userId: "9" } })
      : Response.json({ test: { id: "2", title: "Снимок" } });
  });
  assert.equal((await fetchTest(2n, 5n)).title, "Снимок");
  await fetchTest(2n);
  await lookupStudentByRecordBook(2n, "1026001", 5n);
  assert.deepEqual(requests, [
    { testId: "2", sessionId: "5" },
    { testId: "2" },
    { testId: "2", recordBook: "1026001", sessionId: "5" },
  ]);
});
