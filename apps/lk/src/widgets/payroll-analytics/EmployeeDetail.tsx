import { money, paidInFullLabel, period, titles } from "@/features/salaria/format";
import { active, parts } from "./aggregate";
import type { RecordVersion } from "./model";
import c from "./analytics.module.css";

export function EmployeeDetail({ docs, year }: { docs: RecordVersion[]; year?: number }) {
  return docs.filter(active).map((d) => (
    <section key={d.id} className={c.panel}>
      <div className={c.spread}>
        <h2>{year ? period(d.month, false, year) + " · " : ""}{d.job}</h2>
        <span className={c.note}>
          Листок № {d.id} · версия {d.ver}
        </span>
      </div>
      <div className={c.total}>
        Начислено всего<b className={c.add}>{money(d.add)}</b>
      </div>
      {parts(d.items).map(({ rows, total, label }) => (
        <div key={label}>
          {label && (
            <div className={c.part}>
              {label}
              <b>{money(total)}</b>
            </div>
          )}
          {rows.map((row, i) => (
            <div key={i} className={c.line}>
              <div>
                {row.label} {row.change && <span className={c.chip}>{row.change}</span>}
                {row.note && <p className={c.note}>{row.note}</p>}
              </div>
              <span>{money(row.amount)}</span>
            </div>
          ))}
        </div>
      ))}
      <div className={c.line}>
        Удержано<b className={c.take}>{money(d.take)}</b>
      </div>
      {d.payout != null && <div className={c.line}>{titles.payout}<b>{money(d.payout)}</b></div>}
      <div className={c.total}>
        <span className={c.balanceLabel}>
          {titles.due}
          {d.paidInFull && (
            <span className={c.chip} data-payment-status="complete">{paidInFullLabel}</span>
          )}
        </span>
        <b className={c.due}>{money(d.due)}</b>
      </div>
    </section>
  ));
}
