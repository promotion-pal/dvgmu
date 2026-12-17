import { UserPermission } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { CommonWrapperPage } from "@/shared/components/wrapper";
import { useUserProvider, userHasPermission } from "@/widgets/session";
import { PurchaseWidgets, usePurchase } from "@/widgets/purchase";

export function PurchasePage() {
  const user = useUserProvider((state) => state.user);
  const canRead = userHasPermission(user, UserPermission.PURCHASE_READ);
  const canCreate = userHasPermission(user, UserPermission.PURCHASE_CREATE);
  const { purchases, loading, saving, error, createError, refetch, submitPurchase } = usePurchase({ canRead, canCreate });

  return (
    <CommonWrapperPage title="Закупки" description="Создание и просмотр заявок на закупку">
      <PurchaseWidgets
        canRead={canRead}
        canCreate={canCreate}
        roles={user?.roles ?? []}
        permissions={user?.permission?.permissions ?? []}
        purchases={purchases}
        saving={saving}
        createError={createError}
        isLoading={loading}
        isError={error}
        isEmpty={!loading && !error && purchases.length === 0}
        refetch={refetch}
        submitPurchase={submitPurchase}
      />
    </CommonWrapperPage>
  );
}
