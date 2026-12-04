import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  Bell,
  Check,
  ChevronDown,
  Clock,
  FileText,
  FlaskConical,
  Layers,
  MessagesSquare,
  Moon,
  Sun,
} from "lucide-react";
import { toast } from "sonner";
import { useHeader } from "@/widgets/layout/header";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/shared/ui/dialog";
import { cn } from "@/shared/lib/utils";
import { PayslipCard } from "./PayslipCard";
import { MonthSummary } from "./MonthSummary";
import { MyRequests } from "./MyRequests";
import { QuestionDialog } from "./QuestionDialog";
import { employee, scenarios, type Scenario } from "./demo-data";
import { demoSource } from "./demo-pdf";
import { period, questionFor, type Question, type Request } from "./model";
import s from "./payslips.module.css";

type Popup = "period" | "demo" | "notice" | Question;
type View = "docs" | "summary" | "requests";

function ThemeButton() {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));
  useEffect(() => {
    const classes = document.documentElement.classList;
    const original = classes.contains("dark");
    classes.toggle("dark", dark);
    return () => {
      classes.toggle("dark", original);
    };
  }, [dark]);
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={dark ? "Светлая тема" : "Тёмная тема"}
      onClick={() => setDark(!dark)}
    >
      {dark ? <Sun /> : <Moon />}
    </Button>
  );
}

function focusSlip(id: string) {
  const el = document.getElementById(id);
  el?.focus({ preventScroll: true });
  el?.scrollIntoView({ block: "start" });
}

