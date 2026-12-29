import { SectionButton, SectionNav } from "@/shared/components/section-nav";
import { useCallback, useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import { Navigate, useLocation, useSearchParams } from "react-router-dom";
import { ArrowLeft, ChartLine, ChevronDown, Clock3, LockKeyhole, UsersRound } from "lucide-react";
import {
  PayrollCoverage,
  PayrollPermission,
  type PayrollAnalyticsDocument,
  type PayrollSectorSummary,
  type PayrollSummaryResponse,
} from "@fesmu/contract/fesmu/salaria/v1/salaria_pb";
import { usePayrollAccess } from "@/features/salaria/payroll-access";
import { payrollClient, usePayrollRequest } from "@/features/salaria/payroll-api";
import { money, period } from "@/features/salaria/format";
import { MonthGrid } from "@/features/salaria/MonthGrid";
import { CommonControlState, CommonError, CommonServiceError } from "@/shared/components/state";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/shared/ui/dialog";
import { Picker } from "./Picker";
import { ComparisonRows, Method, Overview, Warning } from "./Overview";
import { MonthlyTable, Trend } from "./Trend";
import { EmployeeDetail } from "./EmployeeDetail";
import { PersonnelCategories } from "./PersonnelCategories";
import { Employees } from "./Employees";
import { summaryGrantKey } from "./protected-access";
import { active, aggregate } from "./aggregate";
import type { RecordVersion } from "./model";
import { PayrollPage } from "./PayrollPage";
import c from "./analytics.module.css";

const defaultPeriod = "2026-11";
const validPeriod = /^(?!0000)[0-9]{4}-(0[1-9]|1[0-2])$/;
const validYear = /^(?!0000)[0-9]{4}$/;
const updatedOn = new Intl.DateTimeFormat("ru-RU", { dateStyle: "medium", timeStyle: "short" });

const monthKey = (year: number, month: number) => `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`;
const isPartial = (data: PayrollSummaryResponse) => data.coverage === PayrollCoverage.PARTIAL;
const isWaiting = (data: PayrollSummaryResponse) => data.coverage === PayrollCoverage.WAITING && !data.hasRevoked;
const trendPoint = (data: PayrollSummaryResponse) => ({
  add: data.add ?? null,
  partial: { add: data.partialAdd },
  awaitingSlips: isWaiting(data),
});

function ServerOverview({ data, explain, annual }: {
  data: PayrollSummaryResponse;
  explain: () => void;
  annual: boolean;
}) {
  const partial = isPartial(data);
  const notice = data.coverage === PayrollCoverage.NO_DATA
    ? annual ? "За этот год пока нет данных о начислениях." : "За этот месяц нет подтверждённых данных."
    : undefined;
  return (
    <Overview
      unit={data.unit}
      annual={annual}
      explain={explain}
      notice={notice}
      countLabel={partial ? "Учтено сотрудников" : undefined}
      averageUnavailable={data.averageAdd === undefined && data.employees !== 0n}
      s={{
        add: data.add ?? null,
        take: data.take ?? null,
        due: data.due ?? null,
        payout: data.payout ?? null,
        count: data.employees ?? null,
        mean: data.averageAdd ?? null,
        partial: { add: data.partialAdd, take: data.partialTake, due: data.partialDue, payout: data.partialPayout },
        revoked: data.hasRevoked,
        updated: false,
        waiting: isWaiting(data),
        incomplete: partial,
      }}
    />
  );
}

function StaffingSectors({ sectors, annual, partial }: {
  sectors: PayrollSectorSummary[];
  annual: boolean;
  partial: boolean;
}) {
  const title = "Секторы по штатному расписанию";
  return (
    <section className={c.panel} aria-label={title}>
      <h2>{title}</h2>
      {!sectors.some((row) => row.sectorId) && <p className={c.note}>Для выбранного периода секторы ещё не настроены.</p>}
      {sectors.length > 0 && (
        <div className={c.sectorTable} data-slot="table-container" role="region" aria-label={title} tabIndex={0}>
          <table className={c.table} aria-label={title}>
            <thead><tr>
              <th scope="col">Сектор</th>
              {!annual && <th scope="col">Назначений по штатке</th>}
              <th scope="col">Сотрудников с листками</th>
              <th scope="col">Начислено</th>
            </tr></thead>
            <tbody>{sectors.map((row) => (
              <tr key={row.sectorId}>
                <th scope="row">{row.name}</th>
                {!annual && <td>{row.assignments?.toString() ?? "—"}</td>}
                <td>{row.employees.toString()}</td>
                <td>{row.employees === 0n ? "Нет листков" : money(row.add)}
                  {row.partialAdd && <span className={c.chip}>Неполные данные</span>}
                </td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {partial && <p className={c.note}>Показаны суммы по поступившим листкам.</p>}
    </section>
  );
}

function analyticsDocument(doc: PayrollAnalyticsDocument, month: number, unit: string): RecordVersion {
  const identity = { month: doc.period ? Number(doc.period.slice(5)) : month, unit, id: doc.id, ver: doc.version, person: doc.person, name: doc.name, job: doc.job };
  const amount = (value?: bigint) => value === undefined ? null : Number(value);
  return {
    ...identity,
    updated: doc.corrected,
    paidInFull: doc.paidInFull,
    add: amount(doc.add), take: amount(doc.take), due: amount(doc.due), payout: amount(doc.payout),
    items: doc.items.map((row) => ({
      label: row.label, amount: amount(row.amount), part: row.part, note: row.note, change: row.change,
    })),
  };
}

function SummaryDetails({ year, month, annual, unitId, roster, person, restoreFocus, filters, chooseMonth, chooseUnit, choosePerson, chooseTrend }: {
  year: number;
  month: number;
  annual: boolean;
  unitId: string;
  roster: boolean;
  person: string;
  restoreFocus: boolean;
  filters: ReactNode;
  chooseMonth: (month: number) => void;
  chooseUnit: (unitId: string) => void;
  choosePerson: (person: string) => void;
  chooseTrend: (trend: boolean) => void;
}) {
  const access = usePayrollAccess();
  const { search } = useLocation();
  const [popup, setPopup] = useState<"method" | "table">();
  const [query, setQuery] = useState("");
  const load = useCallback((signal: AbortSignal) =>
    payrollClient.payrollAnalyticsFetch({ period: monthKey(year, month), unitId, endMonth: 12, roster, person, annual }, { signal }),
  [year, month, unitId, roster, person, annual]);
  const state = usePayrollRequest(load);
  const ready = state.status === "ready";
  useLayoutEffect(() => {
    if (restoreFocus && ready) document.getElementById("payroll-scope")?.focus({ preventScroll: true });
  }, [ready, restoreFocus]);
  if (state.status === "missing" && person) {
    const updated = new URLSearchParams(search);
    updated.delete("person");
    return <Navigate to={{ search: updated.toString() }} replace state={{ notice: annual ? "За выбранный год у сотрудника нет доступного листка." : "За выбранный месяц у сотрудника нет доступного листка." }} />;
  }
  if (state.status !== "ready") {
    const denied = state.status === "denied";
    return (
      <>
        <div className={c.spread}>{filters}</div>
        <CommonControlState isLoading={state.status === "loading"} isError={state.status === "error" || state.status === "missing" || denied} isEmpty={false}
          error={denied
            ? <CommonError title="Сводка недоступна" description="Проверьте права на область." onRetry={access?.refresh} />
            : <CommonServiceError service="Salaria" onRetry={access?.refresh} />}
        />
      </>
    );
  }
  const { series: months, comparison: units, documents, canDetail } = state.data;
  const selected = annual ? state.data.annualSummary : months[month - 1];
  if (!selected) return <>{filters}<CommonServiceError service="Salaria" onRetry={access?.refresh} /></>;
  const series = months.map(trendPoint);
  const docs = documents.map((doc) => analyticsDocument(doc, month, unitId));
  const owner = person ? docs.find(active)?.name : undefined;
  const updated = selected.updatedAt ? Date.parse(selected.updatedAt) : NaN;
  const rows = units.flatMap((data) => data?.unit ? [{
    id: data.unit.id,
    name: data.unit.name,
    label: data.unit.name,
    amount: data.add ?? null,
    partial: data.partialAdd,
  }] : []).sort((a, b) => Number(b.amount ?? -1n) - Number(a.amount ?? -1n));
  return (
    <>
      <div className={c.spread}>
        {filters}
        <p className={c.date}>
          <Clock3 size={15} />
          {Number.isNaN(updated) ? "Дата обновления неизвестна" : <>Обновлено <time dateTime={selected.updatedAt}>{updatedOn.format(updated)}</time></>}
        </p>
      </div>
      {selected.hasDelay && <Warning text={annual ? "За некоторые месяцы задерживается передача листков." : "Передача листков за выбранный месяц задерживается."} />}
      {owner
        ? <Overview annual={annual} name={owner} unit={selected.unit} s={aggregate(docs)} explain={() => setPopup("method")} />
        : <ServerOverview data={selected} annual={annual} explain={() => setPopup("method")} />}
      {!unitId && <PersonnelCategories rows={state.data.categories} annual={annual} coverage={selected.coverage} />}
      {owner ? (
        <EmployeeDetail docs={docs} year={annual ? year : undefined} />
      ) : (
        <>
          {unitId && access?.canSummarizeUniversity && (
            <StaffingSectors sectors={state.data.sectors} annual={annual} partial={isPartial(selected)} />
          )}
          {unitId && canDetail && (
            <SectionNav label="Сведения о подразделении">
              <SectionButton active={roster} onClick={() => chooseTrend(false)}><UsersRound />Сотрудники</SectionButton>
              <SectionButton active={!roster} onClick={() => chooseTrend(true)}><ChartLine />Динамика</SectionButton>
            </SectionNav>
          )}
          {unitId && !canDetail && <p className={c.date}><LockKeyhole size={16} />Доступны только сводные показатели подразделения</p>}
          {unitId && canDetail && roster ? <Employees annual={annual} docs={docs} query={query} search={setQuery} select={choosePerson} /> : (
            <div className={rows.length ? c.panels : undefined}>
              <Trend series={series} month={annual ? undefined : month} annualAmount={selected.add ?? null}
                year={year} select={chooseMonth} table={() => setPopup("table")} />
              {rows.length > 0 && <ComparisonRows rows={rows} month={annual ? undefined : month} year={year} select={chooseUnit} />}
            </div>
          )}
        </>
      )}
      <Dialog open={popup !== undefined} onOpenChange={(open) => {
        if (!open) setPopup(undefined);
      }}>
        <DialogContent className={c.dialog} aria-describedby={undefined}>
          {popup === "method" ? (
            <><DialogTitle>Как рассчитаны показатели</DialogTitle><Method annual={annual} /></>
          ) : (
            <><DialogTitle>Начисления по месяцам</DialogTitle><MonthlyTable series={series} year={year} /></>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

function MonthPicker({ year, month, annual, choose }: { year: number; month: number; annual: boolean; choose: (period: string) => void }) {
  const [open, setOpen] = useState(false);
  const selectPeriod = (value: string) => {
    setOpen(false);
    choose(value);
  };
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button type="button" className={c.month}>{annual ? `Весь ${year} год` : period(month, false, year)}<ChevronDown size={20} /></button>
      </DialogTrigger>
      <DialogContent className={c.dialog} aria-describedby={undefined}>
        <DialogTitle>Выберите период</DialogTitle>
        <Button type="button" variant={annual ? "secondary" : "outline"} aria-pressed={annual}
          onClick={() => selectPeriod(String(year).padStart(4, "0"))}>
          Весь {year} год
        </Button>
        <MonthGrid
          options={Array.from({ length: 12 }, (_, i) => ({ value: i + 1, label: period(i + 1, false, year) }))}
          selected={annual ? undefined : month}
          onSelect={(value) => selectPeriod(monthKey(year, value))}
        />
      </DialogContent>
    </Dialog>
  );
}

export function ServerPayroll() {
  const access = usePayrollAccess();
  const [params, setParams] = useSearchParams();
  const { key, state: locationState } = useLocation();
  const info = access?.data;
  const university = access?.canSummarizeUniversity ?? false;
  const units = useMemo(() => (info?.units ?? []).filter((unit) =>
    info?.grants.some((grant) => grant.permission === PayrollPermission.UNIT_SUMMARY && grant.unitId === unit.id),
  ), [info]);
  const grantKey = summaryGrantKey(info?.grants ?? []);
  const firstScope = university ? "" : units[0]?.id ?? "";
  const unitId = params.get("unit") ?? firstScope;
  const requested = params.get("period") ?? defaultPeriod;
  const annual = validYear.test(requested);
  const person = params.get("person") ?? "";
  const canDetail = !!unitId && info?.grants.some((grant) => grant.permission === PayrollPermission.UNIT_DETAIL && grant.unitId === unitId);
  const roster = !person && !!canDetail && params.get("view") !== "trend";
  const allowedScope = unitId === "" ? university : units.some((unit) => unit.id === unitId);
  const [year, month = 1] = (annual || validPeriod.test(requested) ? requested : defaultPeriod).split("-").map(Number);
  const chooseUnit = (id: string) => {
    const updated = new URLSearchParams(params);
    updated.set("unit", id);
    updated.delete("person");
    updated.delete("view");
    setParams(updated);
  };
  const chooseMonth = (next: string) => {
    const updated = new URLSearchParams(params);
    updated.set("period", next);
    updated.delete("end");
    setParams(updated);
  };
  const choosePerson = (id: string) => {
    const updated = new URLSearchParams(params);
    if (id) updated.set("person", id); else updated.delete("person");
    setParams(updated);
  };
  const chooseTrend = (trend: boolean) => {
    const updated = new URLSearchParams(params);
    if (trend) updated.set("view", "trend"); else updated.delete("view");
    setParams(updated);
  };
  const scopes = {
    ...(university ? { university: "Весь университет" } : {}),
    ...Object.fromEntries(units.map((unit) => ["unit:" + unit.id, unit.name])),
  };
  const filters = (
    <div className="flex flex-wrap items-center gap-3">
      <MonthPicker key={key} year={year} month={month} annual={annual} choose={chooseMonth} />
      {((Object.keys(scopes).length > 1 && !!unitId && !person) || !allowedScope) && (
        <div className={c.unitPicker}>
          <Picker label="Область сводки" value={allowedScope ? (unitId ? "unit:" + unitId : "university") : ""}
            options={scopes} placeholder="Выберите область" onChange={(id) => chooseUnit(id === "university" ? "" : id.slice(5))} />
        </div>
      )}
    </div>
  );
  return (
    <PayrollPage title="Аналитика зарплаты"
      profile={university ? "Ректор" : "Руководитель подразделения"}>
      {person && <button type="button" className={c.back} onClick={() => choosePerson("")}><ArrowLeft size={16} />К подразделению</button>}
      {!person && university && !!unitId && (
        <button type="button" className={c.back} onClick={() => chooseUnit("")}><ArrowLeft size={16} />К университету</button>
      )}
      {typeof locationState?.notice === "string" && <Warning text={locationState.notice} />}
      {allowedScope && (!person || canDetail)
        ? <SummaryDetails key={`${key}/${access?.refreshCount}/${grantKey}`} year={year} month={month} annual={annual} unitId={unitId}
            roster={roster} person={person} restoreFocus={typeof locationState?.notice === "string"} filters={filters} chooseUnit={chooseUnit}
            choosePerson={choosePerson} chooseTrend={chooseTrend} chooseMonth={(value) => chooseMonth(monthKey(year, value))} />
        : <>{filters}<CommonError title="Сводка недоступна" description={person ? "У вашей учётной записи нет права на эту карточку." : "Выберите область, на которую у вас есть право."} /></>}
    </PayrollPage>
  );
}
