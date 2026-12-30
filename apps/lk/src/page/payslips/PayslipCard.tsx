import { Fragment } from "react";
import { Download, FileText, MessageSquareText } from "lucide-react";
import { paidInFullLabel } from "@/features/salaria/format";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/lib/utils";
import { groupEarnings, sourceTotals } from "./summary";
import {
  money,
  period,
  titles,
  description,
  hasPartialPayment,
  isPaidInFull,
  revision,
  type Document,
  type Group,
  type Row,
  type Slip,
  type Money,
} from "./model";
import s from "./payslips.module.css";

export function Amount({ kind, value }: { kind: keyof typeof titles; value: Money | undefined }) {
  const colors = { add: s.valueAdd, take: s.valueTake, due: s.valueDue, payout: s.valueDue, paid: undefined };
  return <span className={value == null ? s.unknown : colors[kind]}>{money(value)}</span>;
}
export function IncomePeriod({ d }: { d: Slip }) {
  return d.incomePeriod ?? <span className={s.periodMissing}>Период не указан</span>;
}
export function Updated({ d }: { d: Slip }) {
  return (d.corrected ?? !!d.updated) ? <span className={s.statusChip}>Листок обновлён</span> : null;
}

export function PaymentBadge({ fullyPaid }: { fullyPaid: boolean }) {
  return (
    <span className={cn(s.statusChip, fullyPaid && s.paidStatus)}>
      {fullyPaid ? paidInFullLabel : "Выплачено частично"}
    </span>
  );
}

type Ask = (doc: Slip, row?: Row) => void;

function LedgerBody({ d, group, ask }: { d: Slip; group: Group; ask?: Ask }) {
  const earnings = group === "add",
    rows = earnings ? groupEarnings(d.rows.add) : d.rows[group];
  const totals = sourceTotals(rows);
  return (
    <tbody>
      <tr className={s.band}>
        <th scope="rowgroup" colSpan={earnings ? 5 : 2}>
          {earnings && totals.size
            ? "Начислено всего"
            : group === "paid" && d.balanceDue != null
              ? "Ранее выплачено"
              : titles[group]}
        </th>
        <td className={s.money}>
          <Amount kind={group} value={d[group]} />
        </td>
        {ask && <td className={s.question} />}
      </tr>
      {rows.map((row, i) => {
        const when = row.period ?? period(d.month, true, d.year);
        const hours = String(row.hours ?? "").replace(".", ",");
        const work = [row.days != null && row.days + " дн.", hours && hours + " ч."]
          .filter(Boolean)
          .join(" / ");
        const detail = [
          when,
          work && "Отработано " + work,
          row.paid && "Оплачено " + row.paid.replace(" дн.", " дн."),
        ]
          .filter(Boolean)
          .join(" · ");
        return (
          <Fragment key={row.id}>
            {earnings && row.part && row.part !== rows[i - 1]?.part && (
              <tr className={s.subhead}>
                <th colSpan={5} scope="row">
                  {row.part}
                </th>
                <td className={s.money}>
                  <Amount kind="add" value={totals.get(row.part)} />
                </td>
                {ask && <td className={s.question} />}
              </tr>
            )}
            <tr className={s.entry} onClick={ask && (() => ask(d, row))}>
              <td className={s.kind}>
                {row.label}
                {row.change && (
                  <>
                    {" "}
                    <span className={s.statusChip}>{row.change}</span>
                  </>
                )}
                {row.note && <span className={cn(s.lineNote, s.note)}>{row.note}</span>}
              </td>
              <td className={s.aux}>{when}</td>
              {earnings && (
                <>
                  <td className={cn(s.aux, s.workStart)}>{row.days}</td>
                  <td className={cn(s.aux, s.workEnd)}>{hours}</td>
                  <td className={s.aux}>{row.paid}</td>
                </>
              )}
              <td className={s.money}>{money(row.amount)}</td>
              {ask && (
                <td className={s.question}>
                  <button
                    title="Спросить бухгалтерию по строке"
                    aria-label={["Задать вопрос", d.job, row.part, row.label, row.note]
                      .filter(Boolean)
                      .join(" · ")}
                  >
                    <MessageSquareText />
                  </button>
                </td>
              )}
              <td className={cn(s.mobileInfo, s.note)}>{detail}</td>
            </tr>
          </Fragment>
        );
      })}
    </tbody>
  );
}

function Ledger({ d, earnings, ask }: { d: Slip; earnings: boolean; ask?: Ask }) {
  const span = earnings ? 2 : 1;
  return (
    <div className={s.ledger}>
      <table
        className={cn(s.group, !ask && s.readonly)}
        aria-label={earnings ? "Начисления" : "Удержания и выплаты"}
      >
        <colgroup>
          <col />
          <col className={s.when} />
        </colgroup>
        {earnings && (
          <>
            <colgroup>
              <col className={s.days} />
              <col className={s.hours} />
            </colgroup>
            <colgroup>
              <col className={s.paidTime} />
            </colgroup>
          </>
        )}
        <colgroup>
          <col className={s.amount} />
          {ask && <col className={s.question} />}
        </colgroup>
        <thead>
          <tr>
            <th scope="col" rowSpan={span}>
              Вид
            </th>
            <th scope="col" rowSpan={span}>
              Период
            </th>
            {earnings && (
              <>
                <th scope="colgroup" colSpan={2}>
                  Отработано
                </th>
                <th scope="col" rowSpan={2}>
                  Оплачено
                </th>
              </>
            )}
            <th scope="col" className={s.money} rowSpan={span}>
              Сумма
            </th>
            {ask && <th className={s.question} rowSpan={span} aria-label="Вопрос по строке" />}
          </tr>
          {earnings && (
            <tr>
              <th scope="col" className={s.workStart}>Дни</th>
              <th scope="col" className={s.workEnd}>Часы</th>
            </tr>
          )}
        </thead>
        {earnings ? (
          <LedgerBody d={d} group="add" ask={ask} />
        ) : (
          <>
            <LedgerBody d={d} group="take" ask={ask} />
            <LedgerBody d={d} group="paid" ask={ask} />
          </>
        )}
      </table>
    </div>
  );
}

