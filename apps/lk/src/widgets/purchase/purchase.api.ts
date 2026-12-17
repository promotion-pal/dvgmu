import { createClient } from "@connectrpc/connect";
import { PurchaseService } from "@fesmu/contract/purchase/service/purchase.service_pb";
import { ENV } from "@/shared/config/env";
import { createAuthenticatedTransport } from "@/shared/lib/connect-transport";

export type PurchaseItem = {
  id: string;
  title: string;
  createdAt: string;
};

const client = createClient(
  PurchaseService,
  createAuthenticatedTransport(ENV.PURCHASE),
);

export async function listPurchases(): Promise<PurchaseItem[]> {
  const response = await client.listPurchases({});
  return response.purchases.map((purchase) => ({
    id: purchase.id.toString(),
    title: purchase.title,
    createdAt: purchase.createdAt.toString(),
  }));
}

export async function createPurchase(title: string): Promise<PurchaseItem> {
  const response = await client.createPurchase({ title });
  if (!response.purchase) throw new Error("Сервис не вернул созданную закупку");
  return {
    id: response.purchase.id.toString(),
    title: response.purchase.title,
    createdAt: response.purchase.createdAt.toString(),
  };
}
