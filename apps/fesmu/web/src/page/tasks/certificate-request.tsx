import { useEffect, useState } from "react";
import { Navigate, generatePath } from "react-router-dom";
import {
  CertificateOrderStatus as Status,
  type CertificateOrderEntry as Order,
} from "@fesmu/contract/fesmu/service/v1/certificate.service_pb";
import { toast } from "sonner";
import { certificateClient, CERTIFICATE_STATUS } from "@/features/certificate/certificate.fn";
import { taskClient, taskCallOptions } from "@/features/tasks/api";
import { ROUTE } from "@/shared/config/path";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
  DialogTrigger,
} from "@/shared/ui/dialog";
import { TaskTime } from "./task-time";
import { dictionaryCard } from "./dictionary-shared";

type Props = { order: Order; onIssued: (id: bigint) => void };
export function CertificateRequest({ order, onIssued }: Props) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const paper = order.deliveryMethod === "paper";
  const ready = order.status === Status.READY;
  async function confirm() {
    if (pending) return;
    setPending(true);
    setError(false);
    try {
      await certificateClient.certificateConfirmPickup({ id: order.id });
      setOpen(false);
      onIssued(order.id);
      toast.success("Получение справки подтверждено");
    } catch {
      setError(true);
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="grid min-w-0 justify-items-start gap-2 text-sm wrap-anywhere">
      <p className="font-medium">
        {order.deliveryMethod === "electronic" ? "Электронная справка" : `Бумажная копия · ${order.copies} экз.`}
      </p>
      {ready && paper && (
        <>
          <p>
            Заберите справку в деканате{order.faculty && ` (факультет «${order.faculty}»)`}. Подтвердите получение
            после того, как заберёте документ.
          </p>
          <Dialog
            open={open}
            onOpenChange={(v) => {
              if (!pending) {
                setError(false);
                setOpen(v);
              }
            }}
          >
            <DialogTrigger asChild>
              <Button>Забрал справку</Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Вы забрали справку?</DialogTitle>
                <DialogDescription>
                  После подтверждения заявка закроется. Если вы ещё не получили бумажную справку, нажмите «Отмена».
                </DialogDescription>
              </DialogHeader>
              {error && (
                <p role="alert">Не удалось подтвердить получение. Обновите список и проверьте статус справки.</p>
              )}
              <DialogFooter>
                <Button variant="outline" disabled={pending} onClick={() => setOpen(false)}>
                  Отмена
                </Button>
                <Button disabled={pending} onClick={confirm}>
                  Подтвердить получение
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </>
      )}
      {ready && !paper && <p>Справка подготовлена. Уточните в деканате, как её получить.</p>}
      {order.status === Status.CANCELLED && order.cancelReason && <p>Причина отказа — {order.cancelReason}</p>}
      {order.status === Status.ISSUED && order.issuedAt && (
        <p>
          Дата выдачи · <TaskTime value={order.issuedAt} />
        </p>
      )}
    </div>
  );
}

export function CertificateBadge({ order }: { order: Order }) {
  const status = CERTIFICATE_STATUS[order.status];
  return (
    <Badge variant={status.tone}>
      {order.deliveryMethod === "electronic" && order.status === Status.READY ? "Подготовлена" : status.label}
    </Badge>
  );
}

export function CertificateCards({
  orders,
  onIssued,
  nameFor,
  target = false,
}: {
  orders: Order[];
  onIssued: Props["onIssued"];
  nameFor: (order: Order) => string;
  target?: boolean;
}) {
  return (
    <>
      {orders.map((order) => {
        const name = nameFor(order);

        return (
          <section key={String(order.id)} className={dictionaryCard + " grid gap-2 wrap-anywhere"}>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-semibold text-lg">{name}</h2>
              <CertificateBadge order={order} />
            </div>
            <p className="text-sm text-muted-foreground">
              {order.taskNumber && `Заявка № ${order.taskNumber} · `}Подана · <TaskTime value={order.createdAt} />
            </p>
            {!order.taskNumber && order.status === Status.ORDERED && (
              <p className="text-sm">Заказ принят. Номер заявки появится после регистрации.</p>
            )}
            <CertificateRequest order={order} onIssued={onIssued} />
            {target && order.taskNumber && <LinkedTask number={order.taskNumber} />}
          </section>
        );
      })}
    </>
  );
}

// Resolve only in the signed-in applicant's own tasks. The journal may be ahead of Tasks.
function LinkedTask({ number }: { number: string }) {
  const [uuid, setUuid] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function find() {
      for (const completed of [false, true]) {
        const { tasks } = await taskClient.listMyTasks(
          { search: number, completed, pageSize: 20 },
          { ...taskCallOptions, signal },
        );
        const task = tasks.find((t) => t.number === number);
        if (task && !signal.aborted) {
          setUuid(task.uuid);
          return;
        }
      }
    }
    void find().catch(() => {
      /* The order remains available while Tasks is offline. */
    });
    return () => controller.abort();
  }, [number]);
  return uuid ? <Navigate replace to={generatePath(ROUTE.MY_TASK, { uuid })} /> : null;
}
