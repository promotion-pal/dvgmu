import { useCallback, useState } from "react";
import { createPurchase, listPurchases, type PurchaseItem } from "./purchase.api";
import { useRemoteList } from "@/shared/lib/remote-list.fn";

export function usePurchase({ canRead, canCreate }: { canRead: boolean; canCreate: boolean }) {
  const loadPurchases = useCallback(() => listPurchases(), []);
  const {
    items: purchases,
    loading,
    error,
    setItems,
    reload: refetch,
  } = useRemoteList<PurchaseItem>(loadPurchases, canRead);
  const [saving, setSaving] = useState(false);
  const [createError, setCreateError] = useState(false);

  const submitPurchase = async (title: string) => {
    if (!canCreate) return null;
    setSaving(true);
    setCreateError(false);
    try {
      const purchase = await createPurchase(title);
      setItems((current) => [purchase, ...current]);
      return purchase;
    } catch {
      setCreateError(true);
      return null;
    } finally {
      setSaving(false);
    }
  };

  return { purchases, loading, saving, error, createError, refetch, submitPurchase };
}

export type PurchaseController = ReturnType<typeof usePurchase>;
