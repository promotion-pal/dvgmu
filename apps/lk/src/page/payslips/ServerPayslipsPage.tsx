import { SectionButton, SectionNav } from "@/shared/components/section-nav";
import { useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from "react";
import { Link, useSearchParams } from "react-router";
import { Code, ConnectError, createClient } from "@connectrpc/connect";
import { SalariaService, type Document as Received } from "@fesmu/contract/fesmu/salaria/v1/salaria_pb";
import { ArrowLeft, ChevronDown, Layers, MessagesSquare, RefreshCw } from "lucide-react";
import { MonthGrid } from "@/features/salaria/MonthGrid";
import { CommonError } from "@/shared/components/state";
import { connectTransport } from "@/features/salaria/transport";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/shared/ui/dialog";
import { History } from "../salaria-monitor/History";
import { PayslipImport } from "./PayslipImport";
import { PayslipCard } from "./PayslipCard";
import { MonthSummary } from "./MonthSummary";
import { QuestionDialog } from "./QuestionDialog";
import { ServerQuestions } from "./ServerQuestions";
import { questionFor, type Question, type Row, type Slip } from "./model";
import { fromServer, expected, label } from "./source";
import s from "./payslips.module.css";

const client = createClient(SalariaService, connectTransport);
const states: Record<string, string> = {
  pending: "Листок ещё не сформирован",
  awaiting: "Листок ещё не получен",
  delayed: "Обновление задерживается",
};
type QuestionTarget = { question: Question; document: Slip; row?: Row };
type QuestionDrafts = Record<string, { text: string; key?: string }>;

async function load(params: URLSearchParams, signal: AbortSignal) {
  const options = { signal };
  const info = await client.overview({}, options);
  const defaultView = info.periods.length
    ? "docs"
    : info.canMonitor
      ? "monitor"
      : info.canAudit
        ? "audit"
        : "docs";
  const view = params.get("view") || defaultView;
  if (view === "import") return { info, view };
  if (view === "questions" || view === "question-queue") {
    const before = BigInt(params.get("before") || "0");
    const questions = view === "question-queue"
      ? await client.payslipQuestionQueueFetch({ before }, options)
      : await client.myPayslipQuestionsFetch({ before }, options);
    return { info, view, questions, before };
  }
  if (view === "monitor" || view === "audit") {
    const before = BigInt(params.get("before") || "0");
    const history =
      view === "monitor"
        ? await client.monitor({ before }, options)
        : await client.audit({ before }, options);
    return { info, view, history, before };
  }
  const period = params.get("period") || info.latest || info.periods[0];
  const month = period ? await client.month({ period, id: params.get("slip") || "" }, options) : undefined;
  return { info, view, period, month, docs: month?.documents.map(fromServer) ?? [] };
}
type Snapshot = Awaited<ReturnType<typeof load>>;

function focusSlip(id: string) {
  const el = document.getElementById(id);
  el?.focus({ preventScroll: true });
  el?.scrollIntoView({ block: "start" });
}

function PayslipMonths({ periods, selected, onSelect }: {
  periods: string[];
  selected: string;
  onSelect: (period: string) => void;
}) {
  const years = new Map<string, string[]>();
  for (const period of periods) {
    const year = period.slice(0, 4);
    const months = years.get(year) ?? [];
    months.push(period);
    years.set(year, months);
  }
  return (
    <div className="grid gap-4">
      {[...years].map(([year, months]) => (
        <div key={year} className="grid gap-2">
          {years.size > 1 && <h3 className="text-sm font-medium text-muted-foreground">{year}</h3>}
          <MonthGrid
            options={months.sort().map((value) => ({ value, label: label(value) }))}
            selected={selected}
            onSelect={onSelect}
          />
        </div>
      ))}
    </div>
  );
}

function Workspace({ reload, drafts, setDrafts, focusMonthRef }: {
  reload: (message?: string) => void;
  drafts: QuestionDrafts;
  setDrafts: Dispatch<SetStateAction<QuestionDrafts>>;
  focusMonthRef: RefObject<string | undefined>;
}) {
  const [params, setParams] = useSearchParams();
  const [data, setData] = useState<Snapshot>();
  const [failure, setFailure] = useState<Code>();
  const [popup, setPopup] = useState<"month" | QuestionTarget>();
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [questionError, setQuestionError] = useState("");
  const active = useRef<AbortController | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const monthButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const ctl = new AbortController();
    active.current = ctl;
    load(params, ctl.signal).then(
      (r) => {
        if (!ctl.signal.aborted) setData(r);
      },
      (error) => {
        if (!ctl.signal.aborted) setFailure(ConnectError.from(error).code);
      },
    );
    return () => ctl.abort();
  }, [params]);
  useEffect(() => {
    if (!data && !failure) return;
    const selected = focusMonthRef.current;
    focusMonthRef.current = undefined;
    const id = params.get("slip");
    if (id && data?.docs?.some((d) => d.id === id)) focusSlip(id);
    else if (selected && data?.period === selected && document.activeElement === document.body) monthButton.current?.focus();
  }, [data, failure, focusMonthRef, params]);
  async function download(d: Received) {
    const signal = active.current?.signal;
    if (!signal || busy) return;
    setBusy(true);
    try {
      const { pdf } = await client.download({ id: d.id, period: d.period, version: d.version }, { signal });
      if (signal.aborted) return;
      const a = document.createElement("a");
      const url = URL.createObjectURL(new Blob([new Uint8Array(pdf)], { type: "application/pdf" }));
      a.href = url;
      a.download = "Расчётный листок " + label(d.period) + " " + d.id + "-v" + d.version + ".pdf";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      if (!signal.aborted) reload("Не удалось скачать эту версию. Проверьте актуальный листок.");
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }
  function ask(slip: Slip, row?: Row) {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setQuestionError("");
    setPopup({ question: questionFor(slip, row), document: slip, row });
  }
  async function sendQuestion(target: QuestionTarget, period: string) {
    const signal = active.current?.signal;
    const { question, document, row } = target;
    const draft = drafts[question.key];
    if (!signal || sending || !draft?.text.trim()) return;
    const key = draft.key ?? crypto.randomUUID();
    setDrafts((all) => ({ ...all, [question.key]: { ...draft, key } }));
    setSending(true);
    setQuestionError("");
    try {
      await client.payslipQuestionCreate({
        period, documentId: document.id, version: document.ver, rowId: row?.id,
        text: draft.text.trim(), requestKey: key,
      }, { signal });
      setDrafts((all) => {
        if (all[question.key]?.key !== key) return all;
        const remaining = { ...all };
        delete remaining[question.key];
        return remaining;
      });
      if (!signal.aborted) setParams({ view: "questions", period });
    } catch (failure) {
      if (signal.aborted) return;
      const { code } = ConnectError.from(failure);
      setQuestionError(code === Code.NotFound
        ? "Этот листок или строка уже недоступны. Обновите список листков."
        : "Не удалось отправить вопрос. Попробуйте снова.");
    } finally {
      if (!signal.aborted) setSending(false);
    }
  }
  if (failure) {
    if (params.has("slip") && (failure === Code.NotFound || failure === Code.PermissionDenied))
      return <p role="alert" className={s.banner}>Листок недоступен. Проверьте ссылку или повторите запрос.</p>;
    if (failure === Code.PermissionDenied && ["question-queue", "audit", "monitor"].includes(params.get("view") ?? ""))
      return <CommonError title="Нет доступа к этому разделу" description={<Link to="?view=docs">К моим листкам</Link>} />;
    return <CommonError title="Не удалось получить данные" description="Проверьте соединение и повторите запрос." onRetry={() => reload()} />;
  }
  if (!data) return <p role="status">Загрузка…</p>;
  const { info, view, period, month, docs, history, questions } = data;
  const show = (p: string, id = "") => {
    setPopup(undefined);
    const next = new URLSearchParams({ period: p, ...(id ? { slip: id } : {}) });
    if (popup === "month" && next.toString() !== params.toString()) focusMonthRef.current = p;
    setParams(next);
    if (id && period === p && view === "docs") focusSlip(id);
  };
  const nav = (info.canMonitor || info.canAudit || info.canImport) && (
    <SectionNav label="Разделы расчётных листков" className="mb-4">
      {!info.canAnswerQuestions && info.periods.length > 0 && (
        <SectionButton active={view === "docs"} onClick={() => setParams({})}>
          Мои листки
        </SectionButton>
      )}
      {info.canImport && (
        <SectionButton active={view === "import"} onClick={() => setParams({ view: "import" })}>
          Загрузка листков
        </SectionButton>
      )}
      {info.canMonitor && (
        <SectionButton
          active={view === "monitor"}
          onClick={() => setParams({ view: "monitor" })}
        >
          Контроль обмена
        </SectionButton>
      )}
      {info.canAudit && (
        <SectionButton
          active={view === "audit"}
          onClick={() => setParams({ view: "audit" })}
        >
          Аудит доступа
        </SectionButton>
      )}
    </SectionNav>
  );
  const myQuestions = (
    <Button variant="ghost" onClick={() => setParams({ view: "questions", ...(period ? { period } : {}) })}>
      <MessagesSquare />Мои обращения
    </Button>
  );
  if (view === "import") {
    return info.canImport ? <>{nav}<PayslipImport /></> : <p className={s.banner} role="alert">Нет доступа к загрузке листков.</p>;
  }
  if (questions) {
    return (
      <>
        {nav}
        {view === "questions" && (
          <div className={s.bar}>
            <Button variant="outline" onClick={() => {
              const selected = params.get("period");
              setParams(selected ? { period: selected } : {});
            }}><ArrowLeft />К листкам</Button>
          </div>
        )}
        <ServerQuestions
          canImport={info.canImport} data={questions} before={data.before} queue={view === "question-queue"}
          replyText={(id) => drafts[String(id)]?.text ?? ""}
          editReply={(id, text) => setDrafts((all) => ({ ...all, [String(id)]: { text } }))}
          open={(cursor) => {
            const next = new URLSearchParams(params);
            next.set("view", view);
            if (cursor) next.set("before", String(cursor)); else next.delete("before");
            setParams(next);
          }}
          reply={async (id, text) => {
            const signal = active.current?.signal;
            await client.payslipQuestionReply({ id, text }, { signal });
            if (signal?.aborted) return;
            setDrafts((all) => {
              const remaining = { ...all };
              delete remaining[String(id)];
              return remaining;
            });
            reload("Ответ отправлен.");
          }}
        />
      </>
    );
  }
  if (history)
    return (
      <>
        {nav}
        <History data={history} before={data.before} open={(n) => setParams({ view, before: String(n) })} />
      </>
    );
  if (!period || !month || !docs)
    return (
      <>
        {nav}
        {myQuestions}
        <p className={s.banner}>Листок ещё не получен.</p>
      </>
    );
  const summary = view === "summary" && docs.length > 1;
  return (
    <>
      {nav}
      <div className={s.bar}>
        <Button
          ref={monthButton}
          variant="ghost"
          aria-haspopup="dialog"
          className={s.month}
          onClick={(e) => {
            opener.current = e.currentTarget;
            setPopup("month");
          }}
        >
          {label(period)}
          <ChevronDown />
        </Button>
        <div className={s.jumps}>
          {myQuestions}
          {summary ? (
            <Button variant="outline" onClick={() => show(period)}>
              <ArrowLeft />К листкам
            </Button>
          ) : (
            docs.length > 1 && (
              <Button onClick={() => setParams({ period, view: "summary" })}>
                <Layers />
                Объединить суммы
              </Button>
            )
          )}
        </div>
      </div>
      {month.statuses.map((status, index) => (
        <section key={index} className={s.banner}>
          <h3>{states[status.kind]}</h3>
          <p>{[status.unit, status.job, expected(status.expected)].filter(Boolean).join(" · ")}</p>
          {status.kind === "delayed" && docs.some((d) => !d.revoked) && (
            <p>Доступны ранее полученные листки.</p>
          )}
        </section>
      ))}
      {!docs.length && !month.statuses.length && (
        <p className={s.banner}>Листок ещё не получен.</p>
      )}
      {summary ? (
        <MonthSummary
          pending={month.statuses.length > 0}
          docs={docs}
          revokeStatus=""
          jump={(id) => show(period, id)}
        />
      ) : (
        <>
          {docs.length > 1 && (
            <nav className={s.jumps} aria-label="Листки за месяц">
              {docs.map((d) => (
                <Button key={d.id} className={s.jobLink} variant="ghost" onClick={() => focusSlip(d.id)}>
                  {d.job}
                </Button>
              ))}
            </nav>
          )}
          <div className={s.papers}>
            {docs.map((d, i) => {
              const raw = month.documents[i];
              return (
                <PayslipCard
                  key={d.id}
                  d={d}
                  employee={raw.slip?.employee ?? ""}
                  revokeStatus=""
                  busy={busy}
                  ask={ask}
                  download={raw.hasPdf ? () => download(raw) : undefined}
                />
              );
            })}
          </div>
        </>
      )}
      <Dialog
        open={!!popup}
        onOpenChange={(open) => {
          if (!open && !sending) setPopup(undefined);
        }}
      >
        <DialogContent
          {...(typeof popup !== "object" ? { "aria-describedby": undefined } : {})}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            opener.current?.focus();
          }}
        >
          {typeof popup === "object" ? (
            <QuestionDialog
              question={popup.question} draft={drafts[popup.question.key]?.text ?? ""}
              server sending={sending} error={questionError}
              edit={(text) => setDrafts((all) => ({ ...all, [popup.question.key]: { text } }))}
              submit={() => sendQuestion(popup, period)}
            />
          ) : (
            <>
              <DialogTitle>Выберите месяц</DialogTitle>
              <PayslipMonths periods={info.periods} selected={period} onSelect={show} />
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

export default function ServerPayslipsPage() {
  const [params] = useSearchParams();
  const [drafts, setDrafts] = useState<QuestionDrafts>({});
  const focusMonthRef = useRef<string | undefined>(undefined);
  const [refresh, setRefresh] = useState({ generation: 0, message: "", url: "" });
  const reload = (message = "") =>
    setRefresh((last) => ({ generation: last.generation + 1, message, url: params.toString() }));
  // No salary data in browser history or persistent caches. Re-read after tab return.
  const [hidden, setHidden] = useState(document.hidden);
  useEffect(() => {
    const visibility = () => {
      if (document.hidden) focusMonthRef.current = undefined;
      setHidden(document.hidden);
    };
    document.addEventListener("visibilitychange", visibility);
    return () => document.removeEventListener("visibilitychange", visibility);
  }, []);
  return (
    <section className={s.page} aria-label="Расчётные листки">
      <div className={s.bar}>
        <h1 className="h1">Расчётные листки</h1>
        <Button className="ml-auto" variant="ghost" size="icon" aria-label="Обновить данные" onClick={() => reload()}>
          <RefreshCw />
        </Button>
      </div>
      {refresh.message && refresh.url === params.toString() && (
        <p role="alert" className={s.banner}>
          {refresh.message}
        </p>
      )}
      {!hidden && <Workspace key={params.toString() + "/" + refresh.generation} reload={reload}
        drafts={drafts} setDrafts={setDrafts} focusMonthRef={focusMonthRef} />}
    </section>
  );
}
