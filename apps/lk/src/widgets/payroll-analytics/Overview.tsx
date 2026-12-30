import { Building2, ChevronRight, CircleUserRound, Info, Landmark, TriangleAlert } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { money, period, titles } from "@/features/salaria/format";
import { aggregate, restrict, type Stats } from "./aggregate";
import { shownFields, units, type Snapshot, type Unit } from "./model";
import c from "./analytics.module.css";

export function Warning({ text }: { text: string }) {
  return (
    <p className={c.notice} role="status">
      <TriangleAlert size={17} />
      {text}
    </p>
  );
}
export function Overview({
  unit,
  name,
  s,
  explain,
  notice,
  countLabel = "Численность",
  averageUnavailable = false,
  annual = false,
}: {
  unit?: Pick<Unit, "name">;
  name?: string;
  s: Omit<Stats, "add" | "take" | "due" | "payout" | "count" | "mean"> & Record<"add" | "take" | "due" | "payout" | "count" | "mean", number | bigint | null>;
  explain: () => void;
  notice?: string | null;
  countLabel?: string;
  averageUnavailable?: boolean;
  annual?: boolean;
}) {
  const Icon = name ? CircleUserRound : unit ? Building2 : Landmark;
  const warning = notice ?? (s.waiting
    ? "Листки за этот месяц ещё не получены."
    : s.revoked
      ? "Листок на актуализации в бухгалтерии. В сводку вошли только доступные документы."
      : s.incomplete
        ? "Часть сумм не передана. По отмеченным показателям учтены только известные суммы."
        : null);
  return (
    <section className={c.panel} aria-labelledby="payroll-scope">
      <div className={c.scope}>
        <span className={c.icon}>
          <Icon size={23} />
        </span>
        <div>
          <h2 tabIndex={-1} id="payroll-scope">
            {name || unit?.name || "Весь университет"}
          </h2>
          {name && <p className={c.note}>{unit?.name}</p>}
        </div>
        <Button variant="ghost" size="icon" aria-label="Как рассчитаны показатели" onClick={explain}>
          <Info />
        </Button>
      </div>
      {name && s.updated && <span className={c.chip}>Листок обновлён</span>}
      {warning && <Warning text={warning} />}
      <dl className={c.metrics} data-personal={!!name}>
        {shownFields(s.payout != null).map((k) => (
          <div key={k}>
            <dt>{annual && k === "due" ? "Остатки по листкам" : titles[k]}</dt>
            <dd className={s[k] === null ? c.note : c[k]}>{money(s[k])}</dd>
            {s.partial[k] && <span className={c.chip}>Неполные данные</span>}
          </div>
        ))}
        {!name && (
          <>
            <div>
              <dt>{countLabel}</dt>
              <dd>{s.count === null ? "Нет данных" : s.count + " чел."}</dd>
            </div>
            <div>
              <dt>{annual ? "Среднее на сотрудника" : "Среднее начисление"}</dt>
              <dd className={s.mean === null ? c.note : undefined}>
                {s.waiting || s.partial.add || averageUnavailable
                  ? "Недостаточно данных"
                  : s.count === 0 || s.count === 0n
                    ? "Не рассчитывается"
                    : money(s.mean)}
              </dd>
            </div>
          </>
        )}
      </dl>
    </section>
  );
}
export function Comparison({
  month,
  data,
  select,
}: {
  month: number;
  data: Snapshot;
  select: (id: string) => void;
}) {
  const ranked = units
    .map((u) => ({ u, s: aggregate(restrict(data.docs, u.id), data.waiting) }))
    .sort((a, b) => (b.s.add ?? -1) - (a.s.add ?? -1));
  const rows = ranked.map(({ u, s }) => ({
    id: u.id, name: u.name, label: u.label, amount: s.add, partial: s.partial.add,
  }));
  return <ComparisonRows rows={rows} month={month} select={select} />;
}

export function ComparisonRows({ rows, month, year = 2026, select }: {
  rows: { id: string; name: string; label: string; amount: number | bigint | null; partial: boolean }[];
  month?: number;
  year?: number;
  select: (id: string) => void;
}) {
  const max = Math.max(0, ...rows.map(({ amount }) => Number(amount)));
  return (
    <section className={c.panel}>
      <h2>Начисления по подразделениям</h2>
      <p className={c.note}>{month === undefined ? `${year} год` : period(month, false, year)}</p>
      <div className={c.ranks}>
        {rows.map(({ id, name, label, amount, partial }) => (
          <button key={id} title={name} className={c.rank} onClick={() => select(id)}>
            <span className={c.rankLabel}>{label}</span>
            <b className={c.add}>{money(amount)}</b>
            <ChevronRight size={16} aria-hidden="true" />
            {amount !== null && (
              <span className={c.track}>
                <span style={{ width: (max ? Math.max(0, 100 * Number(amount) / max) : 0) + "%" }} />
              </span>
            )}
            {partial && <span className={c.chip}>Неполные данные</span>}
          </button>
        ))}
      </div>
    </section>
  );
}
export function Method({ annual = false }: { annual?: boolean }) {
  if (annual) {
    return (
      <dl className={c.method}>
        <dt>Годовые итоги</dt>
        <dd>Складываем суммы из актуальных листков за месяцы, где на графике есть начисления. После отражения окончательного расчёта остаток в листке становится нулевым.</dd>
        <dt>Численность и среднее</dt>
        <dd>Каждого сотрудника учитываем один раз за год. При полных данных среднее равно годовому начислению, делённому на эту численность.</dd>
      </dl>
    );
  }
  return (
    <dl className={c.method}>
      <dt>К выплате по листку</dt>
      <dd>Сумма из шапок листков показана отдельно от остатка на конец месяца. Если она указана только для части листков, итог помечен как неполный.</dd>
      <dt>Начислено, удержано и осталось выплатить</dt>
      <dd>
        Складываем каждый показатель по актуальным листкам за месяц. В остатке из листка уже учтены суммы,
        которые сотрудник получил, в том числе аванс. Например, из 60 000 ₽ начислений после удержания
        7 800 ₽ и выплаты аванса 20 000 ₽ осталось выплатить 32 200 ₽.
        Отметка «Выплачено полностью» появляется, когда актуальный листок содержит выплату
        и нулевой остаток.
      </dd>
      <dt>Численность</dt>
      <dd>
        Учитываем сотрудника один раз в каждом подразделении, где у него есть действующий листок. По
        университету считаем его один раз.
      </dd>
      <dt>Среднее начисление</dt>
      <dd>
        Делим начисления на численность выбранной области и округляем до копеек. При нулевой численности или
        неполных начислениях среднее не рассчитываем.
      </dd>
      <dt>Неполные данные</dt>
      <dd>
        Складываем только известные суммы. Отозванные версии исключаем. Пропуски на графике означают
        отсутствие данных.
      </dd>
    </dl>
  );
}