export default function PayslipsPage() {
  const { setHeader } = useHeader();
  const setTitle = useEffectEvent((title: string) => setHeader(title));
  useLayoutEffect(() => {
    setTitle("Расчётные листки");
    return () => setTitle("ДВГМУ");
  }, []);

  const [params, setParams] = useSearchParams();
  const [scenario, setScenario] = useState<Scenario>("regular");
  const [expected, setExpected] = useState(false);
  const [popup, setPopup] = useState<Popup | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [requests, setRequests] = useState<Request[]>([]);
  const opener = useRef<HTMLElement | null>(null);
  const source = demoSource(scenario);
  const requestedMonth = Number(params.get("month"));
  const month = source.months.includes(requestedMonth) ? requestedMonth : 11;
  const view = params.get("view");
  const docs = source.documents(month);
  const summary = view === "summary" && docs.length > 1;
  const inbox = view === "requests";
  const target = params.get("slip");
  const revokeStatus =
    "Расчётный лист на актуализации в бухгалтерии · " +
    (expected ? "Замена ожидается 04.12.2026" : "Дата замены неизвестна");

  useLayoutEffect(() => {
    if (target) focusSlip(target);
    else window.scrollTo(0, 0);
  }, [month, view, target]);

  useEffect(() => {
    // Back/Forward bypass go(). Keep drafts but don't return focus to the previous view.
    function closeOnHistoryChange() {
      opener.current = null;
      setPopup(null);
    }
    window.addEventListener("popstate", closeOnHistoryChange, true);
    return () => window.removeEventListener("popstate", closeOnHistoryChange, true);
  }, []);

  function open(value: Popup) {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setPopup(value);
  }
  function go(m: number, next: View = "docs", id?: string) {
    setPopup(null);
    if (id) opener.current = null;
    if (m === month && next === view && id && id === target) {
      focusSlip(id);
      return;
    }
    setParams({ month: String(m), view: next, ...(id ? { slip: id } : {}) });
  }
  function selectScenario(key: Scenario) {
    setScenario(key);
    go(key === "pending" || key === "awaiting" ? 12 : 11);
  }
  function send(question: Question) {
    const text = drafts[question.key]?.trim();
    if (!text) return;
    setRequests((items) => [{ ...question, text }, ...items]);
    setDrafts((items) => ({ ...items, [question.key]: "" }));
    setPopup(null);
    toast("Учебный вопрос сохранён в «Моих обращениях»");
  }
  const jump = (id: string) => go(month, "docs", id);
  const back = (
    <Button variant="outline" onClick={() => go(month)}>
      <ArrowLeft />К листкам
    </Button>
  );
  return (
    <section className={s.page} aria-label="Расчётные листки">
      <div className={s.bar}>
        {inbox ? (
          back
        ) : (
          <Button
            variant="ghost"
            className={s.month}
            aria-haspopup="dialog"
            onClick={() => open("period")}
          >
            {period(month)}
            <ChevronDown />
          </Button>
        )}
        <div className={s.tools}>
          <Button
            variant="ghost"
            size="sm"
            className={s.demo}
            aria-label="Демо · Тестовые данные"
            title="Выбрать сценарий"
            onClick={() => open("demo")}
          >
            <FlaskConical />
            Тестовые данные
            <ChevronDown />
          </Button>
          {scenario === "updated" && (
            <Button
              size="icon"
              variant="ghost"
              className={s.valueTake}
              aria-label="Листок обновлён"
              onClick={() => open("notice")}
            >
              <Bell />
            </Button>
          )}
          <ThemeButton />
        </div>
      </div>
      {!inbox && (
        <div className={s.bar}>
          <div className={s.jumps}>
            {docs.length > 1 &&
              !summary &&
              docs.map((d) => (
                <Button
                  key={d.id}
                  variant="outline"
                  size="sm"
                  className={s.jobLink}
                  onClick={() => jump(d.id)}
                >
                  <FileText />
                  {d.job}
                </Button>
              ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="ghost" size="sm" onClick={() => go(month, "requests")}>
              <MessagesSquare />
              Мои обращения{requests.length > 0 && " (" + requests.length + ")"}
            </Button>
            {summary
              ? back
              : docs.length > 1 && (
                  <Button onClick={() => go(month, "summary")}>
                    <Layers />
                    Объединить суммы
                  </Button>
                )}
          </div>
        </div>
      )}
      {!inbox && scenario === "delayed" && month === 11 && (
        <p className={s.banner}>
          Обновление задерживается. Доступны листки, полученные порталом 02.12.2026.
        </p>
      )}
      {inbox ? (
        <MyRequests requests={requests} />
      ) : docs.length === 0 ? (
        <section className={cn(s.paper, s.empty)}>
          <div className={s.banner}>
            <Clock />
            <h2>{scenario === "pending" ? scenarios.pending : scenarios.awaiting}</h2>
            <p>{expected ? "Ожидаемая дата формирования — 11.01.2027" : "Дата неизвестна"}</p>
          </div>
        </section>
      ) : summary ? (
        <MonthSummary docs={docs} jump={jump} revokeStatus={revokeStatus} />
      ) : (
        <div className={s.papers}>
          {docs.map((doc) => (
            <PayslipCard
              key={doc.id}
              d={doc}
              employee={employee}
              revokeStatus={revokeStatus}
              ask={(d, row) => open(questionFor(d, row))}
              pdf={doc.revoked === true ? undefined : source.pdf(doc)}
            />
          ))}
        </div>
      )}
      <Dialog
        open={popup !== null}
        onOpenChange={(shown) => {
          if (!shown) setPopup(null);
        }}
      >
        <DialogContent
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            if (opener.current) opener.current.focus({ preventScroll: true });
            else if (target) focusSlip(target);
          }}
        >
          {popup === "period" && (
            <>
              <DialogTitle>Расчётный месяц</DialogTitle>
              <DialogDescription className="sr-only">
                Выберите месяц для просмотра листков.
              </DialogDescription>
              <div className="grid gap-1">
                {[...source.months].reverse().map((m) => (
                  <Button
                    key={m}
                    className={s.choice}
                    variant="ghost"
                    aria-pressed={month === m}
                    onClick={() => go(m)}
                  >
                    {period(m)}
                    {month === m && <Check />}
                  </Button>
                ))}
              </div>
            </>
          )}
          {popup === "demo" && (
            <>
              <DialogTitle>Демо</DialogTitle>
              <DialogDescription>
                Все данные вымышлены. Выберите состояние листка для проверки.
              </DialogDescription>
              <div className="grid min-w-0 gap-1">
                {(Object.keys(scenarios) as Scenario[]).map((k) => (
                  <Button
                    key={k}
                    variant="ghost"
                    className={s.choice}
                    aria-pressed={scenario === k}
                    onClick={() => selectScenario(k)}
                  >
                    {scenarios[k]}
                    {scenario === k && <Check />}
                  </Button>
                ))}
              </div>
              <label className="flex gap-2">
                <input
                  type="checkbox"
                  checked={expected}
                  onChange={(e) => setExpected(e.target.checked)}
                />
                Бухгалтерия сообщила ожидаемую дату
              </label>
            </>
          )}
          {popup === "notice" && (
            <>
              <DialogTitle>Уведомления</DialogTitle>
              <DialogDescription>Расчётный листок за ноябрь обновлён.</DialogDescription>
              <Button onClick={() => go(11, "docs", source.documents(11)[0].id)}>Открыть листок</Button>
            </>
          )}
          {popup && typeof popup === "object" && (
            <QuestionDialog
              question={popup}
              draft={drafts[popup.key] ?? ""}
              edit={(text) => setDrafts((items) => ({ ...items, [popup.key]: text }))}
              submit={() => send(popup)}
            />
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}
