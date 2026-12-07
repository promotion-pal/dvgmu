import { Building2, ChevronRight, CircleUserRound, Info, Landmark, TriangleAlert } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { money, period, titles } from "@/features/salaria/format";
import { aggregate, restrict, type Stats } from "./aggregate";
import { fields, units, type Snapshot, type Unit } from "./model";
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
}: {
  unit?: Pick<Unit, "name">;
  name?: string;
  s: Omit<Stats, "add" | "take" | "due" | "count" | "mean"> & Record<"add" | "take" | "due" | "count" | "mean", number | bigint | null>;
  explain: () => void;
  notice?: string | null;
  countLabel?: string;
  averageUnavailable?: boolean;
}) {
  const Icon = name ? CircleUserRound : unit ? Building2 : Landmark;
  const warning = notice ?? (s.waiting
    ? "Листки за этот месяц ещё не получены. Дата неизвестна."
    : s.revoked
      ? "Листок на актуализации в бухгалтерии. В сводку вошли только доступные документы. Дата замены неизвестна."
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
      {s.updated && <span className={c.chip}>{name ? "Листок обновлён" : "Данные обновлены"}</span>}
      {warning && <Warning text={warning} />}
      <dl className={c.metrics} data-personal={!!name}>
        {fields.map((k) => (
          <div key={k}>
            <dt>{titles[k]}</dt>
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
              <dt>Среднее начисление</dt>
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
    id: u.id, name: u.name, label: u.label, amount: s.add, partial: s.partial.add, updated: s.updated,
  }));
  return <ComparisonRows rows={rows} month={month} select={select} />;
}

export function ComparisonRows({ rows, month, year = 2026, select }: {
  rows: { id: string; name: string; label: string; amount: number | bigint | null; partial: boolean; updated?: boolean }[];
  month: number;
  year?: number;
  select: (id: string) => void;
}) {
  const max = Math.max(0, ...rows.map(({ amount }) => Number(amount)));
  return (
    <section className={c.panel}>
      <h2>Начисления по подразделениям</h2>
      <p className={c.note}>{period(month, false, year)}</p>
      <div className={c.ranks}>
        {rows.map(({ id, name, label, amount, partial, updated }) => (
          <button key={id} title={name} className={c.rank} onClick={() => select(id)}>
            <span>
              <span className={c.rankLine}>
                <span>{label}</span>
                <b className={c.add}>{money(amount)}</b>
              </span>
              {partial ? (
                <span className={c.chip}>Неполные данные</span>
              ) : (
                updated && <span className={c.chip}>Обновлено</span>
              )}
              {amount !== null && (
                <span className={c.track}>
                  <span style={{ width: (max ? Math.max(0, 100 * Number(amount) / max) : 0) + "%" }} />
                </span>
              )}
            </span>
            <ChevronRight size={16} />
          </button>
        ))}
      </div>
    </section>
  );
}
export function Method() {
  return (
    <dl className={c.method}>
      <dt>Начислено, удержано и осталось выплатить</dt>
      <dd>
        Складываем каждый показатель по актуальным листкам за месяц. В остатке из листка уже учтены суммы,
        которые сотрудник получил, в том числе аванс. Например, из 60 000 ₽ начислений после удержания
        7 800 ₽ и выплаты аванса 20 000 ₽ осталось выплатить 32 200 ₽.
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
