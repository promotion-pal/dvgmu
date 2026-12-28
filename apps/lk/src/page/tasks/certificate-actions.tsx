import { useEffect, useState } from "react";
import { CertificateOrderStatus as Status } from "@fesmu/contract/tasks/service/certificate_service_pb";
import { certificateRegistration, certificateStatus } from "@/features/certificate/certificate.fn";
import { Button } from "@/shared/ui/button";
import { CancelDialog, CertificatePrintDialog, useCertificateJournal } from "@/widgets/certificate-journal";
import { dictionaryCard } from "./dictionary-shared";

export function CertificateActions({ number }: { number: string }) {
  const journal = useCertificateJournal(number);

  const [dialog, show] = useState<"print" | "cancel">();
  useEffect(() => {
    void journal.fetch();
    // The parent remounts this component for each task.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [number]);
  const { loading, error, list } = journal.orders;
  const order = list.length === 1 ? list[0] : undefined;
  const busy = journal.busy !== null;
  const ready = order?.status === Status.READY;
  const electronic = order?.deliveryMethod === "electronic";
  const pending = order?.status === Status.ORDERED;
  return (
    <section className={dictionaryCard + " grid min-w-0 gap-3"}>
      <h2 className="text-lg font-semibold">Выдача справки</h2>
      {loading ? <p role="status">Загружаем заказ…</p>
        : error || !order ? <>
          <p role="alert">{error ? "Не удалось загрузить заказ." : "Заказ недоступен. Проверьте доступ к справкам факультета."}</p>
          <Button className="w-fit" variant="outline" onClick={() => journal.fetch()}>Обновить</Button>
        </> : <>
          <p>{order.studentName}{order.registryNumber && " · " + certificateRegistration(order)}</p>
          <p className="text-sm">{electronic ? "Электронная справка" : `Бумажная копия · ${order.copies} экз.`}</p>
          <p className="text-sm text-muted-foreground">
            {pending ? "Проверьте данные перед оформлением справки." : ready && electronic ? certificateStatus(order).label + ". Выдача без электронной подписи недоступна."
              : ready ? "Справка готова. Отметьте выдачу, когда студент заберёт документ."
              : order.status === Status.ISSUED ? "Справка выдана." : "В выдаче отказано. " + order.cancelReason}
          </p>
          {<div className="flex flex-wrap gap-2">
            {ready && order.deliveryMethod === "paper" && <Button disabled={busy} onClick={() => journal.issue(order)}>Отметить выдачу</Button>}
            {order.status !== Status.CANCELLED && <Button variant={pending ? "default" : "outline"} disabled={busy}
              onClick={() => pending ? show("print") : void journal.print(order)}>
              {pending ? "Подготовить справку" : electronic ? "Скачать для подписи" : "Распечатать повторно"}
            </Button>}
            {(pending || ready) && <Button disabled={busy} variant="outline" onClick={() => show("cancel")}>Отклонить</Button>}
            {pending && dialog === "print" && <CertificatePrintDialog order={order} busy={busy} onClose={() => show(undefined)} onSubmit={values => journal.print(order, values)} />}
            {dialog === "cancel" && <CancelDialog order={order} onClose={() => show(undefined)} onSubmit={journal.cancel} />}
          </div>}
        </>}
    </section>
  );
}
