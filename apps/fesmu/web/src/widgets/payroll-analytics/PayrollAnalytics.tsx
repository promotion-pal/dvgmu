import { startTransition, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  ChartLine,
  ChevronDown,
  Clock3,
  FlaskConical,
  LockKeyhole,
  UsersRound,
} from "lucide-react";
import { ThemeButton } from "@/features/salaria/ThemeButton";
import { period } from "@/features/salaria/format";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/shared/ui/dialog";
import {
  address,
  allowedUnits,
  canDetail,
  initial,
  parseView,
  resolve,
  type Settings,
  type View,
} from "./access";
import { aggregate, freshness, restrict } from "./aggregate";
import { dataset } from "./demo-data";
import type { Sample } from "./model";
import { DemoSettings } from "./DemoSettings";
import { Picker } from "./Picker";
import { Comparison, Method, Overview, Warning } from "./Overview";
import { MonthlyTable, Trend } from "./Trend";
import { Employees } from "./Employees";
import { EmployeeDetail } from "./EmployeeDetail";
import c from "./analytics.module.css";

type Popup = "settings" | "months" | "method" | "table";

export function PayrollAnalytics({ sample }: { sample: Sample }) {
  const location = useLocation();
  const navigate = useNavigate();
  const [settings, setSettings] = useState(initial);
  const [popup, setPopup] = useState<Popup | null>(null);
  const [query, setQuery] = useState("");
  const opener = useRef<HTMLElement | null>(null);
  const requested = parseView(new URLSearchParams(location.search));
  const { month, end } = requested;
  const year = useMemo(
    () => Array.from({ length: 12 }, (_, i) => dataset(i + 1, settings.scenario, sample)),
    [settings.scenario, sample],
  );
  const data = year[month - 1];
  const { unit, person, detail, scoped, problem } = resolve(settings, requested, data.docs);
  const rector = settings.role === "rector";
  const view: View = {
    month,
    end,
    unit: unit?.id,
    person: person?.person,
    trend: !!unit && !person && requested.trend,
  };
  const series = year.slice(0, end).map((d) => aggregate(restrict(d.docs, unit?.id), d.waiting));
  const stats = person ? aggregate(scoped) : series[month - 1];

  // Discard a search or an open dialog before drawing a different scope, even on browser Back.
  const scope = month + "/" + unit?.id + "/" + detail;
  const [lastScope, setLastScope] = useState(scope);
  if (scope !== lastScope) {
    setLastScope(scope);
    setQuery("");
  }
  const [lastKey, setLastKey] = useState(location.key);
  if (location.key !== lastKey) {
    setLastKey(location.key);
    setPopup(null);
  }
  useLayoutEffect(() => {
    // Closing a dialog must not return focus to the previous scope's controls.
    opener.current = null;
    document.getElementById("payroll-scope")?.focus({ preventScroll: true });
    document.getElementById("payroll-top")?.scrollIntoView({ block: "start" });
  }, [unit?.id, person?.person]);

  const go = (next: View, replace = false) => navigate({ search: address(next) }, { replace });
  const chooseUnit = (unit?: string) => go({ month, end, unit });
  function open(id: Popup) {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setPopup(id);
  }
  function apply(next: Settings) {
    const changed = next.role !== settings.role || next.assigned !== settings.assigned;
    const reset = next.scenario !== settings.scenario;
    const unitId = changed ? (next.role === "head" ? next.assigned : undefined) : unit?.id;
    const keep = !changed && !reset && canDetail(next, unitId);
    startTransition(() => {
      setPopup(null);
      setQuery("");
      setSettings(next);
      go(
        {
          month: reset ? 11 : month,
          end: reset ? 11 : end,
          unit: unitId,
          person: keep ? view.person : undefined,
          trend: keep && view.trend,
        },
        true,
      );
    });
  }
  if (!rector && !unit) return <Warning text="Подразделение недоступно." />;
  const notice = problem || location.state?.notice;
  const chart = (
    <Trend
      key={`${unit?.id}/${end}/${settings.scenario}`}
      series={series}
      month={month}
      select={(m) => go({ ...view, month: m })}
      table={() => open("table")}
    />
  );
  return (
    <div className={c.root} id="payroll-top">
      {/* Keep the theme and focus target mounted while correcting the URL to the allowed scope. */}
      {problem && (
        <Navigate
          to={{ search: address({ month, end, unit: unit?.id }) }}
          replace
          state={{ notice: problem }}
        />
      )}
      <div className={c.toolbar}>
        <span className={c.profile}>
          {rector ? "Ректор" : "Руководитель подразделения"} <span className={c.note}>· Демо</span>
        </span>
        <div className={c.actions}>
          <Button variant="outline" size="sm" onClick={() => open("settings")}>
            <FlaskConical />
            Настройки демо
          </Button>
          <ThemeButton />
        </div>
      </div>
      {(person || (unit && rector)) && (
        <button className={c.back} onClick={() => chooseUnit(person ? unit?.id : undefined)}>
          <ArrowLeft size={16} />
          {person ? "К подразделению" : "К университету"}
        </button>
      )}
      <div className={c.spread}>
        <button className={c.month} aria-haspopup="dialog" onClick={() => open("months")}>
          {period(month)}
          <ChevronDown size={20} />
        </button>
        <span className={c.date}>
          <Clock3 size={15} />
          {freshness(month, stats)}
        </span>
      </div>
      {rector && unit && (
        <div className={c.unitPicker}>
          <Picker
            label="Подразделение"
            value={unit.id}
            options={Object.fromEntries(allowedUnits(settings).map((u) => [u.id, u.label]))}
            onChange={chooseUnit}
          />
        </div>
      )}
      {notice && <Warning text={notice} />}
      <Overview name={person?.name} unit={unit} s={stats} explain={() => open("method")} />
      {!unit ? (
        <div className={c.panels}>
          {chart}
          <Comparison month={month} data={data} select={chooseUnit} />
        </div>
      ) : person ? (
        <EmployeeDetail docs={scoped} />
      ) : detail ? (
        <>
          <div className={c.tabs} role="group" aria-label="Сведения о подразделении">
            <Button
              size="sm"
              variant="ghost"
              aria-pressed={!view.trend}
              onClick={() => go({ ...view, trend: false })}
            >
              <UsersRound />
              Сотрудники
            </Button>
            <Button
              size="sm"
              variant="ghost"
              aria-pressed={!!view.trend}
              onClick={() => go({ ...view, trend: true })}
            >
              <ChartLine />
              Динамика
            </Button>
          </div>
          {view.trend ? (
            chart
          ) : (
            <Employees
              docs={scoped}
              query={query}
              search={setQuery}
              select={(p) => go({ ...view, person: p })}
            />
          )}
        </>
      ) : (
        <>
          <p className={c.date}>
            <LockKeyhole size={16} />
            Доступны только сводные показатели подразделения
          </p>
          {chart}
        </>
      )}
      <Dialog
        open={popup !== null}
        onOpenChange={(v) => {
          if (!v) setPopup(null);
        }}
      >
        <DialogContent
          className={c.dialog}
          aria-describedby={undefined}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            const target = opener.current?.isConnected
              ? opener.current
              : document.getElementById("payroll-scope");
            target?.focus({ preventScroll: true });
          }}
        >
          {popup === "settings" && <DemoSettings settings={settings} onApply={apply} />}
          {popup === "months" && (
            <>
              <DialogTitle>Выберите месяц</DialogTitle>
              <div className={c.months}>
                {year.map((_, i) => (
                  <Button
                    variant="ghost"
                    key={i}
                    aria-pressed={i + 1 === month}
                    onClick={() => {
                      setPopup(null);
                      go({ ...view, month: i + 1, end: i + 1 });
                    }}
                  >
                    {period(i + 1)}
                  </Button>
                ))}
              </div>
            </>
          )}
          {popup === "method" && (
            <>
              <DialogTitle>Как рассчитаны показатели</DialogTitle>
              <Method />
            </>
          )}
          {popup === "table" && (
            <>
              <DialogTitle>Начисления по месяцам</DialogTitle>
              <MonthlyTable series={series} />
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
