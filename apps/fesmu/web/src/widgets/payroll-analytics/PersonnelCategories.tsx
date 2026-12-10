import { useCallback, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { PayrollCoverage, type PayrollCategorySummary } from "@fesmu/contract/fesmu/salaria/v1/salaria_pb";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/shared/ui/dialog";
import { payrollClient, usePayrollRequest } from "@/features/salaria/payroll-api";
import { money, period as monthLabel } from "@/features/salaria/format";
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

function EmployeeAmounts({ code, period }: { code: string; period: string }) {
  const annual = period.length === 4;
  const load = useCallback((signal: AbortSignal) =>
    payrollClient.payrollAnalyticsFetch({ detailCategory: code, period: annual ? period + "-01" : period, annual }, { signal }),
  [code, period, annual]);
  const result = usePayrollRequest(load);
  if (result.status !== "ready") {
    const message = result.status === "loading" ? "Загрузка сотрудников…" : result.status === "denied"
      ? "Доступ к детализации ограничен." : "Не удалось загрузить начисления.";
    return <p role="status">{message}</p>;
  }
  const members = [...result.data.categoryEmployees].sort((a, b) => a.name.localeCompare(b.name, "ru"));
  if (!members.length) return <p>За выбранный период нет листков.</p>;
  const total = result.data.categories.find(row => row.code === code)?.summary;
  return <table className={c.table} aria-label="Начисления сотрудников">
    <thead><tr><th scope="col">Сотрудник</th><th scope="col">Начислено</th></tr></thead>
    <tbody>{members.map((member, index) => <tr key={index}>
      <th scope="row">{member.name}</th>
      <td>{money(member.add)}{member.partialAdd && <span className={c.chip}>Неполные данные</span>}</td>
    </tr>)}</tbody>
    <tfoot><tr><th scope="row">Итого</th><td>{money(total?.add)}{total?.partialAdd && <span className={c.chip}>Неполные данные</span>}</td></tr></tfoot>
  </table>;
}

function CategoryDetail({ code, period }: { code: string; period: string }) {
  const [year, month] = period.split("-").map(Number);
  const label = month ? monthLabel(month, false, year) : `Весь ${year} год`;
  return <Dialog>
    <DialogTrigger asChild><button type="button" className={c.categoryLink}>{names[code]}<ChevronRight size={16} aria-hidden="true" /></button></DialogTrigger>
    <DialogContent className={c.dialog} aria-describedby={undefined}>
      <DialogTitle>{names[code]}</DialogTitle>
      <p className={c.note}>{label}</p>
      <div className={c.memberScroll}><EmployeeAmounts code={code} period={period} /></div>
    </DialogContent>
  </Dialog>;
}

export function PersonnelCategories({ rows, annual, coverage }: {
  rows: PayrollCategorySummary[];
  annual: boolean;
  coverage: PayrollCoverage;
}) {
  const [expanded, setExpanded] = useState(true);
  const title = "По категориям персонала";
  return (
    <section className={c.panel} aria-label={title}>
      <h2>{title}</h2>
      {rows.length ? <>
        <div className={c.categoryScroll} tabIndex={0} role="region" aria-label="Показатели по категориям">
          <table className={c.categoryTable} aria-label={title}>
            <thead><tr>
              <th scope="col">Категория</th><th scope="col">Начислено</th><th scope="col">Удержано</th>
              <th scope="col">{annual ? "Остатки по листкам" : "Осталось выплатить"}</th>
              <th scope="col">Сотрудников</th><th scope="col">Среднее начисление</th>
            </tr></thead>
            <tbody>{rows.map(({ code, summary, canDetail }) => {
              const child = code === "pps" || code === "research";
              if (!summary || (child && !expanded)) return null;
              const Icon = expanded ? ChevronDown : ChevronRight;
              return <tr key={code} data-child={child}>
                <th scope="row">{code === "npr"
                  ? <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
                      <Icon size={16} aria-hidden="true" />{names.npr}
                    </button>
                  : canDetail ? <CategoryDetail code={code} period={summary.period} /> : names[code] ?? code}</th>
                {(["add", "take", "due"] as const).map((field) => (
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
