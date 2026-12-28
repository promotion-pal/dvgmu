import { useCallback, useSyncExternalStore } from "react";
import i18next from "i18next";
import { initReactI18next, useTranslation } from "react-i18next";
import { appUiTranslations, testingTranslations, translateTestingText } from "./testing-translations";
import { Globe } from "lucide-react";
import { ChoiceDropdown } from "@/shared/ui/choice-dropdown";

export type TestingLanguage = "ru" | "en" | "zh";
export type AppLanguage = TestingLanguage;

const STORAGE_KEY = "fesmu-app-language";
const LEGACY_STORAGE_KEY = "fesmu-testing-language";
const CHANGE_EVENT = "fesmu-app-language-change";

const messages = {
  ru: {
    guide: "Руководство",
    language: "Язык", testing: "Тестирование", current: "Текущее тестирование", exams: "Экзаменационные тесты", gia: "ГИА", examByRecordBook: "Экзаменационные тесты по зачётной книжке", examsAndGiaByRecordBook: "Экзаменационные тесты и ГИА по зачётной книжке", giaByRecordBook: "ГИА по зачётной книжке", sevenDigits: "7 цифр", findTests: "Начать тестирование", searching: "Загрузка…", groupName: "группа",
    noAvailable: "Нет доступных тестов", noAvailableDescription: "Сейчас нет тестов, которые можно начать или продолжить.",
    currentEmpty: "Назначенные тесты текущего тестирования появятся здесь.", examEmpty: "Назначенные экзаменационные тесты появятся здесь.", giaEmpty: "Назначенные тесты ГИА появятся здесь.", otherEmpty: "Назначенные тесты доступны в соответствующих разделах.", allExamEmpty: "Назначенные экзаменационные тесты и ГИА появятся здесь.",
    currentCompleted: "Текущее тестирование завершено", examCompleted: "Экзаменационный тест завершён", giaCompleted: "Тест ГИА завершён", passedExam: "Экзамен пройден", passedGia: "ГИА пройдена", completed: "Завершено", resultPublished: "Результат опубликован", resultWaiting: "Ожидает подтверждения отдела тестирования", resultHidden: "Повторное прохождение недоступно.", result: "Результат", correct: "Верно", grade: "Оценка", percent: "результат опубликован",
    question: "Вопрос", questions: "Вопросы", answered: "Отвечено", of: "из", navigation: "Навигация по вопросам", currentQuestion: "Текущий", answeredStatus: "Отвечен", unansweredStatus: "Без ответа", options: "Варианты ответа", save: "Сохраняю ответы…", saveError: "Не удалось сохранить ответ", saveRetry: "Не удалось сохранить часть ответов. Проверьте соединение и повторите завершение.", questionMissing: "Вопрос не найден", emptyAttempt: "В этой попытке нет доступных вопросов. Вернитесь к списку тестов.",
    back: "Назад", next: "Далее", finish: "Завершить тест", answerAll: "Ответьте на все вопросы, чтобы завершить тест.", confirmFinish: "Завершить тест? После отправки изменить ответы будет нельзя.", sending: "Отправляю…", timeUp: "Время вышло. Попытка завершается…", timeExpired: "Время вышло. Попытка завершена.", attemptExpired: "Время попытки истекло — повторное прохождение недоступно",
    start: "Начать тестирование", continue: "Продолжить попытку", opens: "Откроется", windowClosed: "Окно прохождения закрыто", supervised: "Под контролем", independent: "Самостоятельно", oneAttempt: "1 попытка", minutesPerAttempt: "мин. на попытку", questionsCount: "вопросов", closes: "Закрытие",
    currentHistory: "История текущего тестирования", examHistory: "История экзаменационных тестов", giaHistory: "История ГИА", allHistory: "История тестирования", history: "История тестирования", allHistoryButton: "Вся история", backToTests: "К тестам", finishedCurrent: "Завершённые тесты текущего тестирования.", finishedExams: "Завершённые экзаменационные тесты.", finishedGia: "Завершённые попытки ГИА.", finishedExamsAndGia: "Завершённые экзаменационные тесты и ГИА.", noHistory: "История пока пуста", noFinishedCurrent: "Завершённые тесты текущего тестирования появятся здесь после прохождения.", noFinishedExams: "Завершённые экзаменационные тесты появятся здесь после прохождения.", noFinishedGia: "Завершённые тесты ГИА появятся здесь после прохождения.", passedExams: "Пройденные экзаменационные тесты", myCurrentResults: "Мои результаты текущего тестирования", myExams: "Мои экзамены", myGiaResults: "Мои результаты ГИА", completedTests: "Завершено тестов", publishedResults: "Опубликовано результатов", averageResult: "Средний результат", recentTests: "Последние завершённые тесты", noPublishedResult: "Завершено", studentTestingDescription: "Назначенные тесты, прохождение и история результатов.",
    beforeStart: "Перед началом", rules: "Инструкция перед началом тестирования", testDuration: "Продолжительность тестирования", minutes: "минут", rulesInstruction: "Ответы сохраняются при выборе. По окончании времени тестирование завершится автоматически. Запрещено списывать, копировать вопросы и ответы, делать снимки экрана, открывать другие страницы и папки или сворачивать окно тестирования.", rulesCurrentLeave: "При переходе на другую вкладку, в другое приложение или при сворачивании окна тест завершится автоматически. Будут учтены сохранённые ответы.", rulesTimedLeave: "При переходе на другую вкладку, в другое приложение или при сворачивании окна вопросы и ответы будут скрыты до возвращения.", rulesScreenshot: "При обнаружении попытки сделать снимок экрана тест завершится автоматически.", rulesAgree: "Я ознакомлен(а) и согласен(на) с правилами прохождения тестирования", cancel: "Отмена", starting: "Открываю тест…",
    noAnswerLabel: "Без ответа", answeredLabel: "Отвечен", currentLabel: "Текущий", resultScore: "Верно {correct} из {total} · {score}%", groupFilter: "Группа", allGroups: "Все группы", student: "Студент", recordBook: "Зачётная книжка", date: "Дата завершения", testName: "Тест", status: "Статус", score: "Результат", waitApproval: "Ожидает публикации", testHistory: "Журнал истории тестирования", noHistoryMatches: "По выбранной группе записей нет.",
  },
  en: {
    guide: "Guide",
    language: "Language", testing: "Testing", current: "Current assessment", exams: "Examinations", gia: "Final state examination", examByRecordBook: "Examinations by record book", examsAndGiaByRecordBook: "Examinations and final state examinations by record book", giaByRecordBook: "Final state examination by record book", sevenDigits: "7 digits", findTests: "Start testing", searching: "Loading…", groupName: "Group",
    noAvailable: "No tests available", noAvailableDescription: "There are no tests to start or continue right now.",
    currentEmpty: "Assigned current assessment tests will appear here.", examEmpty: "Assigned examination tests will appear here.", giaEmpty: "Assigned final state examinations will appear here.", otherEmpty: "Assigned tests are available in their respective sections.", allExamEmpty: "Assigned examination and final state examination sessions will appear here.",
    currentCompleted: "Current assessment completed", examCompleted: "Examination completed", giaCompleted: "Final state examination completed", passedExam: "Exam passed", passedGia: "Final examination passed", completed: "Completed", resultPublished: "Result published", resultWaiting: "Awaiting testing department approval", resultHidden: "Retaking is unavailable.", result: "Result", correct: "Correct", grade: "Grade", percent: "result published",
    question: "Question", questions: "Questions", answered: "Answered", of: "of", navigation: "Question navigation", currentQuestion: "Current", answeredStatus: "Answered", unansweredStatus: "Unanswered", options: "Answer options", save: "Saving answers…", saveError: "Could not save answer", saveRetry: "Some answers could not be saved. Check your connection and try submitting again.", questionMissing: "Question not found", emptyAttempt: "There are no questions available in this attempt. Return to the test list.",
    back: "Back", next: "Next", finish: "Finish test", answerAll: "Answer every question before finishing.", confirmFinish: "Finish the test? Your answers cannot be changed after submission.", sending: "Submitting…", timeUp: "Time is up. Finishing your attempt…", timeExpired: "Time is up. Your attempt has ended.", attemptExpired: "Time expired — retaking is unavailable",
    start: "Start testing", continue: "Continue attempt", opens: "Opens", windowClosed: "The test window is closed", supervised: "Supervised", independent: "Independent", oneAttempt: "1 attempt", minutesPerAttempt: "min per attempt", questionsCount: "questions", closes: "Closes",
    currentHistory: "Current assessment history", examHistory: "Examination history", giaHistory: "Final examination history", allHistory: "Testing history", history: "Testing history", allHistoryButton: "Full history", backToTests: "Back to tests", finishedCurrent: "Completed current assessment tests.", finishedExams: "Completed examination tests.", finishedGia: "Completed final examination attempts.", finishedExamsAndGia: "Completed examinations and final state examinations.", noHistory: "No history yet", noFinishedCurrent: "Completed current assessment tests will appear here.", noFinishedExams: "Completed examination tests will appear here.", noFinishedGia: "Completed final state examinations will appear here.", passedExams: "Completed examinations", myCurrentResults: "My current assessment results", myExams: "My exams", myGiaResults: "My final examination results", completedTests: "Tests completed", publishedResults: "Results published", averageResult: "Average result", recentTests: "Recently completed tests", noPublishedResult: "Completed", studentTestingDescription: "Your assigned tests, attempts, and result history.",
    beforeStart: "Before you begin", rules: "Instructions before testing", testDuration: "Test duration", minutes: "minutes", rulesInstruction: "Answers are saved as you select them. The test ends automatically when time runs out. Cheating, copying questions or answers, taking screenshots, opening other pages or folders, and minimizing the test window are prohibited.", rulesCurrentLeave: "Switching tabs or apps or minimizing the window ends the test automatically. Saved answers will count.", rulesTimedLeave: "Switching tabs or apps or minimizing the window hides questions and answers until you return.", rulesScreenshot: "The test ends automatically if a screenshot attempt is detected.", rulesAgree: "I have read and agree to the test instructions", cancel: "Cancel", starting: "Opening test…",
    noAnswerLabel: "Unanswered", answeredLabel: "Answered", currentLabel: "Current", resultScore: "Correct: {correct} of {total} · {score}%", groupFilter: "Group", allGroups: "All groups", student: "Student", recordBook: "Record book", date: "Completion date", testName: "Test", status: "Status", score: "Result", waitApproval: "Awaiting publication", testHistory: "Testing history journal", noHistoryMatches: "No entries for the selected group.",
  },
  zh: {
    guide: "使用指南",
    language: "语言", testing: "测试", current: "当前测验", exams: "考试测验", gia: "国家最终认证", examByRecordBook: "按学号查询考试测验", examsAndGiaByRecordBook: "按学号查询考试与国家最终认证测验", giaByRecordBook: "按学号查询国家最终认证", sevenDigits: "7位数字", findTests: "开始测试", searching: "正在加载…", groupName: "班级",
    noAvailable: "暂无可用测验", noAvailableDescription: "目前没有可开始或继续的测验。",
    currentEmpty: "分配的当前测验将在此处显示。", examEmpty: "分配的考试测验将在此处显示。", giaEmpty: "分配的国家最终认证测验将在此处显示。", otherEmpty: "已分配的测验可在相应栏目中查看。", allExamEmpty: "已分配的考试测验与国家最终认证将在此处显示。",
    currentCompleted: "当前测验已完成", examCompleted: "考试测验已完成", giaCompleted: "国家最终认证测验已完成", passedExam: "考试已通过", passedGia: "最终认证已通过", completed: "已完成", resultPublished: "成绩已公布", resultWaiting: "等待考试部门审核", resultHidden: "无法重新参加。", result: "成绩", correct: "正确", grade: "等级", percent: "成绩已公布",
    question: "题目", questions: "题目列表", answered: "已作答", of: "/", navigation: "题目导航", currentQuestion: "当前", answeredStatus: "已作答", unansweredStatus: "未作答", options: "答案选项", save: "正在保存答案…", saveError: "无法保存答案", saveRetry: "部分答案未能保存。请检查网络连接后重试提交。", questionMissing: "未找到题目", emptyAttempt: "本次测验没有可用题目。请返回测验列表。",
    back: "上一步", next: "下一步", finish: "结束测验", answerAll: "请回答所有题目后再结束测验。", confirmFinish: "确定结束测验吗？提交后将无法修改答案。", sending: "正在提交…", timeUp: "时间到，正在结束本次测验…", timeExpired: "时间已到，本次测验已结束。", attemptExpired: "测验时间已过，无法重新参加",
    start: "开始测验", continue: "继续作答", opens: "开放时间", windowClosed: "测验时间窗口已关闭", supervised: "监考模式", independent: "自主完成", oneAttempt: "1 次机会", minutesPerAttempt: "分钟/次", questionsCount: "题", closes: "截止",
    currentHistory: "当前测验历史", examHistory: "考试历史", giaHistory: "国家最终认证历史", allHistory: "测验历史", history: "测验历史", allHistoryButton: "查看全部历史", backToTests: "返回测验", finishedCurrent: "已完成的当前测验。", finishedExams: "已完成的考试测验。", finishedGia: "已完成的国家最终认证测验。", finishedExamsAndGia: "已完成的考试与国家最终认证测验。", noHistory: "暂无历史记录", noFinishedCurrent: "完成当前测验后将在此处显示。", noFinishedExams: "完成考试测验后将在此处显示。", noFinishedGia: "完成国家最终认证测验后将在此处显示。", passedExams: "已完成的考试测验", myCurrentResults: "我的当前测验成绩", myExams: "我的考试", myGiaResults: "我的最终认证成绩", completedTests: "已完成测验", publishedResults: "已公布成绩", averageResult: "平均成绩", recentTests: "最近完成的测验", noPublishedResult: "已完成", studentTestingDescription: "已分配的测验、作答记录和成绩历史。",
    beforeStart: "开始前", rules: "测验前说明", testDuration: "测验时长", minutes: "分钟", rulesInstruction: "选择答案后系统会自动保存。时间到后测验自动结束。禁止作弊、复制题目或答案、截图、打开其他页面或文件夹或最小化测验窗口。", rulesCurrentLeave: "切换标签页、切换应用或最小化窗口会自动结束测验。系统将按已保存的答案计分。", rulesTimedLeave: "切换标签页、切换应用或最小化窗口时，题目和答案将隐藏，直到您返回。", rulesScreenshot: "检测到截图尝试时，测验将自动结束。", rulesAgree: "我已阅读并同意测验须知", cancel: "取消", starting: "正在打开测验…",
    noAnswerLabel: "未作答", answeredLabel: "已作答", currentLabel: "当前", resultScore: "答对 {correct}/{total} · {score}%", groupFilter: "班级", allGroups: "全部班级", student: "学生", recordBook: "学号", date: "完成日期", testName: "测验", status: "状态", score: "成绩", waitApproval: "等待公布", testHistory: "测验历史记录", noHistoryMatches: "所选班级暂无记录。",
  },
} as const;

