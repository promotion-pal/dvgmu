import { useCallback, useMemo, useState, type ReactNode } from "react";
import { Navigate, useLocation, useSearchParams } from "react-router-dom";
import { ArrowLeft, ChartLine, ChevronDown, Clock3, FlaskConical, LockKeyhole, UsersRound } from "lucide-react";
import {
  PayrollCoverage,
  PayrollPermission,
  type PayrollExampleDocument,
  type PayrollSummaryResponse,
} from "@fesmu/contract/fesmu/salaria/v1/salaria_pb";
import { usePayrollAccess } from "@/features/salaria/payroll-access";
import { payrollClient, usePayrollRequest } from "@/features/salaria/payroll-api";
import { period } from "@/features/salaria/format";
import { CommonControlState, CommonError, CommonServiceError } from "@/shared/components/state";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/shared/ui/dialog";
import { Picker } from "./Picker";
import { ComparisonRows, Method, Overview, Warning } from "./Overview";
import { MonthlyTable, Trend } from "./Trend";
import { EmployeeDetail } from "./EmployeeDetail";
import { Employees } from "./Employees";
import { active, aggregate } from "./aggregate";
import { scenarios, type RecordVersion, type Scenario } from "./model";
import { PayrollPage } from "./PayrollPage";
import c from "./analytics.module.css";

const defaultPeriod = "2026-11";
const validPeriod = /^2026-(0[1-9]|1[0-2])$/;
const updatedOn = new Intl.DateTimeFormat("ru-RU", { dateStyle: "medium", timeStyle: "short" });

const monthKey = (year: number, month: number) => `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`;
const isPartial = (data: PayrollSummaryResponse) => data.coverage === PayrollCoverage.PARTIAL;
const trendPoint = (data: PayrollSummaryResponse) => ({ add: data.add ?? null, partial: { add: data.partialAdd } });

function ServerOverview({ data, explain }: { data: PayrollSummaryResponse; explain: () => void }) {
  const partial = isPartial(data);
  const waiting = data.coverage === PayrollCoverage.WAITING;
  const notice = data.coverage === PayrollCoverage.NO_DATA ? "За этот месяц нет подтверждённых данных." : undefined;
  return (
    <Overview
      unit={data.unit}
      explain={explain}
      notice={notice}
      countLabel={partial ? "Учтено сотрудников" : undefined}
      averageUnavailable={data.averageAdd === undefined && data.employees !== 0n}
      s={{
        add: data.add ?? null,
        take: data.take ?? null,
        due: data.due ?? null,
        count: data.employees ?? null,
        mean: data.averageAdd ?? null,
        partial: { add: data.partialAdd, take: data.partialTake, due: data.partialDue },
        revoked: data.hasRevoked,
        updated: data.hasCorrections,
        waiting,
        incomplete: partial,
      }}
    />
  );
}

function documentFromExample(doc: PayrollExampleDocument, month: number, unit: string): RecordVersion {
  const identity = { month, unit, id: doc.id, ver: doc.version, person: doc.person, name: doc.name, job: doc.job };
  if (doc.revoked) return { ...identity, revoked: true };
  const amount = (value?: bigint) => value === undefined ? null : Number(value);
  return {
    ...identity,
    updated: doc.updated,
    add: amount(doc.add), take: amount(doc.take), due: amount(doc.due),
    items: doc.items.map((row) => ({
      label: row.label, amount: amount(row.amount), part: row.part, note: row.note, change: row.change,
    })),
  };
}

