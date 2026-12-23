import { RefreshCwIcon } from "lucide-react";
import { Link } from "react-router-dom";
import { Can } from "@/features/access";
import { CommonControlState, CommonServiceError } from "@/shared/components/state";
import { ROUTE } from "@/shared/config/path";
import { PermissionAction, PermissionSection } from "@/shared/config/permissions";
import { Button } from "@/shared/ui/button";
import { useInventoryList } from "@/widgets/inventory";

export function RoomInventory({ roomId }: { roomId: string }) {
    if (!roomId.trim()) return null;

    return <Can section={PermissionSection.INVENTORY} action={PermissionAction.FETCH}>
        <InventoryPanel key={roomId} roomId={roomId} />
    </Can>;
}

function InventoryPanel({ roomId }: { roomId: string }) {
    const { list, loading, error, refresh } = useInventoryList({ roomId });

    return <div className="w-full min-w-0 space-y-2 border-t pt-2 text-sm">
        <div className="flex items-center justify-between gap-2">
            <Link className="portal-action-row inline-flex min-h-11 items-center rounded-xl px-2 font-medium text-brand tabular-nums underline underline-offset-4" to={`${ROUTE.USER.INVENTORY}?room=${encodeURIComponent(roomId)}`}>
                Инвентарь{!loading && !error && ` · ${list.length}`}
            </Link>
            {!error && <Button size="icon" variant="ghost" aria-label="Обновить инвентарь" disabled={loading} onClick={refresh}>
                <RefreshCwIcon />
            </Button>}
        </div>
        <CommonControlState isLoading={loading} isError={error} isEmpty={!list.length} styleWrapper="min-h-0"
            loading={<p className="text-muted-foreground">Загрузка инвентаря…</p>}
            error={<CommonServiceError service="инвентаря" onRetry={refresh} />}
            empty={<p className="text-muted-foreground">Инвентаря нет</p>}>
            <ul className="space-y-1.5">
                {list.map(item => <li key={item.id.toString()} className="flex flex-wrap items-baseline justify-between gap-x-2 wrap-anywhere">
                    <span>{item.title}</span>
                    <span className="text-xs text-muted-foreground">{item.inventoryNumber}</span>
                </li>)}
            </ul>
        </CommonControlState>
    </div>;
}