type MessageKey = keyof typeof messages.ru;

function readLanguage(): TestingLanguage {
  if (typeof window === "undefined") return "ru";
  const saved = window.localStorage.getItem(STORAGE_KEY) ?? window.localStorage.getItem(LEGACY_STORAGE_KEY);
  if (saved === "ru" || saved === "en" || saved === "zh") return saved;
  const browserLanguage = window.navigator.language.toLowerCase();
  return browserLanguage.startsWith("zh") ? "zh" : browserLanguage.startsWith("en") ? "en" : "ru";
}

function buildPhraseMessages(language: TestingLanguage) {
  const index = language === "en" ? 0 : 1;
  const phrases: Record<string, string> = {};
  for (const [key, value] of Object.entries(testingTranslations)) phrases[key] = language === "ru" ? key : value[index];
  for (const [key, value] of Object.entries(appUiTranslations)) phrases[key] = language === "ru" ? key : value[index];
  return phrases;
}

void i18next.use(initReactI18next).init({
  resources: {
    ru: { testing: messages.ru, phrases: buildPhraseMessages("ru") },
    en: { testing: messages.en, phrases: buildPhraseMessages("en") },
    zh: { testing: messages.zh, phrases: buildPhraseMessages("zh") },
  },
  lng: readLanguage(),
  fallbackLng: "ru",
  defaultNS: "testing",
  interpolation: { escapeValue: false },
  react: { useSuspense: false },
});

