import { PermissionSection, permsFor } from "@/shared/config/permissions";
import { PermissionGate } from "@/widgets/user-gate";
import { SchedulaTerms } from "@/widgets/schedula";

export default function SchedulaTermsPage() {
    return <div className="portal-page w-full min-w-0 px-(--gutter) py-4">
        <PermissionGate permissions={permsFor(PermissionSection.SCHEDULE_CATALOG)}><SchedulaTerms /></PermissionGate>
    </div>;
}
