import type { MonitorResponse, AuditResponse } from "@fesmu/contract/fesmu/salaria/v1/salaria_pb";
import { Button } from "@/shared/ui/button";
import { ImportHistory } from "../payslips/ImportHistory";
import { label, expected } from "../payslips/source";
import s from "../payslips/payslips.module.css";

const messages: Record<string, string> = {
  published: "Опубликован",
  corrected: "Опубликовано исправление",
  revoked: "Листок отозван",
  unmatched: "Сотрудник или назначение не найдены",
  ambiguous: "Найдено несколько профилей",
  conflict: "Изменилась привязка документа",
  unapproved: "Не утверждён источником",
  stale: "Версия уже обработана или устарела",
  delayed: "Задержка обмена",
  pending: "Не сформирован",
  awaiting: "Ожидается передача",
  ok: "Обмен восстановлен",
  invalid: "Неверный формат документа",
  invalid_period: "Неверный расчётный период",
  pdf_mismatch: "PDF не соответствует версии листка",
  pdf_missing: "Указанный PDF недоступен",
  key_reused: "Повторный ключ события с другими данными",
};
const timestamp = (d: string) => (d ? new Date(d).toLocaleString("ru-RU") : "Нет данных");

export function History({
  data,
  before,
  open,
}: {
  data: MonitorResponse | AuditResponse;
  before: bigint;
  open: (before: bigint) => void;
}) {
  const monitor = "events" in data;
  const entries = monitor
    ? data.events.map((e) => ({
        ...e,
        message: messages[e.result] || "Неизвестное событие",
        warning: !["published", "ok"].includes(e.result),
        detail: e.owner || "Профиль не определён",
      }))
    : data.entries.map((e) => ({
        ...e,
        message: ({
          view: "Просмотр",
          download: "Скачивание PDF",
          payroll_roster: "Просмотр списка сотрудников",
          payroll_person: "Просмотр карточки сотрудника",
          payslip_import: "Публикация из Excel",
          question_submit: "Отправка обращения",
          question_read: "Просмотр обращения",
          question_reply: "Ответ на обращение",
        } as Record<string, string>)[e.action] ?? e.action,
        warning: false,
        detail: e.actor + " · владелец " + e.owner,
      }));
  return (
    <div className={s.papers}>
      {monitor && <ImportHistory />}
      {monitor &&
        data.units.map((u) => (
          <section className={s.paper} key={u.unit}>
            <div className={s.sumHead}>
              <h2>{u.unit}</h2>
              <div className={s.meta}>
                <p>Последний успешный обмен · {timestamp(u.success)}</p>
                <p>Последняя ошибка · {timestamp(u.failure)}</p>
              </div>
            </div>
          </section>
        ))}
      <section className={s.paper}>
        <div className={s.sumHead}>
          <h2>{monitor ? "История обмена" : "История доступа"}</h2>
          <p className={s.note}>Сначала новые события · время на вашем устройстве</p>
        </div>
        {!entries.length && <p className={s.sumRow}>Записей пока нет</p>}
        {entries.map((e, i) => (
          <div key={i} className={s.sumRow}>
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <h3 className={e.warning ? `${s.statusChip} ${s.historyStatus}` : s.historyStatus}>{e.message}</h3>
              <time className={s.note} dateTime={e.time}>
                {timestamp(e.time)}
              </time>
            </div>
            <p className="mt-2">{e.detail}</p>
            <p className={s.note} style={{ overflowWrap: "anywhere" }}>
              {[
                e.unit,
                e.period && label(e.period),
                e.id && "№ " + e.id + " · версия " + e.version,
                "event" in e && "событие " + e.event,
                "expected" in e && e.expected && expected(e.expected),
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </div>
        ))}
      </section>
      <div className={s.bar}>
        {before > 0n && (
          <Button variant="outline" onClick={() => open(0n)}>
            К новым событиям
          </Button>
        )}
        {data.next > 0n && (
          <Button variant="outline" onClick={() => open(data.next)}>
            Следующие записи
          </Button>
        )}
      </div>
    </div>
  );
}
