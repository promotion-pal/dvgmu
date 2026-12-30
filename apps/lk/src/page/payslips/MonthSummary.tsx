import { ArrowUpRight } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/lib/utils";
import { areAllPayslipsPaid, summarize, summaryKeys } from "./summary";
import { titles, money, hasPartialPayment, isPaidInFull, type Totals, type Document } from "./model";
import { Amount, Updated, IncomePeriod, PaymentBadge } from "./PayslipCard";
import s from "./payslips.module.css";

function Metrics({ totals, paidInFull = false, partiallyPaid = false }: {
  totals: Totals;
  paidInFull?: boolean;
  partiallyPaid?: boolean;
}) {
  return (
    <dl className={s.sumGrid}>
      {summaryKeys(totals.payout != null).map((k) => (
        <div key={k}>
          <dt className={s.note}>{titles[k]}</dt>
          <dd>
            <strong className={s.money}>
              <Amount kind={k} value={totals[k]} />
            </strong>
            {k === "due" && (paidInFull || partiallyPaid) && <PaymentBadge fullyPaid={paidInFull} />}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function MonthSummary({
  docs,
  jump,
  revokeStatus,
  pending = false,
}: {
  docs: Document[];
  jump: (id: string) => void;
  revokeStatus: string;
  pending?: boolean;
}) {
  const { sums, incomplete } = summarize(docs);
  return (
    <>
      <section className={s.paper}>
        <div className={s.sumHead}>
          {(incomplete || pending) && (
            <p className={s.banner}>
              Сводка неполная. В каждом итоге учтены только доступные суммы актуальных листков.
            </p>
          )}
          <h2>Сводка за месяц</h2>
          <Metrics totals={sums} paidInFull={areAllPayslipsPaid(docs, pending)} />
        </div>
        {docs.map((d) => (
          <section className={cn(s.sumRow, !d.revoked && "portal-action-row")} key={d.id}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3>{d.job}</h3>
                <p className={s.note}>{d.department}</p>
                {d.revoked !== true && <Updated d={d} />}
              </div>
              {d.revoked !== true && (
                <Button variant="ghost" onClick={() => jump(d.id)}>
                  К листку <ArrowUpRight />
                </Button>
              )}
            </div>
            {d.revoked === true ? (
              <p className={s.banner}>{d.revokeStatus ?? revokeStatus}</p>
            ) : (
              <Metrics totals={d} paidInFull={isPaidInFull(d)} partiallyPaid={hasPartialPayment(d)} />
            )}
          </section>
        ))}
      </section>
      <section className={cn(s.paper, s.incomeInfo)}>
        <h3>Общий облагаемый доход</h3>
        <p className={s.note}>Суммы приведены по каждому документу отдельно.</p>
        <dl>
          {docs.map((d) =>
            d.revoked === true ? null : (
              <div key={d.id}>
                <dt>
                  {d.job} · № {d.id}{" "}
                  <span className={s.note}>
                    {" "}
                    · <IncomePeriod d={d} />
                  </span>
                </dt>
                <dd className={s.money}>{money(d.income)}</dd>
              </div>
            ),
          )}
        </dl>
      </section>
    </>
  );
}
