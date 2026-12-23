import { messages, type TestingLanguage } from "./testing-i18n";

export function TestingLanguageSelect({
  language,
  setLanguage,
}: {
  language: TestingLanguage;
  setLanguage: (language: TestingLanguage) => void;
}) {
  return (
    <label className="portal-filters inline-flex max-w-full flex-wrap items-center gap-2 text-sm font-medium text-muted-foreground">
      <span>{messages[language].language}</span>
      <select
        aria-label={messages[language].language}
        className="min-w-0 max-w-full border border-input text-foreground"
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
