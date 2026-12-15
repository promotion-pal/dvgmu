import { messages, type TestingLanguage } from "./testing-i18n";

export function TestingLanguageSelect({
  language,
  setLanguage,
}: {
  language: TestingLanguage;
  setLanguage: (language: TestingLanguage) => void;
}) {
  return (
    <label className="inline-flex items-center gap-2 text-xs font-medium text-muted-foreground">
      <span>{messages[language].language}</span>
      <select
        aria-label={messages[language].language}
        className="h-8 rounded-lg border border-border bg-card px-2 text-xs text-foreground"
        value={language}
        onChange={(event) => setLanguage(event.target.value as TestingLanguage)}
      >
        <option value="ru">Русский</option>
        <option value="en">English</option>
        <option value="zh">中文</option>
      </select>
    </label>
  );
}
