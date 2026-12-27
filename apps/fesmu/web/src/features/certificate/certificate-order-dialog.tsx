import { requestDialog, requestHeader, requestBody, requestFooter } from "@/features/tasks/request-layout";
import { useState } from "react";
import { Link } from "react-router-dom";
import type { Service } from "@fesmu/contract/tasks/entity/service_pb";
import { useCertificateOrder } from "./certificate.fn";
import { ENV } from "@/shared/config/env";
import { ROUTE } from "@/shared/config/path";
import { CommonLoadingOverlay } from "@/shared/components/state";
import { Button } from "@/shared/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { Label } from "@/shared/ui/label";

type Delivery = "paper" | "electronic";

function validCopies(copies: number) {
  return Number.isInteger(copies) && copies >= 1 && copies <= 10;
}

export function CertificateDeliveryFields({ delivery, setDelivery, copies, setCopies, ...methods }: {
  paper: boolean;
  electronic: boolean;
  delivery: Delivery;
  setDelivery: (value: Delivery) => void;
  copies: number;
  setCopies: (value: number) => void;
}) {
  return (
    <>
      <fieldset className="grid gap-2 text-sm sm:grid-cols-2">
        <legend className="mb-2 font-medium">Способ получения</legend>
        {(["paper", "electronic"] as const).filter((method) => methods[method]).map((method) => (
          <label
            key={method}
            className="portal-action-row border has-checked:border-primary has-checked:bg-muted flex min-h-11 cursor-pointer items-center gap-2 rounded-xl px-3"
          >
            <input
              type="radio"
              className="size-5 shrink-0 accent-brand"
              name="delivery"
              value={method}
              checked={delivery === method}
              onChange={() => setDelivery(method)}
            />
            {method === "paper" ? "Бумажная копия" : "Электронная справка"}
          </label>
        ))}
      </fieldset>

      {delivery === "electronic" && (
        <p className="text-sm text-muted-foreground">
          Для выдачи нужна электронная подпись. Скачать подписанную справку на портале пока нельзя.
        </p>
      )}
      {delivery === "paper" && (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="certificate-copies">Количество экземпляров</Label>
          <Input
            id="certificate-copies"
            type="number"
            min={1}
            max={10}
            value={copies || ""}
            onChange={(event) => setCopies(Number(event.target.value))}
            className="w-24"
          />
          {!validCopies(copies) && <p role="alert" className="text-sm text-destructive">Укажите целое число от 1 до 10.</p>}
        </div>
      )}
    </>
  );
}

export function CertificateOrderDialog({
  service,
  onOrdered,
  onClose,
}: {
  service: Service;
  onOrdered?: () => void;
  onClose: (refreshCatalog: boolean) => void;
}) {
  const { step, order, receipt } = useCertificateOrder(onOrdered);
  const [delivery, setDelivery] = useState<Delivery>(service.paper ? "paper" : "electronic");
  const [copies, setCopies] = useState(1);
  const valid = service[delivery] && (delivery === "electronic" || validCopies(copies));
  const handleOpenChange = (open: boolean) => {
    if (!open && step !== "loading") onClose(step === "stale");
  };
  const handleSubmit = () => {
    if (valid && step === "idle") void order(service, delivery === "paper" ? copies : 1, delivery);
  };
  return (
    <Dialog open onOpenChange={handleOpenChange}>
      <DialogContent className={step === "idle" ? requestDialog : undefined} showCloseButton={step !== "loading"}>
        {step === "loading" ? (
          <CommonLoadingOverlay title="Отправляем заказ..." description="Регистрируем заказ справки" />
        ) : step === "done" ? (
          <>
            <DialogHeader>
              <DialogTitle>Заявка на справку принята</DialogTitle>
              <DialogDescription>
                {ENV.LOCAL_TASKS
                  ? "Следите за статусом в разделе «Мои заявки». Номер появится после регистрации."
                  : "Статус заказа появится в разделе «Мои справки»."}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => handleOpenChange(false)}>
                Закрыть
              </Button>
              {ENV.LOCAL_TASKS && (
                <Button asChild>
                  <Link to={ROUTE.MY_TASKS + (receipt ? "?certificate=" + receipt.id : "")}>Открыть заявку</Link>
                </Button>
              )}
            </DialogFooter>
          </>
        ) : step === "stale" ? (
          <>
            <DialogHeader>
              <DialogTitle>Условия заказа изменились</DialogTitle>
              <DialogDescription>Закройте форму, чтобы обновить каталог, и выберите услугу заново.</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button onClick={() => handleOpenChange(false)}>Отмена</Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader className={requestHeader}>
              <DialogTitle className="text-xl font-semibold wrap-anywhere sm:text-2xl">{service.name}</DialogTitle>
              <DialogDescription>
                {service.paper && service.electronic ? "Выберите, как хотите получить справку." : "Проверьте способ получения справки."}
              </DialogDescription>
            </DialogHeader>

            <div className={requestBody + " flex flex-col gap-5"}>
              <CertificateDeliveryFields
                paper={service.paper}
                electronic={service.electronic}
                delivery={delivery}
                setDelivery={setDelivery}
                copies={copies}
                setCopies={setCopies}
              />
            </div>

            <DialogFooter className={requestFooter}>
              <Button variant="ghost" onClick={() => handleOpenChange(false)}>
                Отмена
              </Button>
              <Button disabled={!valid} onClick={handleSubmit}>
                Отправить заявку
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
