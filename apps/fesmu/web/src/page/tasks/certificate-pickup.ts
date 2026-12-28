import { CertificateOrderStatus, type CertificateOrderEntry } from "@fesmu/contract/fesmu/service/v1/certificate.service_pb";

type Order = Pick<CertificateOrderEntry, "deliveryMethod" | "status">;

export function issuedPaper(order?: Order) {
  return order?.deliveryMethod === "paper" && order.status === CertificateOrderStatus.ISSUED;
}

export function splitPickups<T extends { number: string }>(tasks: T[], activeOrders?: Map<string, Order>) {
  const waiting: T[] = [];
  if (!activeOrders) return { tasks, waiting };
  const visible: T[] = [];
  for (const task of tasks) {
    if (issuedPaper(activeOrders.get(task.number))) waiting.push(task);
    else visible.push(task);
  }
  return { tasks: visible, waiting };
}
