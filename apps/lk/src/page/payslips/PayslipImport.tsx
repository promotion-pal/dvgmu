import { useEffect, useRef, useState } from "react";
import { Code, ConnectError } from "@connectrpc/connect";
import type { ImportPayslipItem, ImportPayslipsResponse } from "@fesmu/contract/fesmu/salaria/v1/salaria_pb";
import { FileUp } from "lucide-react";
import { money } from "@/features/salaria/format";
import { payrollClient, payrollDenied } from "@/features/salaria/payroll-api";
import { Button } from "@/shared/ui/button";
import { ImportHistory } from "./ImportHistory";
import { label } from "./source";
import s from "./payslips.module.css";

const statuses: Record<string, string> = {
  new: "Новый листок", revision: "Новая версия", duplicate: "Повтор пропущен",
  error: "Не загружен", published: "Опубликован", corrected: "Обновлён",
};

function ImportRow({ item }: { item: ImportPayslipItem }) {
  const d = item.document;
  const slip = d?.slip;
  return (
    <details className={s.sumRow}>
      <summary className="cursor-pointer wrap-anywhere">
        <span className="font-medium">{slip ? `${slip.employee} (${slip.employeeNumber})` : "Не удалось прочитать листок"}</span>
        {d?.period && " · " + label(d.period)} · {statuses[item.status]}
        {d && d.version > 1 && item.status !== "error" && " · версия " + d.version}
        {!!d?.sourceVersion && <p className={s.note}>Документ {d.sourceId} · версия источника {d.sourceVersion}</p>}
        <p className={s.note}>{item.sheet}, строка {item.row} · {[d?.department, d?.job].filter(Boolean).join(" · ")}</p>
        {item.problem && <p className={s.banner}>{item.problem}</p>}
      </summary>
      {slip && (
        <div className="mt-4 grid gap-2 text-sm wrap-anywhere">
          <p>{slip.organization} · Оклад {money(slip.salary)}</p>
          {([
            ["Начислено", slip.add, slip.earnings],
            ["Удержано", slip.take, slip.deductions],
            ["Выплачено", slip.paid, slip.payments],
          ] as const).map(([name, total, lines]) => (
            <div key={name}>
              <b>{name} · {money(total)}</b>
              {lines.map((r) => (
                <div key={r.id} className="flex flex-wrap justify-between gap-2 py-1">
                  <div className="min-w-0 flex-1">{r.label}
                    <p className={s.note}>{[r.period, r.days != null && r.days + " дн.", r.hours != null && r.hours + " ч.",
                      r.paid && "Оплачено " + r.paid].filter(Boolean).join(" · ")}</p>
                  </div>
                  <span>{money(r.amount)}</span>
                </div>
              ))}
            </div>
          ))}
          <b>К выплате по листку · {money(slip.payout)}</b>
          <p>Долг на начало · {money(slip.before)}<br />Долг на конец · {money(slip.after)}</p>
          <p>Общий облагаемый доход · {money(slip.income)}</p>
        </div>
      )}
    </details>
  );
}

