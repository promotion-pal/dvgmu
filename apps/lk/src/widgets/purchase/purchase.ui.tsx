import { useState, type FormEvent } from "react";
import { UserPermission } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { RefreshCw, ShoppingCart } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { CommonControlState as CommonControlStateView, CommonServiceError, type CommonControlState } from "@/shared/components/state";
import { CommonAccessPanel, CommonPanel, type CommonAccessPanelProps, type CommonPanelModalAction } from "@/shared/components/wrapper";
import type { PurchaseItem } from "./purchase.api";
import type { PurchaseController } from "./purchase.fn";
import { formatPurchaseDate } from "./purchase.utils";

export interface PurchaseWidgetsProps
  extends Pick<CommonAccessPanelProps, "canRead" | "canCreate" | "roles" | "permissions">,
    CommonControlState,
    Pick<PurchaseController, "purchases" | "saving" | "createError" | "refetch" | "submitPurchase"> {}

export function PurchaseWidgets({ canRead, canCreate, purchases, isLoading, isError, isEmpty, saving, createError, refetch, submitPurchase, roles, permissions }: PurchaseWidgetsProps) {
  const createAction: CommonPanelModalAction = {
    label: "Создать закупку",
    requiredPermissions: [UserPermission.PURCHASE_CREATE],
    icon: <ShoppingCart aria-hidden="true" className="size-4" />,
    title: "Новая закупка",
    description: "Укажите наименование закупки.",
    content: (close) => <PurchaseCreateBlock saving={saving} error={createError} onCreate={submitPurchase} onCreated={close} />,
  };

  return (
    <CommonAccessPanel
      canRead={canRead}
      canCreate={canCreate}
      roles={roles}
      permissions={permissions}
      createContent={!canRead ? (
        <CommonPanel title="Закупки" modalActions={[createAction]}>
          <p className="m-0 text-sm text-slate-500">У вас нет доступа к списку закупок.</p>
        </CommonPanel>
      ) : undefined}
      noAccessMessage={<p className="m-0 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">Нет доступа к закупкам.</p>}
      readContent={<PurchaseList canRead={canRead} purchases={purchases} isLoading={isLoading} isError={isError} isEmpty={isEmpty} onReload={refetch} createAction={createAction} />}
    />
  );
}

export function PurchaseCreateBlock({ saving, error = false, onCreate, onCreated }: {
  saving: boolean;
  error?: boolean;
  onCreate: (title: string) => Promise<PurchaseItem | null>;
  onCreated?: () => void;
}) {
  const [title, setTitle] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!title.trim()) return;
    const created = await onCreate(title.trim());
    if (created) {
      setTitle("");
      onCreated?.();
    }
  }

  return (
    <div className="space-y-4">
      <form className="flex flex-col gap-3 sm:flex-row sm:items-end" onSubmit={(event) => void submit(event)}>
        <label className="min-w-0 flex-1 space-y-1.5 text-sm font-medium text-slate-700">
          Наименование закупки
          <input
            className="h-11 w-full rounded-lg border border-slate-200 bg-white px-3 text-base font-normal text-slate-900 outline-none placeholder:text-slate-400 focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
            value={title}
            onChange={(event) => setTitle(event.currentTarget.value)}
            placeholder="Наименование закупки"
            maxLength={200}
            required
          />
        </label>
        <Button className="h-11 gap-2" disabled={!title.trim() || saving} type="submit">
          <ShoppingCart aria-hidden="true" />{saving ? "Создаю…" : "Создать"}
        </Button>
      </form>
      {error && <p className="m-0 text-sm text-red-700" role="alert">Не удалось создать закупку. Попробуйте ещё раз.</p>}
    </div>
  );
}

export function PurchaseList({ canRead, purchases, isLoading, isError, isEmpty, onReload, createAction }: {
  canRead: boolean;
  purchases: PurchaseItem[];
  isLoading: boolean;
  isError: boolean;
  isEmpty: boolean;
  onReload: PurchaseController["refetch"];
  createAction?: CommonPanelModalAction;
}) {
  if (!canRead) return null;

  return (
    <CommonPanel
      title="Список закупок"
      modalActions={createAction ? [createAction] : []}
      badge={<span className="grid size-6 place-items-center rounded-full bg-slate-100 px-1 text-xs text-slate-600">{purchases.length}</span>}
      actions={[{ label: "Обновить список закупок", icon: <RefreshCw aria-hidden="true" className={isLoading ? "animate-spin" : ""} />, disabled: isLoading, onClick: onReload }]}
    >
      <CommonControlStateView
        isLoading={isLoading}
        isError={isError}
        isEmpty={isEmpty}
        error={<CommonServiceError service="закупок" onRetry={onReload} />}
        empty={<p className="m-0 py-5 text-sm text-slate-500">Пока нет закупок.</p>}
        styleWrapper="min-h-0"
      >
        <ul className="m-0 list-none divide-y divide-slate-100 p-0">
          {purchases.map((purchase) => <PurchaseCard key={purchase.id} purchase={purchase} />)}
        </ul>
      </CommonControlStateView>
    </CommonPanel>
  );
}

export function PurchaseCard({ purchase }: { purchase: PurchaseItem }) {
  const date = new Date(Number(purchase.createdAt) * 1000);
  const dateTime = Number.isNaN(date.getTime()) ? undefined : date.toISOString();
  return (
    <li className="flex min-h-14 items-center gap-3 py-3">
      <span className="size-2 shrink-0 rounded-full bg-emerald-600" aria-hidden="true" />
      <span className="min-w-0 flex-1 text-sm font-medium text-slate-800">{purchase.title}</span>
      <time className="whitespace-nowrap text-xs text-slate-500" dateTime={dateTime}>
        {formatPurchaseDate(purchase.createdAt)}
      </time>
    </li>
  );
}
