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
}: {
  unit?: Unit;
  name?: string;
  s: Stats;
  explain: () => void;
}) {
  const Icon = name ? CircleUserRound : unit ? Building2 : Landmark;
  const warning = s.waiting
    ? "Листки за этот месяц ещё не получены. Дата неизвестна."
    : s.revoked
      ? "Листок на актуализации в бухгалтерии. В сводку вошли только доступные документы. Дата замены неизвестна."
      : s.incomplete
        ? "Часть сумм не передана. По отмеченным показателям учтены только известные суммы."
        : null;
  return (
    <section className={c.panel}>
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
              <dt>Численность</dt>
              <dd>{s.count === null ? "Нет данных" : s.count + " чел."}</dd>
            </div>
            <div>
              <dt>Среднее начисление</dt>
              <dd className={s.mean === null ? c.note : undefined}>
                {s.waiting || s.partial.add
                  ? "Недостаточно данных"
                  : s.count === 0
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
  const max = ranked[0].s.add;
  return (
    <section className={c.panel}>
      <h2>Начисления по подразделениям</h2>
      <p className={c.note}>{period(month)}</p>
      <div className={c.ranks}>
        {ranked.map(({ u, s }) => (
          <button key={u.id} title={u.name} className={c.rank} onClick={() => select(u.id)}>
            <span>
              <span className={c.rankLine}>
                <span>{u.label}</span>
                <b className={c.add}>{money(s.add)}</b>
              </span>
              {s.partial.add ? (
                <span className={c.chip}>Неполные данные</span>
              ) : (
                s.updated && <span className={c.chip}>Обновлено</span>
              )}
              {s.add !== null && (
                <span className={c.track}>
                  <span style={{ width: (max ? (100 * s.add) / max : 0) + "%" }} />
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
      <dt>Начислено, удержано и к выплате</dt>
      <dd>
        Каждую сумму складываем отдельно по актуальным листкам за месяц. Берём остаток к выплате из листка,
        без повторного вычитания аванса.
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