if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key === STORAGE_KEY || event.key === LEGACY_STORAGE_KEY) void i18next.changeLanguage(readLanguage());
  });
}

function subscribeLanguage(listener: () => void) {
  window.addEventListener(CHANGE_EVENT, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(CHANGE_EVENT, listener);
    window.removeEventListener("storage", listener);
  };
}

export function testingLocale() {
  const language = readLanguage();
  return language === "en" ? "en-US" : language === "zh" ? "zh-CN" : "ru-RU";
}

export function useTestingLanguage() {
  const { t: translate } = useTranslation(["testing", "phrases"]);
  const detectedLanguage = i18next.resolvedLanguage ?? i18next.language;
  const language: TestingLanguage = detectedLanguage.startsWith("zh") ? "zh" : detectedLanguage.startsWith("en") ? "en" : "ru";
  const setLanguage = useCallback((next: TestingLanguage) => {
    window.localStorage.setItem(STORAGE_KEY, next);
    void i18next.changeLanguage(next);
    window.dispatchEvent(new Event(CHANGE_EVENT));
  }, []);
  const t = useCallback((key: MessageKey) => translate(key, { ns: "testing" }), [translate]);
  const tr = useCallback((input: string | TemplateStringsArray, ...values: unknown[]): string => {
    const key = typeof input === "string" ? input : input[0] + input.slice(1).map((part, index) => "{" + index + "}" + part).join("");
    const fallback = translateTestingText(key, language);
    return translate(key, { ns: "phrases", defaultValue: fallback }).replace(/\{([0-9]+)\}/g, (match, index: string) => index in values ? String(values[Number(index)]) : match);
  }, [language, translate]);
  return { language, setLanguage, t, tr };
}

