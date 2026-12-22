import { educationProgramLabels } from "@/widgets/education/education.catalog";
import type { TestSession } from "./test.api";
import type { SessionLearner } from "./testing.types";
import { gradeTitle, timestampDate } from "./testing.utils";

const numbers = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2, useGrouping: false });

function statementDate(session: TestSession) {
  const date = timestampDate(session.opensAt) ?? timestampDate(session.createdAt);
  if (!date) return undefined;
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Vladivostok", year: "numeric", month: "numeric" }).formatToParts(date);
  return { year: Number(parts.find((part) => part.type === "year")?.value), month: Number(parts.find((part) => part.type === "month")?.value) };
}

function heading(session: TestSession) {
  const explicit = session.targets.map((target) => Number(target.semester.trim().split(/\s+/)[0])).find((value) => Number.isInteger(value) && value > 0);
  const date = statementDate(session);
  const semester = explicit ?? (Number(session.course) > 0 && date ? Number(session.course) * 2 - (date.month >= 2 && date.month < 9 ? 0 : 1) : 0);
  const program = educationProgramLabels[session.faculty]?.replace(/^\d{2}\.\d{2}\.\d{2}\s*/, "").replace(/\s*\((?:очное|заочное)\)$/, "").replace(/\s*очно-заочное$/, "");
  const faculty = Number(session.faculty);
  const form = faculty === 57 ? "заочная" : faculty === 71 ? "очно-заочная" : "очная";
  const level = [60, 62, 64].includes(faculty) ? "среднее профессиональное образование" : "высшее образование";
  return "Ведомость тестирования" + (semester ? ` за ${semester} семестр` : "") + (program ? ` по специальности (${faculty}) ${program} (${form} форма обучения) - ${level}` : "");
}

function variantTitle(session: TestSession) {
  const title = session.testTitle.trim();
  const date = statementDate(session);
  if (!date || !title || /^\d{2}\/\d{2}/.test(title)) return title;
  const year = date.month < 9 ? date.year - 1 : date.year;
  return `${String(year % 100).padStart(2, "0")}/${String((year + 1) % 100).padStart(2, "0")} ${title}`;
}

export function PreExamStatementPrint({ session, learners }: { session: TestSession; learners: SessionLearner[] }) {
  const ordered = [...learners].sort((a, b) => (b.attempt?.scorePercent ?? 0) - (a.attempt?.scorePercent ?? 0) || a.groupCode.localeCompare(b.groupCode, "ru") || a.fullName.localeCompare(b.fullName, "ru"));
  const groups = [...new Set(ordered.map((learner) => learner.groupCode || "—"))].sort((a, b) => a.localeCompare(b, "ru"));
  const summarize = (code: string, rows: SessionLearner[]) => {
    let correct = 0, total = 0, points = 0;
    const counts = [0, 0, 0, 0];
    for (const learner of rows) {
      if (!learner.attempt) continue;
      const attempt = learner.attempt;
      correct += attempt.correctCount;
      total += attempt.totalCount;
      const grade = gradeTitle(attempt.scorePercent, session);
      const index = grade === "Отлично" ? 0 : grade === "Хорошо" ? 1 : grade === "Удовлетворительно" ? 2 : 3;
      counts[index]++;
      points += 5 - index;
    }
    const count = counts.reduce((sum, value) => sum + value, 0);
    return [code, total ? numbers.format(correct * 100 / total) + "%" : "—", count ? numbers.format(points / count) : "—", ...counts.map((value) => `${value}(${numbers.format(count ? value * 100 / count : 0)}%)`)];
  };
  return <div className="pre-exam-print">
    <h1>{heading(session)}</h1>
    <p className="pre-exam-variant">Вариант теста: {variantTitle(session)}</p>
    <table><thead><tr>{["Группа", "Ф. И. О.", "Правильно", "Оценка", "Рейтинг"].map((label) => <th key={label}>{label}</th>)}</tr></thead>
      <tbody>{ordered.map((learner, index) => {
        const attempt = learner.attempt;
        const percent = attempt ? (attempt.totalCount ? attempt.correctCount * 100 / attempt.totalCount : attempt.scorePercent) : 0;
        const grade = gradeTitle(attempt?.scorePercent ?? 0, session);
        return <tr key={learner.userId.toString()}><td>{learner.groupCode}</td><td>{learner.fullName.toLocaleUpperCase("ru")}</td><td>{percent.toFixed(0)}%</td><td>{grade === "Отлично" ? "Отл." : grade === "Удовлетворительно" ? "Удовл." : grade === "Неудовлетворительно" ? "Неудовл." : grade}</td><td>{index + 1}</td></tr>;
      })}</tbody></table>
    <table className="pre-exam-summary"><thead><tr>{["Группа", "Правильно", "Средний балл", "Отлично", "Хорошо", "Удовлетв.", "Неудовл."].map((label) => <th key={label}>{label}</th>)}</tr></thead>
      <tbody>{[...groups.map((code) => summarize(code, ordered.filter((learner) => (learner.groupCode || "—") === code))), summarize("По варианту", ordered)].map((row, i) => <tr key={i}>{row.map((cell, j) => <td key={j}>{cell}</td>)}</tr>)}</tbody></table>
    <p>Начальник сектора цифрового сопровождения<br />образовательного процесса УИТиС</p>
    <p>Декан факультета</p>
  </div>;
}
