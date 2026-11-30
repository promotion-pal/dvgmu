import { MonitorIcon } from "lucide-react";
import { SchedulaPlanner, useSchedulaDesktop } from "@/widgets/schedula";
import { PermissionGate } from "@/widgets/user-gate";
import { PermissionSection, permsFor } from "@/shared/config/permissions";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/shared/ui/empty";

export default function SchedulaPlannerPage() {
    const desktop = useSchedulaDesktop();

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
