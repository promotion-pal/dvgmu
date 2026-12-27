import { useEffect, useState } from "react";
import { CertificateOrderStatus as Status } from "@fesmu/contract/fesmu/service/v1/certificate.service_pb";
import { certificateStatus } from "@/features/certificate/certificate.fn";
import { useCan } from "@/features/access";
import { PermissionAction, PermissionSection } from "@/shared/config/permissions";
import { Button } from "@/shared/ui/button";
import { CancelDialog, StudyPrintDialog, useCertificateJournal } from "@/widgets/certificate-journal";
import { dictionaryCard } from "./dictionary-shared";

export function CertificateActions({ number }: { number: string }) {
  const view = useCan(PermissionSection.CERTIFICATE, PermissionAction.FETCH);
  const issue = useCan(PermissionSection.CERTIFICATE, PermissionAction.POST);
  const journal = useCertificateJournal(number);
  const [dialog, show] = useState<"print" | "cancel">();
  useEffect(() => {
    if (view) void journal.fetch();
    // The parent remounts this component for each task.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [number, view]);
  const { loading, error, list } = journal.orders;
  const order = list.length === 1 ? list[0] : undefined;
  const busy = journal.busy !== null;
  const ready = order?.status === Status.READY;
  const electronic = order?.deliveryMethod === "electronic";
  const pending = order?.status === Status.ORDERED;
  return (
    <section className={dictionaryCard + " grid min-w-0 gap-3"}>
      <h2 className="text-lg font-semibold">Выдача справки</h2>
      {!view ? <p>Для просмотра заказа нужен доступ к журналу справок.</p>
        : loading ? <p role="status">Загружаем заказ…</p>
        : error || !order ? <>
          <p role="alert">{error ? "Не удалось загрузить заказ." : "Заказ недоступен. Проверьте доступ к справкам факультета."}</p>
          <Button className="w-fit" variant="outline" onClick={() => journal.fetch()}>Обновить</Button>
        </> : <>
          <p>{order.studentName}{order.registryNumber && " · № " + order.registryNumber}</p>
          <p className="text-sm text-muted-foreground">
            {pending ? "Проверьте данные перед оформлением справки." : ready && electronic ? certificateStatus(order).label + ". Выдача без электронной подписи недоступна."
              : ready ? "Справка готова. Отметьте выдачу, когда студент заберёт документ."
              : order.status === Status.ISSUED ? "Справка выдана." : "В выдаче отказано. " + order.cancelReason}
          </p>
          {issue && <div className="flex flex-wrap gap-2">
            {ready && !electronic && <Button disabled={busy} onClick={() => journal.issue(order)}>Отметить выдачу</Button>}
            {order.status !== Status.CANCELLED && <Button variant={pending ? "default" : "outline"} disabled={busy} onClick={() => show("print")}>
              {pending ? "Подготовить справку" : "Распечатать повторно"}
            </Button>}
            {(pending || ready) && <Button disabled={busy} variant="outline" onClick={() => show("cancel")}>Отклонить</Button>}
            {dialog === "print" && <StudyPrintDialog order={order} busy={busy} onClose={() => show(undefined)} onSubmit={values => journal.print(order, values)} />}
            {dialog === "cancel" && <CancelDialog order={order} onClose={() => show(undefined)} onSubmit={journal.cancel} />}
          </div>}
        </>}
    </section>
  );
}