function SummaryDetails({ year, month, end, unitId, scenario, roster, person, filters, chooseMonth, chooseUnit, choosePerson, chooseTrend }: {
  year: number;
  month: number;
  end: number;
  unitId: string;
  scenario: Scenario;
  roster: boolean;
  person: string;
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
    payrollClient.payrollExampleFetch({ period: monthKey(year, month), unitId, endMonth: end, scenario, roster, person }, { signal }),
  [year, month, end, unitId, scenario, roster, person]);
  const state = usePayrollRequest(load);
  if (state.status === "missing" && person) {
    const updated = new URLSearchParams(search);
    updated.delete("person");
    return <Navigate to={{ search: updated.toString() }} replace state={{ notice: "За выбранный месяц у сотрудника нет доступного листка." }} />;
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
  const selected = months[month - 1];
  const series = months.map(trendPoint);
  const docs = documents.map((doc) => documentFromExample(doc, month, unitId));
  const owner = person ? docs.find(active)?.name : undefined;
  const updated = selected.updatedAt ? Date.parse(selected.updatedAt) : NaN;
  const rows = units.flatMap((data) => data?.unit ? [{
    id: data.unit.id,
    name: data.unit.name,
    label: data.unit.name,
    amount: data.add ?? null,
    partial: data.partialAdd,
    updated: data.hasCorrections,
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
      {owner
        ? <Overview name={owner} unit={selected.unit} s={aggregate(docs)} explain={() => setPopup("method")} />
        : <ServerOverview data={selected} explain={() => setPopup("method")} />}
      {owner ? (
        <EmployeeDetail docs={docs} />
      ) : (
        <>
          {unitId && canDetail && (
            <div className={c.tabs} role="group" aria-label="Сведения о подразделении">
              <Button variant="ghost" size="sm" aria-pressed={roster} onClick={() => chooseTrend(false)}><UsersRound />Сотрудники</Button>
              <Button variant="ghost" size="sm" aria-pressed={!roster} onClick={() => chooseTrend(true)}><ChartLine />Динамика</Button>
            </div>
          )}
          {unitId && !canDetail && <p className={c.date}><LockKeyhole size={16} />Доступны только сводные показатели подразделения</p>}
          {unitId && canDetail && roster ? <Employees docs={docs} query={query} search={setQuery} select={choosePerson} /> : (
            <div className={rows.length ? c.panels : undefined}>
              <Trend series={series} month={month} year={year} select={chooseMonth} table={() => setPopup("table")} />
              {rows.length > 0 && <ComparisonRows rows={rows} month={month} year={year} select={chooseUnit} />}
            </div>
          )}
        </>
      )}
      <Dialog open={popup !== undefined} onOpenChange={(open) => {
        if (!open) setPopup(undefined);
      }}>
        <DialogContent className={c.dialog} aria-describedby={undefined}>
          {popup === "method" ? (
            <><DialogTitle>Как рассчитаны показатели</DialogTitle><Method /></>
          ) : (
            <><DialogTitle>Начисления по месяцам</DialogTitle><MonthlyTable series={series} year={year} /></>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

function MonthPicker({ year, month, choose }: { year: number; month: number; choose: (period: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button type="button" className={c.month}>{period(month, false, year)}<ChevronDown size={20} /></button>
      </DialogTrigger>
      <DialogContent className={c.dialog} aria-describedby={undefined}>
        <DialogTitle>Выберите месяц</DialogTitle>
        <div className={c.months}>
          {Array.from({ length: 12 }, (_, index) => index + 1).map((value) => (
            <Button type="button" variant="ghost" key={value} aria-pressed={month === value}
              onClick={() => {
                setOpen(false);
                choose(monthKey(year, value));
              }}>
              {period(value, false, year)}
            </Button>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ScenarioSettings({ scenario, apply }: { scenario: Scenario; apply: (next: Scenario) => void }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(scenario);
  return (
    <Dialog open={open} onOpenChange={(next) => {
      if (next) setDraft(scenario);
      setOpen(next);
    }}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm"><FlaskConical />Настройки демо</Button>
      </DialogTrigger>
      <DialogContent className={c.dialog}>
        <DialogTitle>Настройки демо</DialogTitle>
        <DialogDescription>Сценарий меняет вымышленные данные аналитики для этой страницы.</DialogDescription>
        <form className={c.form} onSubmit={(event) => {
          event.preventDefault();
          setOpen(false);
          apply(draft);
        }}>
          <div>
            Данные за ноябрь
            <Picker label="Данные за ноябрь" value={draft} options={scenarios} onChange={(value) => setDraft(value as Scenario)} />
          </div>
          <div className="flex justify-end gap-2">
            <DialogClose asChild><Button type="button" variant="outline">Отмена</Button></DialogClose>
            <Button type="submit">Применить</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function ServerPayroll() {
  const access = usePayrollAccess();
  const [params, setParams] = useSearchParams();
  const { key, state: locationState } = useLocation();
  const info = access?.data;
  const university = info?.grants.some((grant) => grant.permission === PayrollPermission.UNIVERSITY_SUMMARY) ?? false;
  const units = useMemo(() => (info?.units ?? []).filter((unit) =>
    info?.grants.some((grant) => grant.permission === PayrollPermission.UNIT_SUMMARY && grant.unitId === unit.id),
  ), [info]);
  const firstScope = university ? "" : units[0]?.id ?? "";
  const unitId = params.get("unit") ?? firstScope;
  const person = params.get("person") ?? "";
  const canDetail = !!unitId && info?.grants.some((grant) => grant.permission === PayrollPermission.UNIT_DETAIL && grant.unitId === unitId);
  const roster = !person && !!canDetail && params.get("view") !== "trend";
  const selectedScenario = params.get("scenario") ?? "regular";
  const scenario = Object.hasOwn(scenarios, selectedScenario) ? selectedScenario as Scenario : "regular";
  const allowedScope = unitId === "" ? university : units.some((unit) => unit.id === unitId);
  const requested = params.get("period") ?? defaultPeriod;
  const [year, month] = (validPeriod.test(requested) ? requested : defaultPeriod).split("-").map(Number);
  const requestedEnd = Number(params.get("end"));
  const end = Number.isInteger(requestedEnd) && requestedEnd <= 12 ? Math.max(month, requestedEnd) : month;
  const chooseUnit = (id: string) => {
    const updated = new URLSearchParams(params);
    updated.set("unit", id);
    updated.delete("person");
    updated.delete("view");
    setParams(updated);
  };
  const chooseMonth = (next: string, range?: number) => {
    const updated = new URLSearchParams(params);
    updated.set("period", next);
    if (range) updated.set("end", String(range)); else updated.delete("end");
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
  const changeScenario = (next: Scenario) => {
    if (next === scenario) return;
    const updated = new URLSearchParams(params);
    updated.set("scenario", next);
    updated.set("period", defaultPeriod);
    updated.delete("end");
    updated.delete("person");
    setParams(updated, { replace: true });
  };
  const scopes = {
    ...(university ? { university: "Весь университет" } : {}),
    ...Object.fromEntries(units.map((unit) => ["unit:" + unit.id, unit.name])),
  };
  const filters = (
    <div className="flex flex-wrap items-center gap-3">
      <MonthPicker key={key} year={year} month={month} choose={chooseMonth} />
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
      profile={university ? "Ректор" : "Руководитель подразделения"}
      action={<ScenarioSettings scenario={scenario} apply={changeScenario} />}>
      {person && <button type="button" className={c.back} onClick={() => choosePerson("")}><ArrowLeft size={16} />К подразделению</button>}
      {!person && university && !!unitId && (
        <button type="button" className={c.back} onClick={() => chooseUnit("")}><ArrowLeft size={16} />К университету</button>
      )}
      {typeof locationState?.notice === "string" && <Warning text={locationState.notice} />}
      {allowedScope && (!person || canDetail)
        ? <SummaryDetails key={`${key}/${access?.refreshCount}`} year={year} month={month} end={end} unitId={unitId}
            scenario={scenario} roster={roster} person={person} filters={filters} chooseUnit={chooseUnit}
            choosePerson={choosePerson} chooseTrend={chooseTrend} chooseMonth={(value) => chooseMonth(monthKey(year, value), end)} />
        : <>{filters}<CommonError title="Сводка недоступна" description={person ? "У вашей учётной записи нет права на эту карточку." : "Выберите область, на которую у вас есть право."} /></>}
    </PayrollPage>
  );
}
