import { ArrowUpRightIcon, RefreshCwIcon } from "lucide-react";
import { Link } from "react-router-dom";
import { Can } from "@/features/access";
import { CommonControlState, CommonServiceError } from "@/shared/components/state";
import { ROUTE } from "@/shared/config/path";
import { PermissionAction, PermissionSection } from "@/shared/config/permissions";
import { Button } from "@/shared/ui/button";
import { responsibleLabel, useInventoryList } from "@/widgets/inventory";

export function RoomInventory({ roomId }: { roomId: string }) {
    if (!roomId.trim()) return null;

    return <Can section={PermissionSection.INVENTORY} action={PermissionAction.FETCH}>
        <InventoryPanel key={roomId} roomId={roomId} />
    </Can>;
}

function InventoryPanel({ roomId }: { roomId: string }) {
    const { list, loading, error, refresh } = useInventoryList({ roomId });

    return <div className="w-full min-w-0 space-y-2 border-t border-divider pt-2 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
            <Link className="portal-action-row inline-flex min-h-11 min-w-0 items-center gap-2 rounded-xl px-2 text-base font-medium text-brand tabular-nums wrap-anywhere hover:underline underline-offset-4" to={`${ROUTE.USER.INVENTORY}?room=${encodeURIComponent(roomId)}`}>
                Инвентарь{!loading && !error && ` · ${list.length}`}
                <ArrowUpRightIcon className="size-4 shrink-0" aria-hidden="true" />
            </Link>
            {!error && <Button size="icon" variant="ghost" aria-label="Обновить инвентарь" disabled={loading} onClick={refresh}>
                <RefreshCwIcon />
            </Button>}
        </div>
        <CommonControlState isLoading={loading} isError={error} isEmpty={!list.length} styleWrapper="min-h-0"
            loading={<p className="text-muted-foreground">Загрузка инвентаря…</p>}
            error={<CommonServiceError service="инвентаря" onRetry={refresh} />}
            empty={<p className="text-muted-foreground">Инвентаря нет</p>}>
            <ul className="divide-y divide-divider rounded-xl bg-muted px-3">
                {list.map(item => <li key={item.id.toString()} className="flex flex-wrap items-baseline justify-between gap-x-2 py-2 wrap-anywhere">
                    <span>{item.title}</span>
                    {item.inventoryNumber && <span className="text-muted-foreground tabular-nums">Инв. №{item.inventoryNumber}</span>}
                    {!!item.responsibleUserId && <span className="w-full text-muted-foreground">
                        Ответственный: {responsibleLabel(item.responsibleUserId, item.responsibleFullName)}
                    </span>}
                </li>)}
            </ul>
        </CommonControlState>
    </div>;
}
