import type { SessionStatistics } from "./test.api";
import type { SessionLearner } from "./testing.types";
import { timestampDate } from "./testing.utils";

const dateFormatter = new Intl.DateTimeFormat("ru-RU", {
  day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Asia/Vladivostok",
});

export function GiaStatementPrint({ statistics, learners }: { statistics: SessionStatistics; learners: SessionLearner[] }) {
  const ordered = [...learners].sort((a, b) =>
    (b.attempt?.scorePercent ?? 0) - (a.attempt?.scorePercent ?? 0) ||
    a.groupCode.localeCompare(b.groupCode, "ru") || a.fullName.localeCompare(b.fullName, "ru"));
  const history = new Map<string, string[]>();
  for (const result of statistics.giaHistory) {
    const date = timestampDate(result.resultAt);
    if (!date) continue;
    const key = result.userId.toString();
    const lines = history.get(key) ?? [];
    lines.push(dateFormatter.format(date) + " — " + result.scorePercent.toFixed(0));
    history.set(key, lines);
  }
  return <div className="gia-print">
    <h1>Ведомость результатов тестового этапа итоговой государственной аттестации<br />Специальность: {statistics.giaSpecialty || "—"}</h1>
    <p className="gia-date">Дата отработки результатов: {statistics.giaDate}</p>
    <p className="gia-subtitle">Результаты итогового тестирования отдельных студентов</p>
    <table><thead><tr>{["№ п/п", "Группа", "Номер", "Ф И О", "Балл", "История результатов"].map((label) => <th key={label}>{label}</th>)}</tr></thead>
      <tbody>{ordered.map((learner, index) => {
        const attempt = learner.attempt;
        const score = attempt ? (attempt.totalCount ? attempt.correctCount * 100 / attempt.totalCount : attempt.scorePercent) : 0;
        return <tr key={learner.userId.toString()}><td>{index + 1}</td><td>{learner.groupCode}</td><td>{learner.recordBook || "—"}</td><td>{learner.fullName}</td><td>{score.toFixed(0)}</td><td className="gia-history">{(history.get(learner.userId.toString()) ?? []).join("\n")}</td></tr>;
      })}</tbody>
    </table>
    <p className="gia-signature">Начальник отдела тестирования</p>
  </div>;
}
