import { useState } from "react";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError, createClient } from "@connectrpc/connect";
import { toast } from "sonner";
import { CertificateOrderStatus, CertificateService } from "@fesmu/contract/fesmu/service/v1/certificate.service_pb";
import type { CertificateOrderEntry } from "@fesmu/contract/fesmu/service/v1/certificate.service_pb";
import type { Service } from "@fesmu/contract/tasks/entity/service_pb";
import { connectTransport } from "@/shared/config/api";
import { useFetchState } from "@/features/lib/fetch";

const registryDate = new Intl.DateTimeFormat("ru-RU", { timeZone: "Asia/Vladivostok" });

export function certificateRegistration({ registryNumber, registeredAt }: CertificateOrderEntry) {
  return `Реестр № ${registryNumber}${registeredAt ? " от " + registryDate.format(timestampDate(registeredAt)) : ""}`;
}

export function certificateStatus(order: CertificateOrderEntry) {
  if (order.deliveryMethod === "electronic" && order.status === CertificateOrderStatus.READY) {
    return { label: "Ожидает подписи", tone: "secondary" as const, hint: "Справка подготовлена. Для выдачи PDF нужна электронная подпись." };
  }
  return CERTIFICATE_STATUS[order.status];
}

const certificateClient = createClient(CertificateService, connectTransport);

/** Статусы справки — общие для кабинета студента и журнала деканата. */
const CERTIFICATE_STATUS: Record<CertificateOrderStatus, { label: string; hint: string; tone: "default" | "secondary" | "outline" | "destructive" }> = {
  [CertificateOrderStatus.UNSPECIFIED]: { label: "—", hint: "", tone: "outline" },
  [CertificateOrderStatus.ORDERED]: {
    label: "Заказана",
    hint: "Заказ принят. Сотрудник готовит справку.",
    tone: "outline",
  },
  [CertificateOrderStatus.READY]: {
    label: "Готова к выдаче",
    hint: "Справка готова. Заберите её у исполнителя и подтвердите получение.",
    tone: "default",
  },
  [CertificateOrderStatus.ISSUED]: { label: "Выдана", hint: "Справка выдана.", tone: "secondary" },
  [CertificateOrderStatus.CANCELLED]: { label: "Отклонена", hint: "Исполнитель отклонил заказ.", tone: "destructive" },
};

type CertificateOrderStep = "idle" | "loading" | "done" | "stale";

/** Самостоятельный заказ возвращает квитанцию без файла. */
const useCertificateOrder = (onOrdered?: () => void) => {
  const [step, setStep] = useState<CertificateOrderStep>("idle");

  const [receipt, setReceipt] = useState<CertificateOrderEntry>();

  const order = async (service: Service, copies: number, deliveryMethod: "paper" | "electronic") => {
    setStep("loading");
    try {
      const response = await certificateClient.certificateOrder({
        serviceId: service.id, versionId: service.publishedVersionId, copies, deliveryMethod,
      });
      if (!response.success) {
        toast.error(response.message || "Не удалось оформить заказ");
        setStep("idle");
        return false;
      }
      setReceipt(response.order);
      setStep("done");
      onOrdered?.();
      return true;
    } catch (error) {
      const { code, rawMessage } = ConnectError.from(error);
      toast.error(rawMessage || "Произошла ошибка при заказе справки");
      setStep(code === Code.FailedPrecondition ? "stale" : "idle");
      return false;
    }
  };

  const reset = () => {
    setStep("idle");
    setReceipt(undefined);
  };

  return { step, order, reset, receipt };
};

/** Свои заказы студента — статусы в кабинете. */
const useMyCertificates = () => {
  const orders = useFetchState<CertificateOrderEntry>();

  const fetch = async () => {
    orders.setLoading(true);
    orders.setError(false);
    try {
      const response = await certificateClient.certificateMyFetch({});
      orders.setList(response.orders);
    } catch (error) {
      console.error("Ошибка при загрузке заказов справок:", error);
      orders.setError(true);
    } finally {
      orders.setLoading(false);
    }
  };

  const [confirming, setConfirming] = useState<CertificateOrderEntry["id"]>();
  const confirmPickup = async (id: CertificateOrderEntry["id"]) => {
    if (confirming !== undefined) return;
    setConfirming(id);
    try {
      await certificateClient.certificateConfirmPickup({ id });
      toast.success("Получение справки подтверждено");
    } catch (error) {
      toast.error(ConnectError.from(error).rawMessage || "Не удалось подтвердить получение");
    } finally {
      await fetch();
      setConfirming(undefined);
    }
  };

  return { orders, fetch, confirming, confirmPickup };
};

function downloadFile(fileName: string, content: Uint8Array) {
  const blob = new Blob([new Uint8Array(content)], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName || "Справка.pdf";
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export { CERTIFICATE_STATUS, certificateClient, downloadFile, useCertificateOrder, useMyCertificates };