interface Props {
  d: Document;
  employee: string;
  revokeStatus: string;
  pdf?: string;
  download?: () => void;
  busy?: boolean;
  ask?: Ask;
}

export function PayslipCard({ d, employee, revokeStatus, pdf, ask, download, busy }: Props) {
  if (d.revoked === true)
    return (
      <article id={d.id} className={s.paper} tabIndex={-1}>
        <div className={s.paperHead}>
          <h2>{d.job}</h2>
          <p>{d.department}</p>
          <p className={s.note}>
            {period(d.month, false, d.year)} · № {d.id}
          </p>
          <p className={s.banner}>{d.revokeStatus ?? revokeStatus}</p>
        </div>
      </article>
    );
  return (
    <article id={d.id} tabIndex={-1} className={cn(s.paper, s.slip)} aria-label={"Листок — " + d.job}>
      <div className={s.paperHead}>
        <div className={s.headMain}>
          <div className={s.job}>
            <span className={s.jobIcon}>
              <FileText />
            </span>
            <div>
              <h2>
                {employee}
                {d.employeeNumber && " (" + d.employeeNumber + ")"}
              </h2>
              <p className={s.department}>{d.organization || "ФГБОУ ВО ДВГМУ Минздрава России"}</p>
              <p>{d.department}</p>
            </div>
          </div>
          <div className={s.terms}>
            <div>
              <h3>{d.job}</h3>
              <div className={s.salary}>
                Оклад <b className={s.money}>{money(d.salary)}</b>
                {d.payout != null && <p>К выплате по листку <b className={s.money}>{money(d.payout)}</b></p>}
              </div>
            </div>
            <div className={s.due}>
              {titles.due}
              <strong className={s.money}>
                <Amount kind="due" value={d.due} />
              </strong>
              {(isPaidInFull(d) || hasPartialPayment(d)) && <PaymentBadge fullyPaid={isPaidInFull(d)} />}
            </div>
          </div>
        </div>
        <div className={cn(s.meta, s.note)}>
          <Updated d={d} />
          <span>{description(d)}</span>
          <span>Получен порталом {d.received}</span>
          {d.formed && <span>Сформирован бухгалтерией {d.formed}</span>}
          {d.updated && <span>Обновлён бухгалтерией {d.updated}</span>}
        </div>
        {([d.add, d.take, d.paid, d.due].includes(null) ||
          Object.values(d.rows).some((rows) => rows.some((row) => row.amount === null))) && (
          <p className={s.banner}>Часть сумм ещё не поступила из 1С.</p>
        )}
      </div>
      <div className={s.detail}>
        <Ledger d={d} earnings ask={ask} />
        <Ledger d={d} earnings={false} ask={ask} />
      </div>
      <footer className={s.docFooter}>
        <div className={s.debt}>
          <div>
            <span>Долг за предприятием на начало месяца</span>
            <b className={s.money}>{money(d.before)}</b>
          </div>
          <div className={s.after}>
            <span>Долг за предприятием на конец месяца</span>
            <b className={s.money}>{money(d.after)}</b>
          </div>
        </div>
        <div className={s.balance}>
          {(d.balanceDue != null || d.propertyDeduction != null) && (
            <div className={s.balanceDetails}>
              {d.balanceDue != null && (
                <section>
                  <h3>Остаток к выплате</h3>
                  <b className={s.money}>
                    <Amount kind="due" value={d.balanceDue} />
                  </b>
                </section>
              )}
              {d.propertyDeduction != null && (
                <section>
                  <h3>Имущественные вычеты</h3>
                  <b className={s.money}>{money(d.propertyDeduction)}</b>
                </section>
              )}
            </div>
          )}
          <div className={s.docActions}>
            {download ? (
              <Button variant="outline" className={s.outline} disabled={busy} onClick={download}>
                <Download />
                Скачать PDF
              </Button>
            ) : pdf ? (
              <Button variant="outline" asChild className={s.outline}>
                <a
                  href={pdf}
                  download={`Расчётный листок ${period(d.month, false, d.year)} ${revision(d)}.pdf`}
                >
                  <Download />
                  Скачать PDF
                </a>
              </Button>
            ) : (
              <Button variant="outline" className={s.outline} onClick={(event) => {
                const slip = event.currentTarget.closest("article");
                if (!slip) return;
                slip.setAttribute("data-print-slip", "");
                try {
                  window.print();
                } finally {
                  slip.removeAttribute("data-print-slip");
                }
              }}>
                Печать / сохранить в PDF
              </Button>
            )}
            {ask && (
              <Button variant="outline" className={s.outline} onClick={() => ask(d)}>
                <MessageSquareText />
                Обратиться в бухгалтерию
              </Button>
            )}
          </div>
          <section className={s.income}>
            <h3>Общий облагаемый доход</h3>
            <span className={s.note}>
              <IncomePeriod d={d} />
            </span>
            <b className={s.money}>{money(d.income)}</b>
          </section>
        </div>
      </footer>
    </article>
  );
}
