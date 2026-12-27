import { SchedulaPlanner, useScheduleNotificationKey } from "@/widgets/schedula";
import { PermissionGate } from "@/widgets/user-gate";
import { PermissionSection, permsForAny } from "@/shared/config/permissions";

export default function SchedulaPlannerPage() {
    const notificationKey = useScheduleNotificationKey();
    return <div className="portal-page w-full min-w-0 px-(--gutter) py-4">
        <PermissionGate permissions={permsForAny([PermissionSection.SCHEDULE_DRAFTS, PermissionSection.SCHEDULE_ASSIGNMENTS])}>
            <SchedulaPlanner key={notificationKey} />
        </PermissionGate>
    </div>;
}
