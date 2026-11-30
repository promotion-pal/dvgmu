import { useSyncExternalStore } from "react";
import { MonitorIcon } from "lucide-react";
import { SchedulaPlanner } from "@/widgets/schedula";
import { PermissionGate } from "@/widgets/user-gate";
import { PermissionSection, permsFor } from "@/shared/config/permissions";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/shared/ui/empty";

const desktopQuery = "(min-width: 64rem)";

function subscribeToWidth(onChange: () => void) {
    const query = window.matchMedia(desktopQuery);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
}

function isDesktop() {
    return window.matchMedia(desktopQuery).matches;
}

export default function SchedulaPlannerPage() {
    const desktop = useSyncExternalStore(subscribeToWidth, isDesktop);

    return <div className="w-full min-w-0 px-4 py-4 sm:px-6">
        <PermissionGate permissions={permsFor(PermissionSection.SCHEDULE_DRAFTS)}>
            {desktop ? <SchedulaPlanner /> : <Empty role="status">
                <EmptyHeader>
                    <EmptyMedia variant="icon"><MonitorIcon aria-hidden="true" /></EmptyMedia>
                    <EmptyTitle>Откройте шахматку с компьютера</EmptyTitle>
                    <EmptyDescription>Страница недоступна со смартфона.</EmptyDescription>
                </EmptyHeader>
            </Empty>}
        </PermissionGate>
    </div>;
}