export function useAppLanguage() {
  const language = useSyncExternalStore(subscribeLanguage, readLanguage, () => "ru" as const);
  const setLanguage = useCallback((next: TestingLanguage) => {
    window.localStorage.setItem(STORAGE_KEY, next);
    window.dispatchEvent(new Event(CHANGE_EVENT));
  }, []);
  const t = useCallback((key: MessageKey) => messages[language][key], [language]);
  const tr = useCallback((input: string | TemplateStringsArray, ...values: unknown[]): string => {
    if (typeof input === "string") return translateTestingText(input, language);
    const key = input[0] + input.slice(1).map((part, index) => "{" + index + "}" + part).join("");
    return translateTestingText(key, language).replace(/\{([0-9]+)\}/g, (match, index: string) => index in values ? String(values[Number(index)]) : match);
  }, [language]);
  return { language, setLanguage, t, tr };
}

export function appText(text: string) {
  return translateTestingText(text, readLanguage());
}

const languageOptions = [
  { value: "ru", label: "Русский" },
  { value: "en", label: "English" },
  { value: "zh", label: "中文" },
] as const;

export function TestingLanguageControl({ compact = false }: { compact?: boolean } = {}) {
  const { language, setLanguage, t } = useTestingLanguage();
  return <ChoiceDropdown<TestingLanguage> compact={compact} label={t("language")} value={language} options={languageOptions} icon={<Globe className="size-4" />} onChange={setLanguage} />;
}

export const LanguageControl = TestingLanguageControl;

export function localizedQuestionCount(count: number, language: TestingLanguage) {
  if (language === "en") return `${count} ${count === 1 ? "question" : "questions"}`;
  if (language === "zh") return `${count} 题`;
  return `${count} ${count === 1 ? "вопрос" : count >= 2 && count <= 4 ? "вопроса" : "вопросов"}`;
}

export function localizedDateTime(value: Date | null, language: TestingLanguage) {
  if (!value) return "—";
  return value.toLocaleString(language === "zh" ? "zh-CN" : language === "en" ? "en-US" : "ru-RU", { dateStyle: "medium", timeStyle: "short" });
}
