import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { createClient } from "@connectrpc/connect";
import { SalariaService, type Document as Received } from "@fesmu/contract/fesmu/salaria/v1/salaria_pb";
import { ArrowLeft, Bell, Check, ChevronDown, Layers, RefreshCw } from "lucide-react";
import { connectTransport } from "@/shared/config/api";
import { ThemeButton } from "@/features/salaria/ThemeButton";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/shared/ui/dialog";
import { useHeader } from "@/widgets/layout/header";
import { History } from "../salaria-monitor/History";
import { PayslipCard } from "./PayslipCard";
import { MonthSummary } from "./MonthSummary";
import { fromServer, expected, label } from "./source";
import s from "./payslips.module.css";

const client = createClient(SalariaService, connectTransport);
const states: Record<string, string> = {
  pending: "Листок ещё не сформирован",
  awaiting: "Листок ещё не получен",
  delayed: "Обновление задерживается",
};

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

function Workspace({ reload }: { reload: (message?: string) => void }) {
  const [params, setParams] = useSearchParams();
  const [data, setData] = useState<Snapshot>();
  const [failed, setFailed] = useState(false);
  const [popup, setPopup] = useState<"month" | "notice">();
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    const ctl = new AbortController();
    active.current = ctl;
    load(params, ctl.signal).then(
      (r) => {
        if (!ctl.signal.aborted) setData(r);
      },
      () => {
        if (!ctl.signal.aborted) setFailed(true);
      },
    );
    return () => ctl.abort();
  }, [params]);
  useEffect(() => {
    const id = params.get("slip");
    if (id && data?.docs?.some((d) => d.id === id)) focusSlip(id);
  }, [data, params]);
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
  if (failed)
    return (
      <p role="alert" className={s.banner}>
        {params.has("slip")
          ? "Листок недоступен. Проверьте ссылку или повторите запрос."
          : "Не удалось получить данные. Проверьте доступ или повторите запрос."}
      </p>
    );
  if (!data) return <p role="status">Загрузка…</p>;
  const { info, view, period, month, docs, history } = data;
  const show = (p: string, id = "") => {
    setPopup(undefined);
    setParams({ period: p, ...(id ? { slip: id } : {}) });
    if (id && period === p && view === "docs") focusSlip(id);
  };
  const nav = (info.canMonitor || info.canAudit) && (
    <nav className={s.bar} aria-label="Разделы">
      {info.periods.length > 0 && (
        <Button variant="ghost" onClick={() => setParams({})}>
          Мои листки
        </Button>
      )}
      {info.canMonitor && (
        <Button
          variant={view === "monitor" ? "secondary" : "ghost"}
          onClick={() => setParams({ view: "monitor" })}
        >
          Контроль обмена
        </Button>
      )}
      {info.canAudit && (
        <Button
          variant={view === "audit" ? "secondary" : "ghost"}
          onClick={() => setParams({ view: "audit" })}
        >
          Аудит доступа
        </Button>
      )}
    </nav>
  );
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
        <p className={s.banner}>Листок ещё не получен. Дата неизвестна.</p>
      </>
    );
  const summary = view === "summary" && docs.length > 1;
  return (
    <>
      {nav}
      <div className={s.bar}>
        <Button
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
          {info.notices.length > 0 && (
            <Button
              aria-label="Уведомления об обновлении"
              className={s.valueTake}
              variant="ghost"
              size="icon"
              onClick={(e) => {
                opener.current = e.currentTarget;
                setPopup("notice");
              }}
            >
              <Bell />
            </Button>
          )}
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
        <p className={s.banner}>Листок ещё не получен. Дата неизвестна.</p>
      )}
      {summary ? (
        <MonthSummary
          pending={month.statuses.some((s) => s.kind === "awaiting" || s.kind === "pending")}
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
          if (!open) setPopup(undefined);
        }}
      >
        <DialogContent
          aria-describedby={undefined}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            opener.current?.focus();
          }}
        >
          <DialogTitle>{popup === "month" ? "Выберите месяц" : "Уведомления"}</DialogTitle>
          <div className="grid gap-1 max-h-[65vh] overflow-y-auto p-1">
            {popup === "month"
              ? info.periods.map((p) => (
                  <Button
                    variant="ghost"
                    className={s.choice}
                    aria-pressed={p === period}
                    onClick={() => show(p)}
                    key={p}
                  >
                    {label(p)}
                    {p === period && <Check />}
                  </Button>
                ))
              : info.notices.map((n) => (
                  <Button
                    key={n.id}
                    variant="ghost"
                    className={s.choice}
                    onClick={() => show(n.period, n.id)}
                  >
                    Листок обновлён · {label(n.period)}
                    {info.notices.length > 1 && " · № " + n.id}
                  </Button>
                ))}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

export default function ServerPayslipsPage() {
  const { setHeader } = useHeader();
  const title = useEffectEvent((text: string) => setHeader(text));
  useLayoutEffect(() => {
    title("Расчётные листки");
    return () => title("ДВГМУ");
  }, []);
  const [params] = useSearchParams();
  const [refresh, setRefresh] = useState({ generation: 0, message: "", url: "" });
  const reload = (message = "") =>
    setRefresh((last) => ({ generation: last.generation + 1, message, url: params.toString() }));
  // No salary data in browser history or persistent caches. Re-read after tab return.
  const [hidden, setHidden] = useState(document.hidden);
  useEffect(() => {
    const visibility = () => setHidden(document.hidden);
    document.addEventListener("visibilitychange", visibility);
    return () => document.removeEventListener("visibilitychange", visibility);
  }, []);
  return (
    <section className={s.page} aria-label="Расчётные листки">
      <div className={s.bar}>
        <span className={s.note}>Локальный стенд · вымышленные данные</span>
        <div className={s.jumps}>
          <Button variant="ghost" size="icon" aria-label="Обновить данные" onClick={() => reload()}>
            <RefreshCw />
          </Button>
          <ThemeButton />
        </div>
      </div>
      {refresh.message && refresh.url === params.toString() && (
        <p role="alert" className={s.banner}>
          {refresh.message}
        </p>
      )}
      {!hidden && <Workspace key={params.toString() + "/" + refresh.generation} reload={reload} />}
    </section>
  );
}
