import { SchedulaPlanner } from "@/widgets/schedula";
import { PermissionGate } from "@/widgets/user-gate";
import { PermissionSection, permsFor } from "@/shared/config/permissions";

export default function SchedulaPlannerPage() {
    return <div className="w-full min-w-0 px-4 py-4 sm:px-6">
        <PermissionGate permissions={permsFor(PermissionSection.SCHEDULE_DRAFTS)}><SchedulaPlanner /></PermissionGate>
    </div>;
}
