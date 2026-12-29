import { useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { PayrollCoverage, type PayrollCategorySummary } from "@fesmu/contract/fesmu/salaria/v1/salaria_pb";
import { money } from "@/features/salaria/format";
import c from "./analytics.module.css";

const names: Record<string, string> = {
  npr: "НПР · Научно-педагогические работники",
  pps: "ППС · Профессорско-преподавательский состав",
  research: "Научные работники",
  aup: "АУП · Административно-управленческий персонал",
  support: "Учебно-вспомогательный персонал",
  technical: "Инженерно-технический персонал",
  other: "Прочий персонал",
  unclassified: "Без категории",
};

export function PersonnelCategories({ rows, annual, coverage }: {
  rows: PayrollCategorySummary[];
  annual: boolean;
  coverage: PayrollCoverage;
}) {
  const [expanded, setExpanded] = useState(true);
  const payout = rows.some((r) => r.summary?.payout != null);
  const title = "По категориям персонала";
  return (
    <section className={c.panel} aria-label={title}>
      <h2>{title}</h2>
      {rows.length ? <>
        <div className={c.categoryScroll} data-slot="table-container" tabIndex={0} role="region" aria-label="Показатели по категориям">
          <table className={c.categoryTable} aria-label={title}>
            <thead><tr>
              <th scope="col">Категория</th><th scope="col">Начислено</th><th scope="col">Удержано</th>
              {payout && <th scope="col">К выплате по листкам</th>}
              <th scope="col">{annual ? "Остатки по листкам" : "Осталось выплатить"}</th>
              <th scope="col">Сотрудников</th><th scope="col">Среднее начисление</th>
            </tr></thead>
            <tbody>{rows.map(({ code, summary }) => {
              const child = code === "pps" || code === "research";
              if (!summary || (child && !expanded)) return null;
              const Icon = expanded ? ChevronDown : ChevronRight;
              return <tr key={code} data-child={child} className={code === "npr" ? "portal-action-row" : undefined}>
                <th scope="row">{code === "npr"
                  ? <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
                      <Icon size={16} aria-hidden="true" />{names.npr}
                    </button>
                  : names[code] ?? code}</th>
                {(payout ? ["add", "take", "payout", "due"] as const : ["add", "take", "due"] as const).map((field) => (
                  <td key={field}>{money(summary[field])}</td>
                ))}
                <td>{summary.employees?.toString() ?? "—"}</td>
                <td>{summary.averageAdd === undefined ? "—" : money(summary.averageAdd)}</td>
              </tr>;
            })}</tbody>
          </table>
        </div>
        <p className={c.note}>ППС и научные работники входят в итог НПР. При совместительстве сотрудник учитывается один раз в каждой своей категории.</p>
        {coverage === PayrollCoverage.PARTIAL && <p className={c.note}>Данные за период неполные. Показаны известные суммы.</p>}
      </> : <p className={c.note}>{coverage === PayrollCoverage.WAITING ? "Ожидаются расчётные листки." : "За выбранный период нет листков для разбивки."}</p>}
    </section>
  );
}
