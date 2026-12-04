import { cn } from "@/shared/lib/utils";
import type { Request } from "./model";
import s from "./payslips.module.css";

export function MyRequests({ requests }: { requests: Request[] }) {
  return (
    <section>
      <h2>Мои обращения</h2>
      <p className="mt-2 mb-4 text-muted-foreground">
        Учебные вопросы не отправляются в бухгалтерию. Они хранятся до выхода из раздела или перезагрузки
        страницы.
      </p>
      {requests.length === 0 ? (
        <div className={cn(s.paper, s.empty)}>
          <h3>Обращений пока нет</h3>
          <p>Выберите листок или строку, чтобы задать вопрос.</p>
        </div>
      ) : (
        <div className="grid gap-3">
          {requests.map((q, i) => (
            <article key={requests.length - i} className={cn(s.paper, s.sumHead)}>
              <h3>{q.title}</h3>
              <p className={s.note}>{q.details}</p>
              <p className={cn(s.message, "mt-3")}>{q.text}</p>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