export function PayslipImport() {
  const input = useRef<HTMLInputElement>(null);
  const controller = useRef<AbortController | null>(null);
  const [file, setFile] = useState<File>();
  const [report, setReport] = useState<ImportPayslipsResponse>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState(false);
  const [page, setPage] = useState(0);
  useEffect(() => () => controller.current?.abort(), []);

  async function check(selected: File, confirmation = "") {
    if (busy) return;
    setError("");
    setReport(undefined);
    setPage(0);
    setProblems(false);
    setFile(undefined);
    if (!/\.xlsx$/i.test(selected.name) || !selected.size || selected.size > 16 * 1024 * 1024) {
      setError("Выберите непустой файл XLSX до 16 МБ.");
      return;
    }
    const ctl = new AbortController();
    controller.current = ctl;
    setBusy(true);
    try {
      const workbook = new Uint8Array(await selected.arrayBuffer());
      const result = await payrollClient.importPayslips({ workbook, confirmation }, { signal: ctl.signal });
      if (ctl.signal.aborted) return;
      setReport(result);
      if (result.confirmation) setFile(selected);
    } catch (e) {
      if (ctl.signal.aborted) return;
      const code = ConnectError.from(e).code;
      setError(payrollDenied(e) ? "Нет доступа к публикации листков."
        : code === Code.InvalidArgument ? "Не удалось разобрать XLSX. Проверьте заголовок, формат выгрузки и отсутствие формул."
        : code === Code.FailedPrecondition ? "Кадровые назначения, версии или права изменились. Выберите файл заново для повторной проверки."
        : "Не удалось получить результат. Проверьте файл повторно перед публикацией.");
    } finally {
      if (!ctl.signal.aborted) setBusy(false);
    }
  }

  const items = report?.items ?? [];
  const count = (status: string) => items.filter((item) => item.status === status).length;
  const errors = count("error");
  const ready = count("new") + count("revision");
  const filtered = problems ? items.filter((item) => item.problem) : items;
  const start = page * 25;
  return (
    <div className={s.papers}>
      <section className={s.paper}>
        <div className={s.sumHead}>
          <h2>Загрузка расчётных листков</h2>
          <p className="my-3">Выберите выгрузку Excel. Система сверит табельные номера и ФИО с MDM. При совместительстве она проверит подразделение и должность по каждому листку.</p>
          <details className="mb-4 text-sm">
            <summary className="cursor-pointer font-medium">Как загрузить исправление</summary>
            <p className="mt-2">В строке с ФИО укажите идентификатор документа в AJ и номер версии в AK. Для исправления нужен прежний идентификатор и больший номер версии. В AL и AM можно передать даты формирования и исправления в формате ГГГГ-ММ-ДД.</p>
            <p className="mt-2">Если исходная версия загружена без номера, сначала загрузите тот же листок с данными источника без изменения сумм.</p>
          </details>
          <input ref={input} hidden type="file" accept=".xlsx" onChange={(event) => {
            const selected = event.target.files?.[0];
            event.target.value = "";
            if (selected) void check(selected);
          }} />
          <div className="flex flex-wrap items-center gap-3">
            <Button disabled={busy} variant="outline" onClick={() => input.current?.click()}><FileUp />Выбрать XLSX</Button>
            <span className={s.note}>{file?.name ?? "До 16 МБ · только учебные данные"}</span>
          </div>
          {busy && <p role="status" className="mt-3">Обрабатываем листки…</p>}
          {error && <p role="alert" className={s.banner}>{error}</p>}
        </div>
      </section>
      {report && (
        <section className={s.paper}>
          <div className={s.sumHead}>
            <h2 role="status">{report.committed ? "Опубликовано листков — " + (count("published") + count("corrected")) : "Проверено листков — " + items.length}</h2>
            <p className="my-3">
              {report.committed ? `Обновлено версий — ${count("corrected")}` : `Новых — ${count("new")} · Исправлений — ${count("revision")}`}
              {" · "}Повторов — {count("duplicate")} · Ошибок — {errors}
            </p>
            {ready > 0 && <p className={s.note}>В сводке «К выплате» из шапки и остаток на конец месяца показаны отдельно. Повторы и листки с ошибками будут пропущены.</p>}
            <div className="mt-3 flex flex-wrap items-center gap-3">
              {file && report.confirmation && <Button onClick={() => void check(file, report.confirmation)}>Опубликовать ({ready})</Button>}
              {errors > 0 && <Button variant="outline" onClick={() => { setProblems(!problems); setPage(0); }}>{problems ? "Все листки" : "Только ошибки"}</Button>}
            </div>
          </div>
          {filtered.slice(start, start + 25).map((item, i) => <ImportRow key={start + i + item.sheet + item.row} item={item} />)}
          {filtered.length > 25 && <div className={s.bar}>
            <Button disabled={!page} variant="outline" onClick={() => setPage(page - 1)}>Назад</Button>
            {start + 1}–{Math.min(start + 25, filtered.length)} из {filtered.length}
            <Button disabled={start + 25 >= filtered.length} variant="outline" onClick={() => setPage(page + 1)}>Далее</Button>
          </div>}
        </section>
      )}
      {!busy && <ImportHistory />}
    </div>
  );
}
