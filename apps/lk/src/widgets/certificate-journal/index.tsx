import { asJson } from "@/shared/components/document/document-values";
import { useEffect, useState } from "react";
import type { JsonObject } from "@bufbuild/protobuf";
import { ConnectError } from "@connectrpc/connect";
import { toast } from "sonner";
import type { CertificateOrderEntry as Order } from "@fesmu/contract/tasks/service/certificate_service_pb";
import type { DocumentField } from "@fesmu/contract/tasks/service/document_template_service_pb";
import { certificateClient } from "@/features/certificate/certificate.fn";
import { ValueInput } from "@/shared/components/document/value-input";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogTitle, DialogFooter } from "@/shared/ui/dialog";
import { Textarea } from "@/shared/ui/textarea";

type Values = { manual: JsonObject; versionId: bigint };

export function useCertificateJournal(number: string) {
  const [orders, setOrders] = useState<{ list: Order[]; loading: boolean; error: boolean }>({ list: [], loading: true, error: false });
  const [busy, setBusy] = useState<bigint | null>(null);
  async function fetch() {
    setOrders({list: [], loading: true, error: false});
    try {
      const result = await certificateClient.certificateFetch({taskNumber: number});
      setOrders({list: result.orders, loading: false, error: false});
    } catch {
      setOrders({list: [], loading: false, error: true});
    }
  }
  async function update(order: Order, run: () => Promise<unknown>) {
    if (busy !== null) return;
    setBusy(order.id);
    try {
      await run();
      await fetch();
    } catch (e) {
      toast.error(ConnectError.from(e).rawMessage || "Операция недоступна");
    } finally { setBusy(null); }
  }
  function print(order: Order, values?: Values) {
    return update(order, async () => {
      const result = await certificateClient.certificatePrint({ id: order.id, versionId: order.versionId, ...values });
      const url = URL.createObjectURL(new Blob([new Uint8Array(result.content)], {type:"application/pdf"}));
      const link = document.createElement("a");
      link.download = result.fileName || "Справка.pdf";
      link.href = url;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
  }
  function issue(order: Order) {
    return update(order, () => certificateClient.certificateIssue({id: order.id}));
  }
  function cancel(order: Order, reason: string) {
    return update(order, () => certificateClient.certificateCancel({id: order.id, reason}));
  }
  return { orders, busy, fetch, print, issue, cancel };
}

export function CertificatePrintDialog({order, busy, onClose, onSubmit}: {
  order: Order; busy: boolean; onClose: () => void; onSubmit: (data: Values) => void;
}) {
  const [fields, setFields] = useState<DocumentField[]>();
  const [manual, setManual] = useState<JsonObject>({});
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    certificateClient.certificatePrintFields({orderId:order.id}, {signal:controller.signal}).then(response => {
      if (controller.signal.aborted) return;
      setFields(response.fields);
      setManual(Object.fromEntries(response.fields.map(f => [f.name, asJson(f.defaultValue) ?? null])));
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [order.id]);
  return <Dialog open onOpenChange={open => {if (!open && !busy) onClose();}}>
    <DialogContent className="max-h-[90vh] overflow-y-auto">
      <DialogTitle>Подготовка справки</DialogTitle>
      {failed ? <p role="alert">Не удалось загрузить шаблон.</p> : !fields ? <p>Загружаем поля…</p> :
        fields.map(field => <div key={field.name} className="grid gap-1">
          <span>{field.label}{field.required && " *"}</span>
          <ValueInput field={field} aria-label={field.label} value={manual[field.name]} disabled={busy}
            onChange={value => setManual(prev => ({...prev,[field.name]:value ?? null}))} />
        </div>)}
      <DialogFooter><Button disabled={busy || !fields} onClick={() => onSubmit({manual,versionId:order.versionId})}>Сформировать PDF</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}

export function CancelDialog({order, onClose, onSubmit}: {
  order:Order; onClose:()=>void; onSubmit:(order:Order, reason:string)=>void;
}) {
  const [reason, setReason] = useState("");
  return <Dialog open onOpenChange={open => {if (!open) onClose();}}>
    <DialogContent>
      <DialogTitle>Отказ в выдаче справки</DialogTitle>
      <Textarea aria-label="Причина отказа" maxLength={500} value={reason} onChange={e => setReason(e.target.value)} />
      <Button disabled={!reason.trim()} onClick={() => {onSubmit(order,reason.trim()); onClose();}}>Отказать в выдаче</Button>
    </DialogContent>
  </Dialog>;
}
