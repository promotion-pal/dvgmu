import { useRef, useState } from "react";
import { Code, ConnectError } from "@connectrpc/connect";
import { ArrowLeft, ChevronRight, Send, Upload } from "lucide-react";
import type { PayslipQuestion, PayslipQuestionsResponse } from "@fesmu/contract/fesmu/salaria/v1/salaria_pb";
import { Button } from "@/shared/ui/button";
import { Textarea } from "@/shared/ui/textarea";
import { cn } from "@/shared/lib/utils";
import { money } from "./model";
import { label } from "./source";
import s from "./payslips.module.css";

const dateTime = new Intl.DateTimeFormat("ru-RU", { dateStyle: "medium", timeStyle: "short" });

function ReplyForm({ text, edit, reply }: {
  text: string;
  edit: (text: string) => void;
  reply: (text: string) => Promise<void>;
}) {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  return (
    <form className="mt-4 grid gap-2" onSubmit={async (event) => {
      event.preventDefault();
      if (sending || !text.trim()) return;
      setSending(true);
      setError("");
      try {
        await reply(text.trim());
      } catch (failure) {
        const { code } = ConnectError.from(failure);
        if (code === Code.Canceled) return;
        setError(code === Code.AlreadyExists
          ? "На обращение уже ответили. Обновите список."
          : code === Code.NotFound || code === Code.PermissionDenied
            ? "Обращение недоступно. Обновите список."
            : "Не удалось отправить ответ. Попробуйте снова.");
      } finally {
        setSending(false);
      }
    }}>
      <label className="grid gap-1">
        Ответ сотруднику
        <Textarea value={text} onChange={(event) => edit(event.target.value)} maxLength={2000}
          required disabled={sending} className="min-h-24" />
      </label>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button type="submit" className="w-fit" disabled={sending || !text.trim()}>
        <Send />{sending ? "Отправляем…" : "Отправить ответ"}
      </Button>
    </form>
  );
}

function questionTitle(entry: PayslipQuestion) {
  const row = entry.row;
  return row ? [row.part, row.label, row.period, row.note, money(row.amount)].filter(Boolean).join(" · ")
    : "По всему листку";
}

export function ServerQuestions({ data, queue, before, open, replyText, editReply, reply }: {
  data: PayslipQuestionsResponse;
  queue: boolean;
  before: bigint;
  open: (cursor: bigint) => void;
  replyText: (id: bigint) => string;
  editReply: (id: bigint, text: string) => void;
  reply: (id: bigint, text: string) => Promise<void>;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [fileStatus, setFileStatus] = useState("");
  return (
    <section>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2>{queue ? "Обращения в бухгалтерию" : "Мои обращения"}</h2>
        {queue && (
          <div className="grid gap-1">
            <Button type="button" variant="outline" aria-describedby="payslip-upload-status"
              onClick={() => fileInput.current?.click()}>
              <Upload />Загрузить XLSX из 1С
            </Button>
            <input ref={fileInput} type="file" accept=".xlsx" hidden onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              if (!file) return;
              setFileStatus(/\.xlsx$/i.test(file.name)
                ? "Файл выбран. Импорт пока недоступен."
                : "Выберите файл в формате XLSX.");
              event.currentTarget.value = "";
            }} />
            <span id="payslip-upload-status" role="status" className="text-sm text-muted-foreground">
              {fileStatus || "Импорт пока недоступен."}
            </span>
          </div>
        )}
      </div>
      <p className="mt-2 mb-4 text-muted-foreground">
        {queue ? "Вопросы по расчётным листкам из закреплённых подразделений."
          : "Здесь появятся ответы бухгалтерии на вопросы по вашим расчётным листкам."}
      </p>
      {data.entries.length === 0 ? (
        <div className={cn(s.paper, s.empty)}>
          <h3>Обращений пока нет</h3>
          {!queue && <p>Выберите листок или строку, чтобы задать вопрос.</p>}
        </div>
      ) : (
        <div className="grid gap-3">
          {data.entries.map((entry) => (
            <article key={String(entry.id)} className={cn(s.paper, s.sumHead, queue && !entry.reply && "portal-action-card")}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <h3 className="break-words">Обращение № {String(entry.id)} · {questionTitle(entry)}</h3>
                <span className={s.note}>{entry.reply ? "Есть ответ" : "Ожидает ответа"}</span>
              </div>
              <p className={s.note}>
                {[entry.owner, entry.unit, entry.job, label(entry.period), `№ ${entry.documentId}`, `версия ${entry.version}`]
                  .filter(Boolean).join(" · ")}
              </p>
              <time className={s.note} dateTime={entry.createdAt}>{dateTime.format(new Date(entry.createdAt))}</time>
              <p className={cn(s.message, "mt-3")}>{entry.text}</p>
              {entry.reply ? (
                <div className="mt-3 rounded-lg bg-muted p-3">
                  <h4 className="font-semibold">Ответ бухгалтерии</h4>
                  <time className={s.note} dateTime={entry.repliedAt}>{dateTime.format(new Date(entry.repliedAt))}</time>
                  <p className={cn(s.message, "mt-2")}>{entry.reply}</p>
                </div>
              ) : queue && <ReplyForm text={replyText(entry.id)} edit={(text) => editReply(entry.id, text)}
                reply={(text) => reply(entry.id, text)} />}
            </article>
          ))}
        </div>
      )}
      {(before || data.next) !== 0n && (
        <nav className="mt-4 flex flex-wrap gap-2" aria-label="Страницы обращений">
          {before !== 0n && <Button variant="outline" onClick={() => open(0n)}><ArrowLeft />К новым обращениям</Button>}
          {data.next !== 0n && <Button variant="outline" onClick={() => open(data.next)}>Более ранние<ChevronRight /></Button>}
        </nav>
      )}
    </section>
  );
}
