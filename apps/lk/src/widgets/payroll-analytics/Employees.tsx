import { ChevronRight } from "lucide-react";
import { Input } from "@/shared/ui/input";
import { money, paidInFullLabel, titles } from "@/features/salaria/format";
import { active, roster } from "./aggregate";
import { shownFields, type RecordVersion } from "./model";
import c from "./analytics.module.css";

export function Employees({
  annual = false,
  docs,
  query,
  search,
  select,
}: {
  annual?: boolean;
  docs: RecordVersion[];
  query: string;
  search: (q: string) => void;
  select: (person: string) => void;
}) {
  const fields = shownFields(docs.some((d) => !d.revoked && d.payout != null));
  const people = roster(docs, query);
  if (!docs.some(active))
    return <p className={c.panel}>За выбранный {annual ? "год" : "месяц"} нет сотрудников с доступными листками.</p>;
  return (
    <section className={c.panel}>
      <div className={c.spread}>
        <h2>Сотрудники подразделения</h2>
        <label className={c.search}>
          <span className="mb-1 block text-xs font-medium text-muted-foreground">Поиск</span>
          <Input
            type="search"
            autoComplete="off"
            placeholder="Фамилия или должность"
            aria-label="Поиск по ФИО или должности"
            value={query}
            onChange={(e) => search(e.currentTarget.value)}
          />
        </label>
      </div>
      <div className={c.staffHead} data-payout={fields.length === 4}>
        <span>Сотрудник и должность</span>
        {fields.map((k) => (
          <span key={k}>{annual && k === "due" ? "Остатки по листкам" : titles[k]}</span>
        ))}
      </div>
      {people.map(({ person, name, jobs, stats, paidSlips, totalSlips }) => (
        <button key={person} className={c.staff} data-payout={fields.length === 4} onClick={() => select(person)}>
          <span>
            <b>{name}</b>
            <span className={c.note}>{jobs}</span>
            <span className={c.staffChips}>
              {paidSlips > 0 && (
                <span className={c.chip} data-payment-status={paidSlips === totalSlips ? "complete" : "partial"}>
                  {totalSlips === 1 ? paidInFullLabel : `Выплачено ${paidSlips} из ${totalSlips} листков`}
                </span>
              )}
              {stats.updated && <span className={c.chip}>Листок обновлён</span>}
              {stats.incomplete && <span className={c.chip}>Неполные данные</span>}
            </span>
          </span>
          {fields.map((k) => (
            <span className={c[k]} key={k}>
              <span className={c.fieldLabel}>{annual && k === "due" ? "Остатки по листкам" : titles[k]}</span>
              {money(stats[k])}
            </span>
          ))}
          <ChevronRight size={17} />
        </button>
      ))}
      {!people.length && (
        <p className={c.note} role="status">
          Никого не нашли. Попробуйте другую фамилию или должность.
        </p>
      )}
    </section>
  );
}
