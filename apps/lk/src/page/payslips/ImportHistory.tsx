import { useCallback, useState } from "react";
import { payrollClient, usePayrollRequest } from "@/features/salaria/payroll-api";
import { Button } from "@/shared/ui/button";
import { label } from "./source";
import s from "./payslips.module.css";

const results: Record<string, string> = {
  error: "Не загружен", duplicate: "Повтор пропущен", published: "Опубликован", corrected: "Обновлён",
};

function Records() {
  const [before, setBefore] = useState(0n);
  const [generation, refresh] = useState(0);
  const load = useCallback((signal: AbortSignal) => payrollClient.importHistory({ before }, { signal }), [before]);
  const state = usePayrollRequest(load, generation);
  return (
    <>
      <div className={s.bar}>
        <Button size="sm" variant="outline" onClick={() => { setBefore(0n); refresh(generation + 1); }}>
          Обновить журнал
        </Button>
        {state.status === "ready" && state.data.next > 0n && (
          <Button size="sm" variant="outline" onClick={() => setBefore(state.data.next)}>Более ранние записи</Button>
        )}
      </div>
      {state.status !== "ready" ? (
        <p role="status" className={s.sumRow}>{state.status === "loading" ? "Загрузка…" : "Журнал недоступен"}</p>
      ) : state.data.records.length === 0 ? (
        <p className={s.sumRow}>В журнале пока нет записей.</p>
      ) : state.data.records.map((r, i) => (
        <div className={s.sumRow} key={i}>
          <div className="flex flex-wrap justify-between gap-2">
            <b>{results[r.status]}{r.period && " · " + label(r.period)}</b>
            <time className={s.note} dateTime={r.time}>{new Date(r.time).toLocaleString("ru-RU")}</time>
          </div>
          <p className={s.note}>{[r.unit, "Файл " + r.batch, r.sheetIndex && "Лист " + r.sheetIndex,
            r.row && "строка " + r.row, r.version && r.status !== "error" && "версия портала " + r.version,
            r.sourceVersion && "версия источника " + r.sourceVersion].filter(Boolean).join(" · ")}</p>
          {r.problem && <p className="mt-1 text-sm">{r.problem}</p>}
        </div>
      ))}
    </>
  );
}

export function ImportHistory() {
  const [expanded, setExpanded] = useState(false);
  return (
    <details className={s.paper} onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary className={s.sumHead + " cursor-pointer font-medium"}>Журнал загрузок Excel</summary>
      {expanded && <Records />}
    </details>
  );
}
