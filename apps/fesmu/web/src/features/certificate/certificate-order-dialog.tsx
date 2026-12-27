import { useState } from "react";
import { Link } from "react-router-dom";
import type { Kind } from "./use-catalog";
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select";

export function CertificateOrderDialog({
  items,
  initial,
  onOrdered,
  onClose,
}: {
  items: Kind[];
  initial: Kind;
  onOrdered?: () => void;
  onClose: () => void;
}) {
  const { step, order, receipt } = useCertificateOrder(onOrdered);
  const [selected, setKind] = useState(initial.type);
  const kind = items.find((i) => i.type === selected)?.type;
  const [delivery, setDelivery] = useState<"paper" | "electronic">("paper");
  const [copies, setCopies] = useState(1);
  const handleOpenChange = (open: boolean) => {
    if (!open && step !== "loading") onClose();
  };
  const handleSubmit = () => {
    if (kind && step === "idle") void order(kind, delivery === "paper" ? copies : 1, delivery);
  };
  return (
    <Dialog open onOpenChange={handleOpenChange}>
      <DialogContent>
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
              <Button variant="outline" onClick={() => onClose()}>
                Закрыть
              </Button>
              {ENV.LOCAL_TASKS && (
                <Button asChild>
                  <Link to={ROUTE.MY_TASKS + (receipt ? "?certificate=" + receipt.id : "")}>Открыть заявку</Link>
                </Button>
              )}
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Заказ справки</DialogTitle>
              <DialogDescription>Выберите, как хотите получить справку.</DialogDescription>
            </DialogHeader>

            <div className="flex flex-col gap-4">
              {items.length === 1 ? (
                <p className="font-medium">{initial.label}</p>
              ) : (
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="certificate-kind">Тип справки</Label>
                  <Select value={String(kind)} onValueChange={(value) => setKind(Number(value) as Kind["type"])}>
                    <SelectTrigger id="certificate-kind" className="w-full text-left">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {items.map((item) => (
                        <SelectItem key={item.type} value={String(item.type)}>
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}

              <fieldset className="flex flex-col gap-2 text-sm">
                <legend className="mb-2 font-medium">Способ получения</legend>
                {(["paper", "electronic"] as const).map((method) => (
                  <label
                    key={method}
                    className="portal-action-row flex min-h-11 cursor-pointer items-center gap-2 rounded-xl px-3"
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
                  Скачать подписанную справку на портале пока нельзя. Уточните в деканате, как её получить.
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
                    value={copies}
                    onChange={(event) => setCopies(Math.max(1, Number(event.target.value) || 1))}
                    className="w-24"
                  />
                </div>
              )}
            </div>

            <DialogFooter>
              <Button variant="outline" onClick={() => handleOpenChange(false)}>
                Отмена
              </Button>
              <Button disabled={!kind} onClick={handleSubmit}>
                Отправить заявку
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
